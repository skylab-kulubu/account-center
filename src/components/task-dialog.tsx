"use client";

import { cn, ControlSizeProvider, DescriptionList, Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@skylab-kulubu/skylcn-ui";
import type { DescriptionItem } from "@skylab-kulubu/skylcn-ui";
import type { ReactNode } from "react";

/**
 * A short task or a thing's details over the page: skylcn's Dialog, a sheet from the bottom edge
 * on a phone and centred on wide screens. A press outside never closes it, so a half-filled form
 * is not lost, and nothing closes it while `pending`. The page that opened it puts the focus back
 * (a row may be gone by then), unless `finalFocus` names the place.
 */
export function TaskDialog({
  title,
  titleId,
  description,
  pending = false,
  onDismiss,
  finalFocus = false,
  children,
}: {
  title: string;
  /** Names the form inside after the dialog's title. */
  titleId?: string;
  description?: ReactNode;
  pending?: boolean;
  onDismiss: () => void;
  finalFocus?: React.ComponentProps<typeof DialogContent>["finalFocus"];
  children: ReactNode;
}) {
  return (
    <Dialog open disablePointerDismissal onOpenChange={(open) => { if (!open && !pending) onDismiss(); }}>
      {/* skylcn's close button is 32 px; a finger gets 44 */}
      <DialogContent
        aria-busy={pending}
        className="pointer-coarse:[&>button]:top-1.5 pointer-coarse:[&>button]:right-1.5 pointer-coarse:[&>button]:size-11"
        finalFocus={finalFocus}
        hideClose={pending}
      >
        <DialogHeader className="wrap-anywhere">
          <DialogTitle id={titleId}>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <ControlSizeProvider size="lg">{children}</ControlSizeProvider>
      </DialogContent>
    </Dialog>
  );
}

/** A form in a TaskDialog: its fields scroll, its buttons stay in view. */
export const taskFormClass = "flex min-h-0 flex-col";

/** The dialog's middle: fields and messages at one spacing. */
export function TaskBody({ children }: { children: ReactNode }) {
  return <DialogBody className="flex flex-col gap-4 empty:p-2">{children}</DialogBody>;
}

/** On a Field that is its dialog's or tab's only one: the title or the tab already names it, so the label is only read out. */
export const soleFieldClass = "[&>label]:sr-only";

/** Facts about one thing, label at the start and value at the end of the line; skylcn's DescriptionList. */
export function TaskDetails({ items }: { items: readonly DescriptionItem[] }) {
  return (
    <DescriptionList
      className={cn(
        "gap-y-0 divide-y divide-border-subtle [&>div]:min-h-11 [&>div]:flex-row [&>div]:items-center [&>div]:justify-between [&>div]:gap-4 [&>div]:py-2",
        "[&_dd]:text-right [&_dt]:shrink-0 [&_dt]:font-normal [&_dt]:tracking-normal [&_dt]:normal-case",
      )}
      columns={1}
      items={items}
    />
  );
}
