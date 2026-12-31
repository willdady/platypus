"use client";

import { useMenuTriggerTooltip } from "@/hooks/use-menu-trigger-tooltip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { adminRoutes, appRoutes } from "@/lib/routes";
import { useAuth, useAuthClient } from "@/components/auth-provider";
import { isOperator } from "@/lib/authorization";
import { useRouter } from "next/navigation";
import { LogOut, Monitor, Moon, Sun, User, Users } from "lucide-react";
import { useTheme } from "next-themes";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { userSettingsLinks } from "@/lib/settings-links";

const themes = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

export function UserMenu() {
  const menuTooltip = useMenuTriggerTooltip();
  const { user, actor, isPending } = useAuth();
  const authClient = useAuthClient();
  const router = useRouter();
  const { theme, setTheme } = useTheme();

  const handleSignOut = async () => {
    await authClient.signOut();
    router.replace(appRoutes.signIn);
  };

  if (!user) {
    // why: hold the slot while the session resolves, or neighbours shove left
    return isPending ? (
      <Skeleton
        role="status"
        aria-label="Loading account"
        className="size-7 rounded-md"
      />
    ) : null;
  }

  return (
    <DropdownMenu>
      <Tooltip delayDuration={1000}>
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild {...menuTooltip.trigger}>
            <Button variant="ghost" size="icon-xs" aria-label="Account menu">
              <User />
            </Button>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent>Account menu</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" {...menuTooltip.content}>
        <DropdownMenuLabel>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium leading-none">{user.name}</p>
            <p className="text-xs leading-none text-muted-foreground">
              {user.email}
            </p>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup aria-label="My settings">
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            My settings
          </DropdownMenuLabel>
          {userSettingsLinks.map(({ href, icon: Icon, label }) => (
            <DropdownMenuItem key={href} asChild>
              <Link href={href}>
                <Icon className="size-4" /> {label}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {isOperator(actor) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href={adminRoutes.users}>
                <Users className="size-4" /> Instance administration
              </Link>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          aria-label="Theme"
          value={theme}
          onValueChange={setTheme}
        >
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            Theme
          </DropdownMenuLabel>
          {themes.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <Icon className="size-4" /> {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={handleSignOut}>
          <LogOut className="size-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
