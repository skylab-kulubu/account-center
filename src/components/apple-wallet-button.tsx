import { Button } from "@skylab-kulubu/skylcn-ui";
import type { Ref } from "react";

/**
 * The one place that draws the button. A plain button until Apple's own
 * "Add to Apple Wallet" SVG is in the repo; its guidelines forbid a
 * look-alike.
 */
export function AppleWalletButton({ ref, busy, disabled, onClick }: {
  ref?: Ref<HTMLButtonElement>;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button ref={ref} aria-busy={busy} disabled={disabled} onClick={onClick} size="lg" type="button" variant="outline">
      Apple Cüzdan’a ekle
    </Button>
  );
}
