import { vi } from "vitest";
import type { LogLevel } from "@/server/observability/log";

/**
 * Silences the JSON log (`@/server/observability/log`, which writes to
 * stdout) and returns a mock called once with each line of the given level,
 * so a test asserts on log lines the way it used to assert on `console.*`.
 */
export function spyOnLog(level: LogLevel) {
  const lines = vi.fn<(line: string) => void>();
  const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    const text = String(chunk).trimEnd();
    try {
      if ((JSON.parse(text) as { level?: unknown }).level === level) lines(text);
    } catch {
      // Not a log line.
    }
    return true;
  });
  return Object.assign(lines, {
    mockRestore() {
      write.mockRestore();
      return lines;
    },
  });
}
