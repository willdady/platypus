"use client";

import { MAIN_CONTENT_ID } from "@/components/skip-link";
import type { Organization } from "@platypus/schemas";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { Building, Plus } from "lucide-react";
import { PageSpinner } from "@/components/page-spinner";
import { useScopedList } from "@/hooks/use-scoped-list";
import { ProtectedRoute } from "@/components/protected-route";
import { Header } from "@/components/header";
import { EmptyCard } from "@/components/empty-card";
import { useAuth } from "@/components/auth-provider";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { appRoutes, orgRoutes } from "@/lib/routes";
import { isOperator } from "@/lib/authorization";

export default function Home() {
  const { user, actor, isAuthLoading: isAuthLoadingUser } = useAuth();
  const router = useRouter();

  const {
    data,
    results: organizations,
    error,
    isLoading,
    mutate,
  } = useScopedList<Organization>("organizations", {});

  useEffect(() => {
    if (organizations.length > 0) {
      router.replace(orgRoutes(organizations[0].id).root);
    }
  }, [organizations, router]);

  if (isAuthLoadingUser || (user && isLoading)) {
    return <PageSpinner />;
  }

  if (error && !data) {
    return (
      <ProtectedRoute>
        <div className="min-h-screen flex flex-col">
          <Header />
          <main
            id={MAIN_CONTENT_ID}
            className="flex-1 flex flex-col items-center justify-center p-8"
          >
            <h1 className="sr-only">Organizations</h1>
            <EmptyCard
              className="flex-none max-w-md"
              icon={<Building />}
              title="Couldn't load organizations"
              description="The list of organizations could not be read. Try again in a moment."
              action={<Button onClick={() => void mutate()}>Retry</Button>}
            />
          </main>
        </div>
      </ProtectedRoute>
    );
  }

  if (organizations.length === 0) {
    const canCreateOrganization = isOperator(actor);
    return (
      <ProtectedRoute>
        <div className="min-h-screen flex flex-col">
          <Header />
          <main
            id={MAIN_CONTENT_ID}
            className="flex-1 flex flex-col items-center justify-center p-8"
          >
            <h1 className="sr-only">Organizations</h1>
            <EmptyCard
              className="flex-none max-w-md"
              icon={<Building />}
              title="No organizations yet"
              description={
                canCreateOrganization
                  ? "Get started by creating your first organization to manage your workspaces and agents."
                  : "Only a Super Admin can create an Organization. Ask a Super Admin to add you to one."
              }
              action={
                canCreateOrganization ? (
                  <Button asChild>
                    <Link href={appRoutes.createOrganization}>
                      <Plus /> Create organization
                    </Link>
                  </Button>
                ) : undefined
              }
            />
          </main>
        </div>
      </ProtectedRoute>
    );
  }

  return <PageSpinner />;
}
