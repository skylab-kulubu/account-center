/**
 * What the person is writing in "Ekibe katıl", kept in this tab's
 * `sessionStorage` while the form is open: a session can end under it, and the
 * login leaves the page. Never in an address, a cookie or a log line. Nothing
 * is sent from here; the form opens again as it was and the person sends it.
 */

const KEY = "skylab:access-request-draft";
/** From the last change, or from leaving the page: time enough to sign in again. */
export const DRAFT_LIFETIME_MS = 30 * 60_000;

export type AccessRequestDraft = { groupId: string; justification: string };

/** `person` is the opaque key `GET /api/account/access-requests` answers. Without a justification there is nothing to keep. */
export function saveDraft(person: string, { groupId, justification }: AccessRequestDraft): void {
  if (!justification.trim()) {
    clearDraft();
    return;
  }
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ person, groupId, justification, savedAt: Date.now() }));
  } catch {
    // Storage closed or full: the form works, it is only not kept.
  }
}

/** The person's own draft. One of somebody else, an old one and one that cannot be read are deleted. */
export function readDraft(person: string): AccessRequestDraft | null {
  try {
    const draft = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as Record<string, unknown> | null;
    if (draft === null) return null;
    const age = Date.now() - Number(draft.savedAt);
    if (
      draft.person === person && age >= 0 && age < DRAFT_LIFETIME_MS &&
      typeof draft.groupId === "string" && typeof draft.justification === "string"
    ) {
      return { groupId: draft.groupId, justification: draft.justification };
    }
  } catch {
    // Not one of ours.
  }
  clearDraft();
  return null;
}

export function clearDraft(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Storage closed: nothing was kept.
  }
}
