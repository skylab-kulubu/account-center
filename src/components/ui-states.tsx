"use client";

import { AlertCircle } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button, SkylabLoader, Skeleton, StateCard } from "@skylab-kulubu/skylcn-ui";
import { framedStateCard } from "@/components/framed-state";

/** The rows of a group while they load: an icon, a title and a line, at a row's own height. */
export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border bg-popover">
      {Array.from({ length: rows }, (_, index) => (
        <div className="flex min-h-16 items-center gap-3.5 px-4" data-skeleton-row key={index}>
          <Skeleton className="size-5 shrink-0" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A part of a page while it loads, in the shape of what comes: its words are for screen readers. */
export function LoadingList({ label, rows }: { label: string; rows?: number }) {
  return (
    <section aria-label={label}>
      <span className="sr-only" role="status">{label}</span>
      <ListSkeleton rows={rows} />
    </section>
  );
}

export function PageSkeleton({
  label = "Sayfa yükleniyor",
  rows = 3,
}: {
  label?: string;
  rows?: number;
}) {
  return (
    <div className="page-stack" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-8 w-1/2" />
      <ListSkeleton rows={rows} />
    </div>
  );
}

export function EmptyState({
  action,
  detail,
  icon,
  title,
}: {
  /** The step out of it, as a button. */
  action?: ReactNode;
  detail?: string;
  icon: LucideIcon;
  title: string;
}) {
  return <StateCard className={framedStateCard} description={detail} icon={icon} title={title}>{action}</StateCard>;
}

export function RetryableError({
  detail,
  onRetry,
  pending = false,
  title,
}: {
  detail: string;
  onRetry: () => void;
  pending?: boolean;
  title: string;
}) {
  return (
    <div role="alert">
      <StateCard className={framedStateCard} description={detail} icon={AlertCircle} title={title} tone="danger">
        <Button aria-busy={pending} disabled={pending} onClick={onRetry} size="lg" type="button" variant="solid">
          {pending ? "Yükleniyor…" : "Yeniden dene"}
        </Button>
      </StateCard>
    </div>
  );
}

/** A wait said in words beside skylcn's loader, inside a button or a dialog. */
export function ActionProgress({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center justify-center gap-2" role="status" aria-live="polite">
      <SkylabLoader className="text-current" size={20} />
      <span>{label}</span>
    </span>
  );
}
