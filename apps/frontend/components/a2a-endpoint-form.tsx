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
                ? "An endpoint stays with the agent it was made for."
                : "The agent outside callers talk to."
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
            description="Shown to outside callers on the agent card, in place of the agent's own description."
          />

          <FormSwitchField
            name="enabled"
            label="Enabled"
            description="When disabled, the endpoint answers every call with Not Found."
            checked={formData.enabled}
            onCheckedChange={(checked) => setField("enabled", checked)}
            disabled={isSubmitting || readOnly}
          />

          <FormSwitchField
            name="search"
            label="Web search"
            description="Allow this endpoint's runs to search the web when the Agent's Web search is also on — using the Provider's Web search setting."
            checked={formData.search}
            onCheckedChange={(checked) => setField("search", checked)}
            disabled={isSubmitting || readOnly}
          />

          <FormSwitchField
            name="includeMemories"
            label="Include memories"
            description={
              <>
                Give this endpoint&apos;s sessions your User facts and the
                agent&apos;s recent session recaps, and let the agent search its
                past recaps.
                {formData.includeMemories && (
                  <FieldWarning className="mt-1">
                    Anyone holding a token for this endpoint could get the agent
                    to repeat your User facts and recaps of your sessions.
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
            description="Write a recap of each of this endpoint's sessions, which this agent can find later. Clients never create User facts."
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
      backHref={routes.a2aEndpoints}
      backLabel="Back to A2A endpoints"
    >
      {form}
    </DetailFormState>
  );
}

export { A2aEndpointForm };
