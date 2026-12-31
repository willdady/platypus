"use client";

import { useRouter } from "next/navigation";
import {
  A2A_ENDPOINT_DESCRIPTION_MAX_LENGTH,
  A2A_ENDPOINT_NAME_MAX_LENGTH,
  type A2aEndpoint,
  type A2aEndpointListItem,
  type A2aToken,
  type Agent,
} from "@platypus/schemas";
import { FieldGroup, FieldSet } from "@/components/ui/field";
import { SelectItem } from "@/components/ui/select";
import { FormTextField } from "@/components/form-text-field";
import { FormTextareaField } from "@/components/form-textarea-field";
import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { FieldWarning } from "@/components/field-warning";
import { FormFooterButtons } from "@/components/form-footer-buttons";
import { DetailFormState } from "@/components/detail-form-state";
import {
  DescriptionSkeleton,
  EmptyListSkeleton,
  FieldSkeleton,
  FooterSkeleton,
  FormSkeletonGroup,
  FormSkeletonSet,
  LabelSkeleton,
  SwitchRowSkeleton,
} from "@/components/form-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { AgentAvatar } from "@/components/agent-avatar";
import { A2aEndpointNotices } from "@/components/a2a-endpoint-notices";
import { A2aTokens, ACCESS_SECTION_ID } from "@/components/a2a-tokens";
import { ReadOnlyAlert } from "@/components/read-only-alert";
import { useAuth } from "@/components/auth-provider";
import { useEntityDelete, useEntityForm } from "@/hooks/use-entity-form";
import { useScopedList } from "@/hooks/use-scoped-list";
import { workspaceRoutes } from "@/lib/routes";
import type { Serialized } from "@/lib/api-write";

type Endpoint = Serialized<A2aEndpoint> & {
  tokens: Serialized<A2aToken>[];
  agentName?: A2aEndpointListItem["agentName"];
  agentArchived?: A2aEndpointListItem["agentArchived"];
};

const INITIAL_DATA = {
  agentId: "",
  name: "",
  description: "",
  enabled: true,
  search: false,
  includeMemories: false,
  extractMemories: false,
};

function A2aEndpointFormSkeleton({ editing }: { editing: boolean }) {
  return (
    <div>
      <FormSkeletonSet>
        <FormSkeletonGroup>
          <FieldSkeleton description={1} />
          <FieldSkeleton description={1} />
          <FieldSkeleton boxClassName="h-16" description={[2, 1]} />
          <SwitchRowSkeleton description={[2, 1]} />
          <SwitchRowSkeleton description={[3, 1]} />
          <SwitchRowSkeleton description={[2, 1]} />
          <SwitchRowSkeleton description={[2, 1]} />
          {editing && (
            <>
              <FieldSkeleton />
              <div className="flex flex-col gap-3">
                <LabelSkeleton className="w-14" />
                <DescriptionSkeleton lines={[3, 1]} />
                <EmptyListSkeleton />
                <div className="flex gap-2">
                  <Skeleton className="h-9 flex-1" />
                  <Skeleton className="h-9 w-32" />
                  <Skeleton className="h-9 w-28" />
                </div>
              </div>
            </>
          )}
        </FormSkeletonGroup>
      </FormSkeletonSet>
      <FooterSkeleton buttons={editing ? 2 : 1} />
    </div>
  );
}

function A2aEndpointForm({
  orgId,
  workspaceId,
  endpointId,
}: {
  orgId: string;
  workspaceId: string;
  endpointId?: string;
}) {
  const router = useRouter();
  const { ownsWorkspace } = useAuth();
  const scope = { orgId, workspaceId };
  const routes = workspaceRoutes(orgId, workspaceId).settings;
  const isEditMode = !!endpointId;
  const readOnly = !ownsWorkspace;

  const { results: agents } = useScopedList<Agent>("agents", scope);

  const {
    record: endpoint,
    mutateRecord,
    loadState,
    formData,
    setField,
    validationErrors,
    isSubmitting,
    canSubmit,
    toFieldChange,
    submit,
  } = useEntityForm<typeof INITIAL_DATA, A2aEndpoint, Endpoint>({
    initialData: INITIAL_DATA,
    entity: "a2a-endpoints",
    scope,
    id: endpointId,
    fromRecord: (record) => ({
      agentId: record.agentId,
      name: record.name,
      description: record.description,
      enabled: record.enabled,
      search: record.search,
      includeMemories: record.includeMemories,
      extractMemories: record.extractMemories,
    }),
    retractableFields: ["agentId", "name", "description", "enabled"],
    buildPayload: (data) =>
      isEditMode
        ? {
            name: data.name,
            description: data.description,
            enabled: data.enabled,
            search: data.search,
            includeMemories: data.includeMemories,
            extractMemories: data.extractMemories,
          }
        : {
            agentId: data.agentId,
            enabled: data.enabled,
            search: data.search,
            includeMemories: data.includeMemories,
            extractMemories: data.extractMemories,
            ...(data.name.trim() ? { name: data.name } : {}),
            ...(data.description.trim()
              ? { description: data.description }
              : {}),
          },
    successMessage: () =>
      isEditMode ? "A2A endpoint updated" : "A2A endpoint created",
    onSuccess: (saved) =>
      router.push(
        isEditMode
          ? routes.a2aEndpoints
          : `${routes.a2aEndpointDetail(saved.id)}#${ACCESS_SECTION_ID}`,
      ),
  });

  const { dialogProps, openDeleteDialog } = useEntityDelete({
    entity: "a2a-endpoints",
    scope,
    id: endpointId,
    successMessage: "A2A endpoint deleted",
    onSuccess: () => router.push(routes.a2aEndpoints),
  });

  const selectAgent = (agentId: string) => {
    const previous = agents.find((a) => a.id === formData.agentId);
    const next = agents.find((a) => a.id === agentId);
    setField("agentId", agentId);
    if (!next) return;
    for (const field of ["name", "description"] as const) {
      const current = formData[field];
      if (!current.trim() || current === previous?.[field])
        setField(field, next[field]);
    }
  };

  const form = (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {readOnly && (
        <ReadOnlyAlert>
          Only the Workspace Owner can create or edit A2A endpoints in this
          Workspace.
        </ReadOnlyAlert>
      )}
      <A2aEndpointNotices orgId={orgId} workspaceId={workspaceId} />

      <FieldSet className="mb-6">
        <FieldGroup>
          <FormSelectField
            label="Agent"
            name="agentId"
            value={formData.agentId}
            onValueChange={selectAgent}
            disabled={isSubmitting || isEditMode || readOnly}
            placeholder="Select an agent"
            error={validationErrors.agentId}
            description={
              isEditMode
                ? "The Agent is fixed after creation."
                : "Agent outside callers talk to."
            }
          >
            {endpoint?.agentArchived &&
              !agents.some((agent) => agent.id === endpoint.agentId) && (
                <SelectItem value={endpoint.agentId} disabled>
                  {endpoint.agentName ?? "Unknown Agent"} (archived)
                </SelectItem>
              )}
            {agents.map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                <AgentAvatar agent={agent} className="size-5" decorative />
                {agent.name}
              </SelectItem>
            ))}
          </FormSelectField>

          <FormTextField
            label="Name"
            name="name"
            value={formData.name}
            onChange={toFieldChange("name")}
            disabled={isSubmitting || readOnly}
            error={validationErrors.name}
            maxLength={A2A_ENDPOINT_NAME_MAX_LENGTH}
            placeholder={isEditMode ? undefined : "The agent's name"}
            description="Shown to outside callers on the agent card."
          />

          <FormTextareaField
            label="Description"
            name="description"
            value={formData.description}
            onChange={toFieldChange("description")}
            disabled={isSubmitting || readOnly}
            error={validationErrors.description}
            maxLength={A2A_ENDPOINT_DESCRIPTION_MAX_LENGTH}
            placeholder={isEditMode ? undefined : "The agent's description"}
            description="Shown on the agent card instead of the Agent's description."
          />

          <FormSwitchField
            name="enabled"
            label="Enabled"
            description="Disabled endpoints answer every call with Not Found."
            checked={formData.enabled}
            onCheckedChange={(checked) => setField("enabled", checked)}
            disabled={isSubmitting || readOnly}
          />

          <FormSwitchField
            name="search"
            label="Web search"
            description="Let runs search the web when the Agent's Web search is on, using the Provider's setting."
            checked={formData.search}
            onCheckedChange={(checked) => setField("search", checked)}
            disabled={isSubmitting || readOnly}
          />

          <FormSwitchField
            name="includeMemories"
            label="Include memories"
            description={
              <>
                Give Sessions your User facts and the Agent&apos;s recent
                recaps, and let it search past recaps.
                {formData.includeMemories && (
                  <FieldWarning className="mt-1">
                    Anyone with a token for this endpoint could make the Agent
                    reveal your User facts and Session recaps.
                  </FieldWarning>
                )}
              </>
            }
            checked={formData.includeMemories}
            onCheckedChange={(checked) => setField("includeMemories", checked)}
            disabled={isSubmitting || readOnly}
          />

          <FormSwitchField
            name="extractMemories"
            label="Extract memories"
            description="Write a recap of each Session for the Agent to find later. Clients never create User facts."
            checked={formData.extractMemories}
            onCheckedChange={(checked) => setField("extractMemories", checked)}
            disabled={isSubmitting || readOnly}
          />

          {endpoint && (
            <A2aTokens
              orgId={orgId}
              endpoint={endpoint}
              mutate={mutateRecord}
            />
          )}
        </FieldGroup>
      </FieldSet>

      {!readOnly && (
        <FormFooterButtons
          type="submit"
          submitText={isEditMode ? "Update" : "Save"}
          pending={isSubmitting}
          submitDisabled={isSubmitting || !canSubmit || !formData.agentId}
          deleteVisible={isEditMode}
          deleteDisabled={isSubmitting}
          onDelete={openDeleteDialog}
        />
      )}

      <DeleteConfirmDialog
        noun="A2A endpoint"
        consequence="Its URL and every one of its tokens stop working straight away."
        {...dialogProps}
      />
    </form>
  );

  return (
    <DetailFormState
      {...loadState}
      subject="A2A endpoint"
      skeleton={<A2aEndpointFormSkeleton editing={isEditMode} />}
      backHref={routes.a2aEndpoints}
      backLabel="Back to A2A endpoints"
    >
      {form}
    </DetailFormState>
  );
}

export { A2aEndpointForm };
