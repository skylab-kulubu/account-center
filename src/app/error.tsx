"use client";

import { ServerErrorScenePage } from "@skylab-kulubu/skylcn-ui";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert">
      <ServerErrorScenePage onAction={reset} />
    </div>
  );
}
