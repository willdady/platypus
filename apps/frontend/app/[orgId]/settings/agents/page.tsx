import type { Metadata } from "next";
import { OrgAgentsList } from "@/components/org-agents-list";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Organization Agents" };

async function OrgAgentsPage({
  params,
}: {
  params: Promise<{ orgId: string }>;
}) {
  const { orgId } = await params;

  return (
    <div>
      <PageHeader
        title="Organization Agents"
        description="Shared Agents are promoted from a Workspace and run in any Workspace they are attached to. They are managed here on the Organization surface and can only be archived once detached from every Workspace."
      />
      <OrgAgentsList orgId={orgId} />
    </div>
  );
}

export default OrgAgentsPage;
