import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { scopedTitle } from "@/lib/page-title";
import { backendPath, readSeeds, serverRead } from "@/lib/server-read";
import { SeededAuth } from "@/components/auth-provider";
import { OpenAgentProvider } from "@/components/open-agent-provider";
import { ProtectedRoute } from "@/components/protected-route";
import { RememberWorkspace } from "@/components/remember-workspace";
import type { Workspace } from "@platypus/schemas";

function readWorkspace(orgId: string, workspaceId: string) {
  return serverRead<Workspace>(
    backendPath`/organizations/${orgId}/workspaces/${workspaceId}`,
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orgId: string; workspaceId: string }>;
}): Promise<Metadata> {
  const { orgId, workspaceId } = await params;
  const workspace = await readWorkspace(orgId, workspaceId);

  return { title: scopedTitle(workspace.ok ? workspace.body.name : undefined) };
}

export default async function WorkspaceLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ orgId: string; workspaceId: string }>;
}>) {
  const { orgId, workspaceId } = await params;
  const path = backendPath`/organizations/${orgId}/workspaces/${workspaceId}`;
  const [workspace, seeds] = await Promise.all([
    readWorkspace(orgId, workspaceId),
    readSeeds([path, `${path}/agents`, `${path}/providers`]),
  ]);

  if (!workspace.ok && workspace.status === 404) {
    notFound();
  }
  if (!workspace.ok && workspace.status !== 401 && workspace.status !== 403) {
    throw new Error(`Workspace read failed: ${workspace.status}`);
  }

  return (
    <SeededAuth seeds={seeds} orgId={orgId} workspaceId={workspaceId}>
      <ProtectedRoute requireWorkspaceAccess>
        <RememberWorkspace workspaceId={workspaceId} />
        <OpenAgentProvider orgId={orgId} workspaceId={workspaceId}>
          {children}
        </OpenAgentProvider>
      </ProtectedRoute>
    </SeededAuth>
  );
}
