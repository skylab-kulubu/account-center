import "server-only";

import type { TeamInvitation } from "@/lib/team-invitations";
import { CoreInvitationError } from "@/server/core/invitations-client";
import type { CoreInvitationsClient } from "@/server/core/invitations-client";
import type { AccountReadService } from "@/server/keycloak-account/service";

type SessionIdentity = { id: string; subject: string };
type TokenSource = Pick<AccountReadService, "accessToken">;

/**
 * The signed-in person's team invitations, through core with the session's
 * own user token (audience `core`). No Sudo mode: joining takes a Team's
 * ordinary membership someone else decided on.
 */
export class TeamInvitationsService {
  constructor(
    private readonly core: CoreInvitationsClient,
    private readonly tokens: TokenSource,
  ) {}

  /** A core 401 is retried once with a force-refreshed token; every other failure surfaces unchanged. */
  async #withToken<T>(session: SessionIdentity, operation: (accessToken: string) => Promise<T>) {
    const accessToken = await this.tokens.accessToken(session);
    try {
      return await operation(accessToken);
    } catch (error) {
      if (!(error instanceof CoreInvitationError) || error.failure !== "unauthorized") throw error;
      return operation(await this.tokens.accessToken(session, { forceRefresh: true }));
    }
  }

  list(session: SessionIdentity): Promise<TeamInvitation[]> {
    return this.#withToken(session, (accessToken) => this.core.list(accessToken));
  }

  /**
   * Joins the Team, then replaces the session's token: the one it holds was
   * issued before the membership, and Yetkiler reads the token. The person is
   * in either way, so a failed refresh changes nothing; the token's own expiry
   * brings the new one.
   */
  async accept(session: SessionIdentity, id: string): Promise<void> {
    await this.#withToken(session, (accessToken) => this.core.accept(accessToken, id));
    await this.tokens.accessToken(session, { forceRefresh: true }).catch(() => undefined);
  }

  decline(session: SessionIdentity, id: string): Promise<void> {
    return this.#withToken(session, (accessToken) => this.core.decline(accessToken, id));
  }
}

type TeamInvitationsDependencies = {
  account: TokenSource;
  coreInvitations?: CoreInvitationsClient | null;
};

const instances = new WeakMap<TeamInvitationsDependencies, TeamInvitationsService | null>();

/** The service for a services registry, or `null` when `CORE_API_URL` is unset. */
export function teamInvitationsServiceFor(services: TeamInvitationsDependencies): TeamInvitationsService | null {
  let instance = instances.get(services);
  if (instance === undefined) {
    instance = services.coreInvitations ? new TeamInvitationsService(services.coreInvitations, services.account) : null;
    instances.set(services, instance);
  }
  return instance;
}
