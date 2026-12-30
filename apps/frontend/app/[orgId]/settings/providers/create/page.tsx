import type { Metadata } from "next";
import { ProviderForm } from "@/components/provider-form";
import { ResourcePage } from "@/components/resource-page";

export const metadata: Metadata = { title: "Add Provider" };

async function CreateOrgProviderPage({
  params,
}: {
  params: Promise<{ orgId: string }>;
}) {
  const { orgId } = await params;

  return (
    <ResourcePage title="Add Provider">
      <ProviderForm orgId={orgId} />
    </ResourcePage>
  );
}

export default CreateOrgProviderPage;
