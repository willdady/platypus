import { UserMenu } from "@/components/user-menu";
import { NotificationsDropdown } from "@/components/notifications-dropdown";
import { type Scope } from "@/lib/api-write";

type HeaderProps = {
  leftContent?: React.ReactNode;
  rightContent?: React.ReactNode;
  endContent?: React.ReactNode;
  scope?: Scope;
};

export function Header({
  leftContent,
  rightContent,
  endContent,
  scope,
}: HeaderProps) {
  return (
    <header className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-y-1 p-2 md:flex-nowrap">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-full h-4 bg-linear-to-b from-background to-transparent mask-b-from-0% backdrop-blur-sm"
      />
      <div className="flex min-w-0 grow items-center gap-2">{leftContent}</div>
      <div className="flex shrink-0 items-center gap-1 xl:gap-2">
        {rightContent}
        <NotificationsDropdown
          orgId={scope?.orgId}
          workspaceId={scope?.workspaceId}
        />
        <UserMenu />
        {endContent}
      </div>
    </header>
  );
}
