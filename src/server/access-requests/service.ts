import "server-only";

import type { AccessRequestsPayload } from "@/lib/access-requests";
import { CoreAccessRequestError } from "@/server/core/access-requests-client";
import type { CoreAccessRequestsClient } from "@/server/core/access-requests-client";
import type { AccountReadService } from "@/server/keycloak-account/service";

type SessionIdentity = { id: string; subject: string };
type TokenSource = Pick<AccountReadService, "accessToken">;

/** The signed-in person's requests to join a Team, through core with the session's own token. */
export class AccessRequestsService {
  constructor(
    private readonly core: CoreAccessRequestsClient,
    private readonly tokens: TokenSource,
  ) {}

  /** A core 401 is retried once with a force-refreshed token; every other failure surfaces unchanged. */
  async #withToken<T>(session: SessionIdentity, operation: (accessToken: string) => Promise<T>) {
    const accessToken = await this.tokens.accessToken(session);
    try {
      return await operation(accessToken);
    } catch (error) {
      if (!(error instanceof CoreAccessRequestError) || error.failure !== "unauthorized") throw error;
      return operation(await this.tokens.accessToken(session, { forceRefresh: true }));
    }
  }

  read(session: SessionIdentity): Promise<Pick<AccessRequestsPayload, "targets" | "requests">> {
    return this.#withToken(session, async (accessToken) => {
      const [targets, requests] = await Promise.all([this.core.targets(accessToken), this.core.list(accessToken)]);
      return { targets, requests };
    });
  }

  create(session: SessionIdentity, groupId: string, justification: string): Promise<void> {
    return this.#withToken(session, (accessToken) => this.core.create(accessToken, groupId, justification));
  }

  cancel(session: SessionIdentity, id: string): Promise<void> {
    return this.#withToken(session, (accessToken) => this.core.cancel(accessToken, id));
  }
}

type AccessRequestsDependencies = {
  account: TokenSource;
  coreAccessRequests?: CoreAccessRequestsClient | null;
};

const instances = new WeakMap<AccessRequestsDependencies, AccessRequestsService | null>();

/** The service for a services registry, or `null` when `CORE_API_URL` is unset. */
export function accessRequestsServiceFor(services: AccessRequestsDependencies): AccessRequestsService | null {
  let instance = instances.get(services);
  if (instance === undefined) {
    instance = services.coreAccessRequests ? new AccessRequestsService(services.coreAccessRequests, services.account) : null;
    instances.set(services, instance);
  }
  return instance;
}
