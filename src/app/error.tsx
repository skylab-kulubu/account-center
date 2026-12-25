"use client";

import { ServerErrorScenePage } from "@skylab-kulubu/skylcn-ui";
import { useEffect } from "react";
import { reloadPage } from "@/lib/reload-page";
import { isVersionSkew, recoverFromVersionSkew } from "@/lib/version-skew";

/** The 500 scene with a retry; a page older than the server is loaded again whole, once. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    recoverFromVersionSkew(error, reloadPage);
  }, [error]);
  return (
    <div role="alert">
      <ServerErrorScenePage onAction={isVersionSkew(error) ? reloadPage : reset} />
    </div>
  );
}
