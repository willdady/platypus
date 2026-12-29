"use client";

import {
  FieldDescription,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { FormTextField } from "@/components/form-text-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { ProviderPointerSelect } from "@/components/provider-pointer-select";
import { ExpandableTextarea } from "@/components/expandable-textarea";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { FormFooterButtons } from "@/components/form-footer-buttons";
import { DetailFormState } from "@/components/detail-form-state";
import { ReadErrorAlert } from "@/components/read-error-alert";
import { hardNavigate } from "@/components/unsaved-changes-guard";
import { useEntityDelete, useEntityForm } from "@/hooks/use-entity-form";
import { useRouter } from "next/navigation";
import { type Workspace, type Provider } from "@platypus/schemas";
import { CONTEXT_MAX_LENGTH } from "@platypus/schemas";
import {
  canManageWorkspaceDelegation,
  canTransferWorkspace,
} from "@/lib/authorization";
import { TransferWorkspaceAction } from "@/components/transfer-workspace-dialog";
import { useAuth } from "@/components/auth-provider";
import { Skeleton } from "@/components/ui/skeleton";
import { useScopedList } from "@/hooks/use-scoped-list";
import Link from "next/link";
import {
  FieldSkeleton,
  FooterSkeleton,
  FormSkeletonGroup,
  FormSkeletonSet,
  SwitchRowSkeleton,
  TextareaSkeleton,
} from "@/components/form-skeleton";
import { orgRoutes, withBasePath, workspaceRoutes } from "@/lib/routes";
import { useOrganization } from "@/hooks/use-organization";

type WorkspaceFormProps = {
  orgId: string;
  workspaceId: string;
};

// why: no field retracts an error keyed to these, so they stay unlisted
const RETRACTABLE_FIELDS = [
  "name",
  "context",
  "memoryExtractionProviderId",
  "memoryEmbeddingProviderId",
] as const;

type WorkspaceFormData = {
  name: string;
  context: string;
  memoryExtractionProviderId: string | null;
  memoryEmbeddingProviderId: string | null;
  providerSelfManagement: boolean;
  mcpSelfManagement: boolean;
  inboundTriggersAllowed: boolean;
};

function WorkspaceFormSkeleton({ delegation }: { delegation: boolean }) {
  return (
    <div>
      <FormSkeletonSet>
        <FormSkeletonGroup>
          <FieldSkeleton />
          <TextareaSkeleton counter description={1} />
          <FieldSkeleton description={2} />
          <FieldSkeleton description={2} />
          <FieldSkeleton description={2} />
          <FieldSkeleton description={1} />
        </FormSkeletonGroup>
        {delegation && (
          <FormSkeletonGroup>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3.5 w-56" />
            </div>
            <SwitchRowSkeleton align="end" />
            <SwitchRowSkeleton align="end" />
            <SwitchRowSkeleton align="end" />
          </FormSkeletonGroup>
        )}
      </FormSkeletonSet>
      <FooterSkeleton buttons={2} />
    </div>
  );
}

function WorkspaceForm({ orgId, workspaceId }: WorkspaceFormProps) {
  const { actor } = useAuth();
  const canManageDelegation = canManageWorkspaceDelegation(actor);
  const canTransfer = canTransferWorkspace(actor);
  const router = useRouter();

  const {
    data: providersData,
    results: providers,
    error: providersError,
    isLoading: providersLoading,
    mutate: mutateProviders,
  } = useScopedList<Provider>("providers", { orgId, workspaceId });
  const providersFailed = Boolean(providersError && !providersData);

  const {
    data: organization,
    error: organizationError,
    mutate: mutateOrganization,
  } = useOrganization(orgId, {
    enabled: canManageDelegation,
  });
  const inboundGate = organization?.inboundTriggerGate;
  const organizationReadFailed = Boolean(organizationError && !organization);

  const {
    loadState,
    formData,
    setFormData,
    validationErrors,
    isSubmitting,
    canSubmit,
    handleChange,
    toFieldChange,
    setField,
    submit,
  } = useEntityForm<WorkspaceFormData, Workspace, Workspace>({
    initialData: {
      name: "",
      context: "",
      memoryExtractionProviderId: null as string | null,
      memoryEmbeddingProviderId: null as string | null,
      providerSelfManagement: false,
      mcpSelfManagement: false,
      inboundTriggersAllowed: false,
    },
    entity: "workspaces",
    scope: { orgId },
    id: workspaceId,
    fromRecord: (workspace) => ({
      name: workspace.name,
      context: workspace.context || "",
      memoryExtractionProviderId: workspace.memoryExtractionProviderId || null,
      memoryEmbeddingProviderId: workspace.memoryEmbeddingProviderId || null,
      providerSelfManagement: workspace.providerSelfManagement ?? false,
      mcpSelfManagement: workspace.mcpSelfManagement ?? false,
      inboundTriggersAllowed: workspace.inboundTriggersAllowed ?? false,
    }),
    retractableFields: RETRACTABLE_FIELDS,
    buildPayload: (data) => ({
      name: data.name,
      context: data.context || null,
      memoryExtractionProviderId: data.memoryExtractionProviderId,
      memoryEmbeddingProviderId: data.memoryEmbeddingProviderId,
      providerSelfManagement: data.providerSelfManagement,
      mcpSelfManagement: data.mcpSelfManagement,
      inboundTriggersAllowed: data.inboundTriggersAllowed,
    }),
    successMessage: "Workspace updated",
    onSuccess: () => {
      router.refresh();
    },
  });

  const { dialogProps, openDeleteDialog } = useEntityDelete<Workspace>({
    entity: "workspaces",
    scope: { orgId },
    id: workspaceId,
    successMessage: "Workspace deleted",
    onSuccess: () => {
      // why: a full load, or the deleted Workspace stays cached in the app shell
      hardNavigate(withBasePath(orgRoutes(orgId).root));
    },
  });

  return (
    <DetailFormState
      {...loadState}
      // why: the provider selects resolve against this list, or render blank
      isLoading={providersLoading || loadState.isLoading}
      subject="workspace"
      skeleton={<WorkspaceFormSkeleton delegation={canManageDelegation} />}
      backHref={workspaceRoutes(orgId, workspaceId).root}
      backLabel="Back to Workspace"
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FieldSet className="mb-6">
          <FieldGroup>
            <FormTextField
              label="Name"
              name="name"
              placeholder="Workspace name"
              value={formData.name}
              onChange={toFieldChange("name")}
              disabled={isSubmitting}
              error={validationErrors.name}
              initialFocus
            />

            <ExpandableTextarea
              id="context"
              label="About this Workspace"
              placeholder="Optional context for this workspace"
              value={formData.context}
              onChange={handleChange}
              disabled={isSubmitting}
              className="!font-mono"
              maxLength={CONTEXT_MAX_LENGTH}
              error={validationErrors.context}
              description="Context included in every Session, Trigger run and A2A conversation in this Workspace."
            />

            {providersFailed && (
              <ReadErrorAlert
                error={providersError}
                subject="providers"
                onRetry={() => void mutateProviders()}
              />
            )}

            <ProviderPointerSelect
              kind="memoryExtraction"
              label="Memory extraction Provider"
              noneLabel="Disabled"
              description="Extracts memories from conversations. Only Providers with a Memory extraction model are listed."
              value={formData.memoryExtractionProviderId}
              onChange={(value) =>
                setField("memoryExtractionProviderId", value)
              }
              error={validationErrors.memoryExtractionProviderId}
              disabled={isSubmitting}
              providers={providers}
            />

            <ProviderPointerSelect
              kind="embedding"
              label="Memory embedding Provider"
              noneLabel="Disabled"
              description="Generates memory embeddings. Only Providers with a Memory embedding model are listed."
              value={formData.memoryEmbeddingProviderId}
              onChange={(value) => setField("memoryEmbeddingProviderId", value)}
              error={validationErrors.memoryEmbeddingProviderId}
              disabled={isSubmitting}
              providers={providers}
            />
          </FieldGroup>
        </FieldSet>

        {canManageDelegation && (
          <FieldSet className="mb-6">
            <FieldLegend>Admin controls</FieldLegend>
            <FieldDescription>
              Only Org Admins can see and change these.
            </FieldDescription>
            <FieldGroup>
              <FormSwitchField
                align="end"
                name="providerSelfManagement"
                label="Owner-managed providers"
                description="Let the Workspace Owner create and edit Workspace Providers. Off by default (Org Admins only)."
                checked={formData.providerSelfManagement}
                disabled={isSubmitting}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({
                    ...prev,
                    providerSelfManagement: checked,
                  }))
                }
              />

              <FormSwitchField
                align="end"
                name="mcpSelfManagement"
                label="Owner-managed MCP servers"
                description="Let the Workspace Owner add and authorize their own MCP servers, e.g. for personal-credential integrations. Off by default (Org Admins only)."
                checked={formData.mcpSelfManagement}
                disabled={isSubmitting}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({
                    ...prev,
                    mcpSelfManagement: checked,
                  }))
                }
              />

              <FormSwitchField
                align="end"
                name="inboundTriggersAllowed"
                label="Allow Inbound Triggers"
                description={
                  organizationReadFailed ? (
                    <>
                      Couldn&apos;t load your organization&apos;s Inbound
                      Trigger settings, so this is disabled.{" "}
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto p-0 align-baseline underline"
                        onClick={() => void mutateOrganization()}
                      >
                        Retry
                      </Button>
                    </>
                  ) : inboundGate === "off" || inboundGate === "all" ? (
                    <>
                      {inboundGate === "all"
                        ? "Your organization allows Inbound Triggers in every workspace."
                        : "Your organization doesn't allow Inbound Triggers."}{" "}
                      Change this in the organization&apos;s{" "}
                      <Link
                        href={orgRoutes(orgId).settings.inboundTriggers}
                        className="underline"
                      >
                        Inbound Triggers
                      </Link>{" "}
                      settings.
                    </>
                  ) : (
                    <>
                      Let this Workspace&apos;s Inbound Triggers accept outside
                      calls. Off by default.
                    </>
                  )
                }
                checked={formData.inboundTriggersAllowed}
                disabled={isSubmitting || inboundGate !== "selected"}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({
                    ...prev,
                    inboundTriggersAllowed: checked,
                  }))
                }
              />
            </FieldGroup>
          </FieldSet>
        )}

        <div className="flex flex-col items-start gap-4">
          <FormFooterButtons
            type="submit"
            submitText="Save"
            pending={isSubmitting}
            submitDisabled={isSubmitting || !canSubmit}
            deleteVisible
            deleteDisabled={isSubmitting}
            onDelete={openDeleteDialog}
          />
          {canTransfer && (
            <>
              <Separator />
              <TransferWorkspaceAction
                orgId={orgId}
                workspaceId={workspaceId}
                providers={providers}
              />
            </>
          )}
        </div>

        <DeleteConfirmDialog
          noun="workspace"
          requireTypedConfirmation
          {...dialogProps}
        />
      </form>
    </DetailFormState>
  );
}

export { WorkspaceForm };
