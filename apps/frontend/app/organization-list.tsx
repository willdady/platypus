"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building, FolderClosed, Plus } from "lucide-react";
import type { Organization, OwnWorkspace } from "@platypus/schemas";
import { MAIN_CONTENT_ID } from "@/components/skip-link";
import { Button } from "@/components/ui/button";
import { PageSpinner } from "@/components/page-spinner";
import { useScopedList } from "@/hooks/use-scoped-list";
import { ProtectedRoute } from "@/components/protected-route";
import { Header } from "@/components/header";
import { EmptyCard } from "@/components/empty-card";
import { useAuth } from "@/components/auth-provider";
import { appRoutes, orgRoutes, workspaceRoutes } from "@/lib/routes";
import { isOperator } from "@/lib/authorization";
import { rememberedWorkspace } from "@/lib/last-workspace";
import { ownWorkspacesEntity } from "@/lib/api-write";
import { sortByName } from "@/lib/utils";

function FullPageCard({
  heading,
  icon,
  title,
  description,
  action,
}: {
  heading: string;
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <ProtectedRoute>
      <div className="min-h-screen flex flex-col">
        <Header />
        <main
          id={MAIN_CONTENT_ID}
          className="flex-1 flex flex-col items-center justify-center p-8"
        >
          <h1 className="sr-only">{heading}</h1>
          <EmptyCard
            className="flex-none max-w-md"
            icon={icon}
            title={title}
            description={description}
            action={action}
          />
        </main>
      </div>
    </ProtectedRoute>
  );
}

// why: Home starts one fresh read per signed-in User, since SWR can dedupe mount revalidation after a User switch
const FRESH_READ_CONFIG = {
  revalidateOnMount: false,
  revalidateIfStale: false,
} as const;

export default function Home() {
  const { user, actor, isAuthLoading: isAuthLoadingUser } = useAuth();
  const router = useRouter();

  const {
    data: ownWorkspacesData,
    results: ownWorkspaces,
    error: ownWorkspacesError,
    mutate: mutateOwnWorkspaces,
  } = useScopedList<OwnWorkspace>(ownWorkspacesEntity, {}, FRESH_READ_CONFIG);

  const {
    data: organizationsData,
    results: organizations,
    error: organizationsError,
    mutate: mutateOrganizations,
  } = useScopedList<Organization>("organizations", {}, FRESH_READ_CONFIG);

  const userId = user?.id ?? null;
  const [freshOwnFor, setFreshOwnFor] = useState<string | null>(null);
  const [freshOrganizationsFor, setFreshOrganizationsFor] = useState<
    string | null
  >(null);
  const ownWorkspacesFresh = userId !== null && freshOwnFor === userId;
  const organizationsFresh =
    userId !== null && freshOrganizationsFor === userId;

  const sortedOwnWorkspaces = useMemo(
    () => sortByName(ownWorkspaces),
    [ownWorkspaces],
  );

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const settleOwn = () => {
      if (!cancelled) setFreshOwnFor(userId);
    };
    const settleOrganizations = () => {
      if (!cancelled) setFreshOrganizationsFor(userId);
    };
    void Promise.resolve(mutateOwnWorkspaces()).then(settleOwn, settleOwn);
    void Promise.resolve(mutateOrganizations()).then(
      settleOrganizations,
      settleOrganizations,
    );
    return () => {
      cancelled = true;
    };
  }, [userId, mutateOwnWorkspaces, mutateOrganizations]);

  useEffect(() => {
    if (!user || isAuthLoadingUser || !ownWorkspacesFresh) return;
    if (ownWorkspacesError || !ownWorkspacesData) return;

    const rememberedId = rememberedWorkspace(user.id);
    const target =
      sortedOwnWorkspaces.find((workspace) => workspace.id === rememberedId) ??
      sortedOwnWorkspaces[0];
    if (target) {
      router.replace(workspaceRoutes(target.organizationId, target.id).root);
      return;
    }

    if (!organizationsFresh || organizationsError || !organizationsData) {
      return;
    }
    if (organizations.length > 0) {
      router.replace(orgRoutes(organizations[0].id).root);
    }
  }, [
    user,
    isAuthLoadingUser,
    ownWorkspacesFresh,
    ownWorkspacesError,
    ownWorkspacesData,
    sortedOwnWorkspaces,
    organizationsFresh,
    organizationsError,
    organizationsData,
    organizations,
    router,
  ]);

  if (isAuthLoadingUser) {
    return <PageSpinner />;
  }

  if (!user) {
    return <ProtectedRoute>{null}</ProtectedRoute>;
  }

  if (!ownWorkspacesFresh) {
    return <PageSpinner />;
  }

  if (ownWorkspacesError) {
    return (
      <FullPageCard
        heading="Workspaces"
        icon={<FolderClosed />}
        title="Couldn't load workspaces"
        description="The list of workspaces could not be read. Try again in a moment."
        action={
          <Button onClick={() => void mutateOwnWorkspaces()}>Retry</Button>
        }
      />
    );
  }

  if (!ownWorkspacesData) {
    return <PageSpinner />;
  }

  if (sortedOwnWorkspaces.length > 0) {
    return <PageSpinner />;
  }

  if (!organizationsFresh) {
    return <PageSpinner />;
  }

  if (organizationsError) {
    return (
      <FullPageCard
        heading="Organizations"
        icon={<Building />}
        title="Couldn't load organizations"
        description="The list of organizations could not be read. Try again in a moment."
        action={
          <Button onClick={() => void mutateOrganizations()}>Retry</Button>
        }
      />
    );
  }

  if (!organizationsData) {
    return <PageSpinner />;
  }

  if (organizations.length > 0) {
    return <PageSpinner />;
  }

  const canCreateOrganization = isOperator(actor);
  return (
    <FullPageCard
      heading="Organizations"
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
  );
}
