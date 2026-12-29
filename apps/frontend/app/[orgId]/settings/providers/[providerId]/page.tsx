import type { Metadata } from "next";
import { ProviderForm } from "@/components/provider-form";
import { ResourcePage } from "@/components/resource-page";

export const metadata: Metadata = { title: "Edit Provider" };

async function EditOrgProviderPage({
  params,
}: {
  params: Promise<{ orgId: string; providerId: string }>;
}) {
  const { orgId, providerId } = await params;

  return (
    <ResourcePage title="Edit Provider">
      <ProviderForm orgId={orgId} providerId={providerId} />
    </ResourcePage>
  );
}

export default EditOrgProviderPage;
