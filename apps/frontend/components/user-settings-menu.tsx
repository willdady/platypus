"use client";

import { SettingsNavMenu } from "@/components/settings-nav-menu";
import { userSettingsLinks } from "@/lib/settings-links";

export function UserSettingsMenu() {
  return <SettingsNavMenu links={userSettingsLinks} />;
}
