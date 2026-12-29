import { Button, Notice } from "@skylab-kulubu/skylcn-ui";
import Link from "next/link";

/** What the Google Wallet and the Apple Wallet section share: reading the BFF's answers and showing them. */

export type SafeProblem = { title: string; detail: string; status: number };

export type Feedback =
  | { tone: "success" | "info"; message: string }
  | { tone: "danger"; problem: SafeProblem };

const LOGIN_HREF = "/login?returnTo=%2Fclub-profile";
/** A proof with less life than this is renewed first: core may take up to 20 s to write the pass. */
export const SUDO_LINK_MARGIN_MS = 60_000;

export const networkProblem: SafeProblem = {
  title: "Bağlantı kurulamadı",
  detail: "İnternet bağlantını kontrol edip yeniden dene.",
  status: 0,
};

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function responseJson(response: Response) {
  try {
    return await response.json() as unknown;
  } catch {
    return null;
  }
}

/** Only bounded `title`/`detail` text and the retry hint reach the DOM; anything else falls back. */
export function parseProblem(value: unknown, status: number, fallback: SafeProblem): SafeProblem & { code?: string } {
  if (!isObject(value)) return { ...fallback, status };
  const seconds = typeof value.retryAfterSeconds === "number" && Number.isSafeInteger(value.retryAfterSeconds) &&
    value.retryAfterSeconds > 0 && value.retryAfterSeconds <= 3_600
    ? value.retryAfterSeconds
    : null;
  const detail = typeof value.detail === "string" && value.detail.length <= 512 ? value.detail : fallback.detail;
  return {
    title: typeof value.title === "string" && value.title.length <= 160 ? value.title : fallback.title,
    detail: seconds === null ? detail : `${detail} ${seconds} saniye sonra yeniden dene.`,
    status,
    ...(typeof value.code === "string" && value.code.length <= 64 ? { code: value.code } : {}),
  };
}

export function FeedbackBanner({ feedback }: { feedback: Feedback }) {
  if (feedback.tone !== "danger") {
    return <Notice tone={feedback.tone}>{feedback.message}</Notice>;
  }
  const { problem } = feedback;
  return (
    <Notice
      action={problem.status === 401 ? (
        <Button render={<Link href={LOGIN_HREF} />} size="sm" variant="link">Yeniden giriş yap</Button>
      ) : undefined}
      title={problem.title}
      tone="danger"
    >
      {problem.detail}
    </Notice>
  );
}
