"use client";

import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenu,
} from "@/components/ui/sidebar";
import type { SettingsNavLink } from "@/lib/settings-links";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

type SettingsNavMenuProps = {
  links: SettingsNavLink[];
  children?: ReactNode;
};

export function SettingsNavMenu({ links, children }: SettingsNavMenuProps) {
  const pathname = usePathname();

  return (
    <SidebarContent>
      <nav aria-label="Settings" className="flex flex-1 flex-col gap-2">
        <SidebarGroup>
          {children}
          <SidebarGroupContent>
            <SidebarMenu>
              {links.map(({ href, icon: Icon, label, exact }) => {
                const active = exact
                  ? pathname === href
                  : pathname.startsWith(href);
                return (
                  <SidebarMenuItem key={href}>
                    <SidebarMenuButton
                      asChild
                      isActive={active}
                      aria-current={active ? "page" : undefined}
                    >
                      <Link href={href}>
                        <Icon /> {label}
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </nav>
    </SidebarContent>
  );
}
