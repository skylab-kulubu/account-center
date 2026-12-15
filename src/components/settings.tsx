import Link from "next/link";
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { Button, cn, ListItem, ListPanel, Section, ToggleRow } from "@skylab-kulubu/skylcn-ui";
import type { ButtonProps, ToggleRowProps } from "@skylab-kulubu/skylcn-ui";
import { useId } from "react";
import type { MouseEventHandler, ReactNode, Ref } from "react";
import { ACCOUNT_CENTER_TITLE, accountSection } from "@/config/account-routes";
import type { AccountRoute } from "@/config/account-routes";

/**
 * The page's title and the way back. A page under a section links back to its section on every
 * screen (Google Account's back link). A section's own page links back to the home list only on a
 * phone, where there is no side menu (Meta's Accounts Center); the link is hidden on wide screens.
 * On a phone the link is the arrow alone, a 44 px target; screen readers hear "Geri: <section>".
 */
export function AccountPageHeader({ route }: { route: AccountRoute }) {
  const parent = route.section !== route.href ? accountSection(route.section) : null;
  const back = parent
    ? { href: parent.href, label: parent.label, phoneOnly: false }
    : route.href !== "/" ? { href: "/", label: ACCOUNT_CENTER_TITLE, phoneOnly: true } : null;
  return (
    <header className="page-header">
      {back ? (
        <Link
          aria-label={`Geri: ${back.label}`}
          className="page-header__back"
          data-phone-only={back.phoneOnly || undefined}
          href={back.href}
        >
          <ChevronLeft className="page-header__back-chevron" aria-hidden="true" size={18} />
          <ArrowLeft className="page-header__back-arrow" aria-hidden="true" size={22} />
          <span className="page-header__back-label">{back.label}</span>
        </Link>
      ) : null}
      <h1>{route.title}</h1>
    </header>
  );
}

/*
 * The grouped list every page is built from. The parts are skylcn-ui's (Section, ListPanel,
 * ListItem, Button); what is added here is what skylcn-ui has no option for yet: list markup, a
 * whole-row link or button that is the row's own title, rows that act instead of leading
 * somewhere, and a red text button. They go away when skylcn-ui has them.
 */

/** The rows of a group in skylcn's framed list, as real list markup. */
export function SettingsList({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <ListPanel className={cn("rounded-xl bg-popover", className)} status={{ kind: "ready" }}>
      <ul aria-label={label} className="divide-y divide-border-subtle">{children}</ul>
    </ListPanel>
  );
}

type SettingsGroupProps = {
  /** Left out where the rows already say it: a group of one, or the page's only one. */
  title?: string;
  level?: 2 | 3;
  description?: ReactNode;
  /** A badge or a button at the end of the title's line. */
  action?: ReactNode;
  /** A quiet line under the rows, such as where the values come from. */
  footer?: ReactNode;
  className?: string;
  /** The title is read out but not drawn, where the groups inside name themselves. */
  titleHidden?: boolean;
  /** What the group holds besides rows, such as a form or a switch; with it the group draws no list of its own. */
  bare?: boolean;
  children: ReactNode;
};

/** One group of a page: a quiet title, its rows and a line under them. */
export function SettingsGroup({ title, level, description, action, footer, className, titleHidden = false, bare = false, children }: SettingsGroupProps) {
  const id = useId();
  const content = (
    <>
      {bare ? children : <SettingsList>{children}</SettingsList>}
      {footer ? <div className="mt-2 px-4 text-xs text-muted-foreground [&_a]:underline [&_a]:underline-offset-2">{footer}</div> : null}
    </>
  );
  if (!title) return <div className={className}>{content}</div>;
  return (
    <Section
      action={action}
      aria-labelledby={id}
      className={cn(
        "**:data-[slot=section-description]:px-4 **:data-[slot=section-header]:px-4 **:data-[slot=section-rule]:bg-transparent",
        titleHidden ? "*:data-[slot=section-content]:mt-0 *:data-[slot=section-header]:sr-only" : "*:data-[slot=section-content]:mt-2",
        className,
      )}
      description={description}
      level={level}
      title={<span id={id}>{title}</span>}
    >
      {content}
    </Section>
  );
}

/** The whole row is the target: the title's link or button covers it, and the rest lets presses through. */
const rowTarget = cn(
  "pointer-events-auto text-left outline-hidden after:absolute after:inset-0 after:content-['']",
  "focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset",
);

const rowTone = {
  default: "",
  action: "text-primary",
  danger: "text-destructive",
} as const;

type SettingsRowProps = {
  title: string;
  /** The value or state under the title; a phrase, never a block. */
  detail?: ReactNode;
  icon?: ReactNode;
  /** Opens a page; `external` opens it in a new tab and says so with the icon. */
  href?: string;
  external?: boolean;
  /** Opens a dialog or runs the row's action; the event's target is the row's button. */
  onPress?: MouseEventHandler<HTMLButtonElement>;
  buttonRef?: Ref<HTMLButtonElement>;
  disabled?: boolean;
  /** `action` adds something, `danger` removes or ends it; a button of these tones acts at once, so it has no arrow. */
  tone?: keyof typeof rowTone;
  /** A badge or a count before the arrow. */
  badge?: ReactNode;
  /** The row's own buttons, pressed apart from the row; they take the arrow's place. */
  trailing?: ReactNode;
};

/**
 * One row: an icon, a title and the line under it. With `href` or `onPress` the whole row is the
 * target, named by the title (and the badge) and described by the detail, at least 56 px tall.
 */
export function SettingsRow({
  title,
  detail,
  icon,
  href,
  external = false,
  onPress,
  buttonRef,
  disabled = false,
  tone = "default",
  badge,
  trailing,
}: SettingsRowProps) {
  const id = useId();
  const pressable = Boolean(href || onPress);
  const titleId = `${id}-title`;
  const detailId = `${id}-detail`;
  const badgeId = `${id}-badge`;
  const target = {
    id: titleId,
    "aria-describedby": detail ? detailId : undefined,
    // A count belongs to the name ("Bildirimler 2 yeni bildirim"); a value is its description
    "aria-labelledby": badge ? `${titleId} ${badgeId}` : undefined,
    className: cn(rowTarget, rowTone[tone], disabled && "cursor-not-allowed"),
  };
  const arrow = !trailing && (href || (onPress && tone === "default"))
    ? external
      ? <ExternalLink aria-hidden="true" className="size-4 text-subtle-foreground" />
      : <ChevronRight aria-hidden="true" className="size-4.5 text-subtle-foreground" />
    : null;
  return (
    <li>
      <ListItem
        className={cn(
          "flex min-h-14 flex-col justify-center [&_p]:wrap-anywhere [&_p]:whitespace-normal",
          "[&>div]:gap-3.5 [&>div]:px-4 [&>div>svg]:size-5 [&>div>svg]:shrink-0",
          tone === "default" ? "[&>div>svg]:text-muted-foreground" : null,
          tone === "action" ? "[&>div>svg]:text-primary" : null,
          tone === "danger" ? "[&>div>svg]:text-destructive" : null,
          pressable && "[&>div]:pointer-events-none",
          pressable && !disabled && "hover:bg-row-highlight active:bg-row-highlight",
          disabled && "opacity-50",
        )}
        leading={icon}
        subtitle={detail ? <span className="text-muted-foreground" id={detailId}>{detail}</span> : undefined}
        title={href ? (
          external
            ? <a {...target} href={href} rel="noreferrer" target="_blank">{title}</a>
            : <Link {...target} href={href}>{title}</Link>
        ) : onPress ? (
          <button {...target} ref={buttonRef} disabled={disabled} onClick={onPress} type="button">{title}</button>
        ) : title}
        trailing={badge || trailing || arrow ? (
          <>
            {badge ? <span id={badgeId}>{badge}</span> : null}
            {trailing ? <span className="pointer-events-auto flex items-center gap-1">{trailing}</span> : null}
            {arrow}
          </>
        ) : undefined}
      />
    </li>
  );
}

/** A switch that is a group of its own: skylcn's ToggleRow on the groups' surface, at a row's height. */
export function SettingsToggle({ className, ...props }: Omit<ToggleRowProps, "children">) {
  return <ToggleRow className={cn("min-h-14 gap-4 rounded-xl bg-popover px-4", className)} {...props} />;
}

/** Removes or ends something from a dialog: red text, no box; the question that follows carries the box. */
export function DangerTextButton({ className, ...props }: Omit<ButtonProps, "variant">) {
  return (
    <Button
      className={cn("text-destructive hover:bg-destructive/10 hover:text-destructive", className)}
      size="lg"
      variant="ghost"
      {...props}
    />
  );
}
