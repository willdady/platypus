import type { Metadata } from "next";
import { scopedTitle } from "@/lib/page-title";
import type { Organization } from "@platypus/schemas";
import { backendPath, readForLabel } from "@/lib/server-read";
import { OrgSettingsMenu } from "@/components/org-settings-menu";
import { SettingsShell } from "@/components/settings-shell";
import { BackButton } from "@/components/back-button";
import { HeaderHomeButton } from "@/components/header-home-button";
import { ProtectedRoute } from "@/components/protected-route";
import { orgRoutes } from "@/lib/routes";

// why: the organization only labels the page, so a failed read degrades to null
function readOrganization(orgId: string) {
  return readForLabel<Organization>(backendPath`/organizations/${orgId}`);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orgId: string }>;
}): Promise<Metadata> {
  const { orgId } = await params;
  const organization = await readOrganization(orgId);

  return { title: scopedTitle(organization?.name) };
}

export default async function OrgSettingsLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ orgId: string }>;
}>) {
  const { orgId } = await params;
  const organization = await readOrganization(orgId);

  return (
    <ProtectedRoute requireOrgAdmin>
      <SettingsShell
        menu={
          <OrgSettingsMenu
            orgId={orgId}
            organizationName={organization?.name}
          />
        }
        headerLeft={
          <div className="flex items-center gap-2">
            <BackButton
              variant="header"
              fallbackHref={orgRoutes(orgId).settings.root}
            />
            <HeaderHomeButton
              href={orgRoutes(orgId).root}
              label="Organization home"
            />
          </div>
        }
        contentClassName="p-2"
      >
        {children}
      </SettingsShell>
    </ProtectedRoute>
  );
}
