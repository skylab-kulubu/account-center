FROM node:26.15.0-alpine3.25@sha256:df75aada7d777a1df91caffb68473c444bd6c9704280d878e6d66b4f638a58d3 AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# Node 25 and later ship without Corepack: install a pinned one, then pnpm (packageManager).
RUN npm install -g corepack@0.37.0 && corepack enable && corepack prepare pnpm@12.3.4 --activate
WORKDIR /app

FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM base AS builder
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM node:26.15.0-alpine3.25@sha256:df75aada7d777a1df91caffb68473c444bd6c9704280d878e6d66b4f638a58d3 AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# OpenTelemetry (standard OTEL_* variables): the log lines' service and the traces' service.name.
# Traces are exported only when OTEL_EXPORTER_OTLP_ENDPOINT is set at deploy time
# (e.g. http://otel-collector:4318); unset, there is no exporter and no network attempt.
ENV OTEL_SERVICE_NAME=account-center
WORKDIR /app
# The server needs node alone: npm, corepack and yarn (and the packages npm
# bundles) leave the runtime image.
# The base image still has BusyBox 1.38.0-r9; the apk upgrade takes its security
# fix (CVE-2026-124747, 1.38.0-r12 and later). Drop it once the base image has it.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
 && apk upgrade --no-cache busybox busybox-binsh ssl_client \
 && addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/scripts/start.mjs /app/scripts/validate-env.mjs /app/scripts/database-error.mjs /app/scripts/json-log.mjs /app/scripts/migrate.mjs /app/scripts/prune-auth.mjs ./scripts/
COPY --from=builder --chown=nextjs:nodejs /app/migrations ./migrations
COPY --from=builder --chown=nextjs:nodejs /app/maintenance ./maintenance
USER nextjs
EXPOSE 3000
# Process, configuration and PostgreSQL schema only (gate=skip): a Redis outage must not make
# Swarm restart every task at once. The full /api/ready stays the deploy gate (CI smoke test).
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=6 \
  CMD wget -qO- "http://127.0.0.1:3000/api/ready?gate=skip" >/dev/null || exit 1
CMD ["node", "scripts/start.mjs"]
