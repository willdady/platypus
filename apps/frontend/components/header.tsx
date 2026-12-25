import { UserMenu } from "@/components/user-menu";
import { ModeToggle } from "@/components/mode-toggle";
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
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-y-1 p-2 md:flex-nowrap">
      <div className="flex min-w-0 grow items-center gap-2">{leftContent}</div>
      <div className="flex shrink-0 items-center gap-1 xl:gap-2">
        {rightContent}
        <NotificationsDropdown
          orgId={scope?.orgId}
          workspaceId={scope?.workspaceId}
        />
        <ModeToggle />
        <UserMenu />
        {endContent}
      </div>
    </header>
  );
}
