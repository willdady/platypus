import type { Metadata } from "next";
import { BackButton } from "@/components/back-button";
import { Header } from "@/components/header";
import { HeaderHomeButton } from "@/components/header-home-button";
import { PageHeader } from "@/components/page-header";
import { ProtectedRoute } from "@/components/protected-route";
import { MAIN_CONTENT_ID } from "@/components/skip-link";
import { UsersList } from "@/components/users-list";
import { appRoutes } from "@/lib/routes";

export const metadata: Metadata = { title: "Instance administration" };

export default function UsersPage() {
  return (
    <ProtectedRoute requireSuperAdmin>
      <div className="flex h-dvh flex-col">
        <Header
          leftContent={
            <div className="flex items-center gap-2">
              <BackButton variant="header" fallbackHref={appRoutes.home} />
              <HeaderHomeButton />
            </div>
          }
        />
        <div className="flex-1 overflow-y-auto">
          <main
            id={MAIN_CONTENT_ID}
            className="mx-auto w-full max-w-5xl px-4 py-8 lg:w-4/5"
          >
            <PageHeader
              title="Instance administration"
              description="Manage user accounts across this Platypus instance."
            />
            <UsersList />
          </main>
        </div>
      </div>
    </ProtectedRoute>
  );
}
