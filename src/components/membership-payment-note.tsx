import { useId } from "react";

/** How to pay, in the club's own words and lines. `titled` where the dialog's title does not say it already. */
export function MembershipPaymentNote({ note, titled = false }: { note: string; titled?: boolean }) {
  const id = useId();
  const text = <p className="whitespace-pre-line wrap-anywhere text-sm text-foreground">{note}</p>;
  if (!titled) return text;
  return (
    <section aria-labelledby={id}>
      <h3 className="mb-1 text-sm font-medium text-foreground-strong" id={id}>Nasıl ödenir</h3>
      {text}
    </section>
  );
}
