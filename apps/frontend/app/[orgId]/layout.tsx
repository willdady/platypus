import { SeededAuth } from "@/components/auth-provider";
import { ProtectedRoute } from "@/components/protected-route";
import { backendPath, readSeeds } from "@/lib/server-read";

export default async function OrgLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ orgId: string }>;
}) {
  const { orgId } = await params;
  const seeds = await readSeeds([
    backendPath`/organizations/${orgId}`,
    backendPath`/organizations/${orgId}/membership`,
    backendPath`/organizations/${orgId}/workspaces`,
  ]);

  return (
    <SeededAuth seeds={seeds} orgId={orgId}>
      <ProtectedRoute requireOrgAccess>{children}</ProtectedRoute>
    </SeededAuth>
  );
}
