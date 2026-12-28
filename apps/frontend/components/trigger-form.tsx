"use client";

import { FieldGroup, FieldSet } from "@/components/ui/field";
import { ExpandableTextarea } from "@/components/expandable-textarea";
import { FormTextField } from "@/components/form-text-field";
import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { AgentAvatar } from "@/components/agent-avatar";
import { FormAdvancedSection } from "@/components/form-advanced-section";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { DetailFormState } from "@/components/detail-form-state";
import { FormFooterButtons } from "@/components/form-footer-buttons";
import { ReadErrorAlert } from "@/components/read-error-alert";
import {
  CollapsibleSkeleton,
  FieldSkeleton,
  FooterSkeleton,
  FormSkeletonGroup,
  FormSkeletonSet,
  SwitchRowSkeleton,
  TextareaSkeleton,
} from "@/components/form-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useCallback, useState } from "react";
import { deepEqual } from "@/lib/deep-equal";
import { useEntityDelete, useEntityForm } from "@/hooks/use-entity-form";
import { useRouter } from "next/navigation";
import { ShieldOff } from "lucide-react";
import { SelectItem } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { TriggerCronFields } from "@/components/trigger-cron-fields";
import { TriggerEventFields } from "@/components/trigger-event-fields";
import { useEventFilterListsLoading } from "@/hooks/use-event-filter-lists-loading";
import { TriggerInboundFields } from "@/components/trigger-inbound-fields";
import {
  type Trigger,
  type Agent,
  type TriggerType,
  type CronTriggerConfig,
  type EventTriggerConfig,
  type InboundTriggerConfig,
} from "@platypus/schemas";
import {
  gateAdmits,
  triggerTypeSchema,
  TRIGGER_DESCRIPTION_MAX_LENGTH,
  TRIGGER_INSTRUCTION_MAX_LENGTH,
  TRIGGER_MAX_RUNS_TO_KEEP_MAX,
  TRIGGER_MAX_RUNS_TO_KEEP_MIN,
  TRIGGER_NAME_MAX_LENGTH,
} from "@platypus/schemas";
import type { FormErrors } from "@/lib/form-errors";
import { workspaceRoutes } from "@/lib/routes";
import { type Serialized } from "@/lib/api-write";
import { TRIGGER_TYPE_LABELS } from "@/components/trigger-list";
import { useOrganization } from "@/hooks/use-organization";
import { useWorkspace } from "@/hooks/use-workspace";
import { useAuth } from "@/components/auth-provider";
import { ReadOnlyAlert } from "@/components/read-only-alert";

const INSTRUCTION_PLACEHOLDERS: Record<TriggerType, string> = {
  cron: "Generate a daily report of...",
  event: "Process the incoming event and...",
  inbound: "Work on the issue named in issueKey and...",
};

const INSTRUCTION_DESCRIPTIONS: Record<TriggerType, string> = {
  cron: "The message sent to the agent each time this trigger runs",
  event:
    "The message sent to the agent when the event occurs. Event data is included automatically.",
  inbound:
    "The message sent to the agent on each call. The call's inputs appear above it with their descriptions, so refer to them by name.",
};

export type SavedTrigger = {
  id: string;
  token?: string;
  tokenExpiresAt?: string | null;
};

type TriggerTypeFieldsBase = {
  valid: boolean;
  // why: true means it took over, so the form must not navigate away
  onSaved?: (saved: SavedTrigger) => boolean;
};

export type TriggerTypeFields =
  | (TriggerTypeFieldsBase & { type: "cron"; config: CronTriggerConfig })
  | (TriggerTypeFieldsBase & { type: "event"; config: EventTriggerConfig })
  | (TriggerTypeFieldsBase & { type: "inbound"; config: InboundTriggerConfig });

export type TriggerFieldsProps = {
  active: boolean;
  trigger?: Serialized<Trigger>;
  scope: { orgId: string; workspaceId: string };
  disabled: boolean;
  errors: FormErrors;
  clearErrors: (...ids: string[]) => void;
  onChange: (fields: TriggerTypeFields) => void;
  mutateRecord: () => Promise<unknown>;
  readOnly?: boolean;
};

const TRIGGER_TYPE_FIELDS = {
  cron: TriggerCronFields,
  event: TriggerEventFields,
  inbound: TriggerInboundFields,
} satisfies Record<TriggerType, React.ComponentType<TriggerFieldsProps>>;

// why: no form field retracts an error keyed to these, so they stay set
const RETRACTABLE_FIELDS = [
  "name",
  "description",
  "agentId",
  "instruction",
  "cronExpression",
  "timezone",
  "config",
] as const;

type TriggerFormData = {
  name: string;
  description: string;
  agentId: string;
  instruction: string;
  enabled: boolean;
  maxRunsToKeep: number;
  search: boolean;
  includeMemories: boolean;
  extractMemories: boolean;
};

function TriggerFormSkeleton({ editing }: { editing: boolean }) {
  return (
    <div>
      <FormSkeletonSet>
        <FormSkeletonGroup>
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
          <TextareaSkeleton counter description={1} />
          <div className="flex w-full flex-col gap-3">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-9 w-44" />
          </div>
          <FieldSkeleton />
          <div className="flex gap-4">
            <FieldSkeleton className="flex-1" />
            <FieldSkeleton className="flex-1" />
          </div>
          <FieldSkeleton />
          <SwitchRowSkeleton />
          {editing && <SwitchRowSkeleton />}
          <CollapsibleSkeleton />
        </FormSkeletonGroup>
      </FormSkeletonSet>
      <FooterSkeleton buttons={editing ? 2 : 1} />
    </div>
  );
}

function TriggerForm({
  orgId,
  workspaceId,
  triggerId,
}: {
  orgId: string;
  workspaceId: string;
  triggerId?: string;
}) {
  const scope = { orgId, workspaceId };
  const { ownsWorkspace } = useAuth();
  const readOnly = !ownsWorkspace;

  const {
    data: agentsData,
    results: agents,
    error: agentsError,
    isLoading: agentsLoading,
    mutate: mutateAgents,
  } = useScopedList<Agent>("agents", scope);
  const agentsFailed = Boolean(agentsError && !agentsData);
  // why: derived, not written into the form, so a revalidated list can't overwrite the pick
  const defaultAgentId = triggerId ? "" : (agents[0]?.id ?? "");

  const [triggerType, setTriggerType] = useState<TriggerType>("cron");
  const [typeFields, setTypeFields] = useState<
    Partial<Record<TriggerType, TriggerTypeFields>>
  >({});
  // why: the first config a type reports is its clean value for isDirty
  const [typeBaselines, setTypeBaselines] = useState<
    Partial<Record<TriggerType, unknown>>
  >({});
  const reportTypeFields = useCallback((fields: TriggerTypeFields) => {
    setTypeFields((prev) => ({ ...prev, [fields.type]: fields }));
    setTypeBaselines((prev) =>
      fields.type in prev ? prev : { ...prev, [fields.type]: fields.config },
    );
  }, []);
  const selectedFields = typeFields[triggerType];
  const configChanged =
    !!selectedFields &&
    !deepEqual(selectedFields.config, typeBaselines[triggerType]);

  // why: tell an Owner before they wire a caller that would only get 404
  const { data: organization } = useOrganization(orgId);
  const { data: workspace } = useWorkspace(orgId, workspaceId);

  const router = useRouter();

  const {
    record: trigger,
    mutateRecord,
    loadState,
    formData,
    setFormData,
    validationErrors,
    isSubmitting,
    canSubmit,
    handleChange,
    toFieldChange,
    setNumberField,
    setField,
    clearErrors,
    submit,
  } = useEntityForm<TriggerFormData, SavedTrigger, Trigger>({
    initialData: {
      name: "",
      description: "",
      agentId: "",
      instruction: "",
      enabled: true,
      maxRunsToKeep: 10,
      search: false,
      includeMemories: false,
      extractMemories: false,
    },
    entity: "triggers",
    scope: { orgId, workspaceId },
    id: triggerId,
    fromRecord: (trigger) => ({
      name: trigger.name,
      description: trigger.description || "",
      agentId: trigger.agentId,
      instruction: trigger.instruction,
      enabled: trigger.enabled,
      maxRunsToKeep: trigger.maxRunsToKeep,
      search: trigger.search ?? false,
      includeMemories: trigger.includeMemories ?? false,
      extractMemories: trigger.extractMemories ?? false,
    }),
    sideState: { triggerType, configChanged },
    onSeed: (trigger) => setTriggerType(trigger.type),
    retractableFields: RETRACTABLE_FIELDS,
    buildPayload: (data) => {
      const base = {
        agentId: data.agentId || defaultAgentId,
        name: data.name,
        description: data.description || undefined,
        instruction: data.instruction,
        enabled: data.enabled,
        maxRunsToKeep: data.maxRunsToKeep,
        search: data.search,
        includeMemories: data.includeMemories,
        extractMemories: data.extractMemories,
      };
      // why: an update never carries scope; the stored type validates the config
      if (triggerId) {
        return { ...base, type: triggerType, config: selectedFields?.config };
      }
      // why: each arm carries its own config type; the alternative is a cast
      switch (selectedFields?.type) {
        case "cron":
          return {
            ...base,
            workspaceId,
            type: "cron",
            config: selectedFields.config,
          };
        case "event":
          return {
            ...base,
            workspaceId,
            type: "event",
            config: selectedFields.config,
          };
        case "inbound":
          return {
            ...base,
            workspaceId,
            type: "inbound",
            config: selectedFields.config,
          };
      }
      return undefined;
    },
    successMessage: () => (triggerId ? "Trigger updated" : "Trigger created"),
    onSuccess: (saved) => {
      if (selectedFields?.onSaved?.(saved)) return;
      router.push(workspaceRoutes(orgId, workspaceId).root);
    },
    failureMessage: "Failed to save trigger",
  });

  const filterListsLoading = useEventFilterListsLoading(trigger, scope);

  const { dialogProps, openDeleteDialog } = useEntityDelete({
    entity: "triggers",
    scope: { orgId, workspaceId },
    id: triggerId,
    successMessage: "Trigger deleted",
    onSuccess: () => router.push(workspaceRoutes(orgId, workspaceId).root),
  });

  const typeFieldsValid = selectedFields?.valid ?? false;

  const scheduleLocked = isSubmitting || readOnly || !!trigger?.firedAt;
  const gateClosed =
    organization !== undefined &&
    (organization.inboundTriggerGate !== "selected" ||
      workspace !== undefined) &&
    !gateAdmits(
      organization.inboundTriggerGate,
      workspace?.inboundTriggersAllowed,
    );

  const inboundBlocked = triggerType === "inbound" && gateClosed;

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
          Only the Workspace Owner can create or edit Triggers in this
          Workspace.
        </ReadOnlyAlert>
      )}
      <FieldSet className="mb-6">
        <FieldGroup>
          <FormSelectField
            label="Trigger type"
            name="trigger-type"
            value={triggerType}
            onValueChange={(value) => {
              const parsed = triggerTypeSchema.safeParse(value);
              if (parsed.success) setTriggerType(parsed.data);
            }}
            disabled={isSubmitting || readOnly || !!triggerId}
          >
            {Object.entries(TRIGGER_TYPE_LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </FormSelectField>

          {inboundBlocked && (
            <Alert>
              <ShieldOff />
              <AlertTitle>Inbound Triggers not allowed</AlertTitle>
              <AlertDescription>
                Your Organization doesn&apos;t allow Inbound Triggers in this
                Workspace.
              </AlertDescription>
            </Alert>
          )}

          {!inboundBlocked && (
            <>
              <FormTextField
                label="Name"
                name="name"
                placeholder="Daily report generation"
                value={formData.name}
                onChange={toFieldChange("name")}
                disabled={isSubmitting || readOnly}
                error={validationErrors.name}
                maxLength={TRIGGER_NAME_MAX_LENGTH}
                initialFocus
              />

              <FormTextField
                label="Description"
                name="description"
                placeholder="Optional description..."
                value={formData.description}
                onChange={toFieldChange("description")}
                disabled={isSubmitting || readOnly}
                error={validationErrors.description}
                maxLength={TRIGGER_DESCRIPTION_MAX_LENGTH}
              />

              <FormSelectField
                label="Agent"
                name="agentId"
                value={formData.agentId || defaultAgentId}
                onValueChange={(value) => setField("agentId", value)}
                disabled={isSubmitting || readOnly}
                placeholder="Select an agent"
                error={validationErrors.agentId}
              >
                {agents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    <AgentAvatar agent={agent} className="size-5" decorative />
                    {agent.name}
                  </SelectItem>
                ))}
              </FormSelectField>

              {agentsFailed && (
                <ReadErrorAlert
                  error={agentsError}
                  subject="agents"
                  onRetry={() => void mutateAgents()}
                />
              )}

              <ExpandableTextarea
                id="instruction"
                label="Instruction"
                placeholder={INSTRUCTION_PLACEHOLDERS[triggerType]}
                value={formData.instruction}
                onChange={handleChange}
                disabled={isSubmitting || readOnly}
                maxLength={TRIGGER_INSTRUCTION_MAX_LENGTH}
                error={validationErrors.instruction}
                description={INSTRUCTION_DESCRIPTIONS[triggerType]}
              />
            </>
          )}

          {Object.entries(TRIGGER_TYPE_FIELDS).map(([type, TypeFields]) => (
            <TypeFields
              key={type}
              active={type === triggerType && !inboundBlocked}
              trigger={trigger}
              scope={scope}
              disabled={isSubmitting || readOnly}
              readOnly={readOnly}
              errors={validationErrors}
              clearErrors={clearErrors}
              onChange={reportTypeFields}
              mutateRecord={mutateRecord}
            />
          ))}

          {!inboundBlocked && (
            <>
              <FormSwitchField
                name="search"
                label="Web search"
                description="Web search on the resolved provider — its built-in tool, or a Web-search backend selected on it"
                checked={formData.search}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({ ...prev, search: checked }))
                }
                disabled={isSubmitting || readOnly}
              />

              {triggerId && (
                <FormSwitchField
                  name="enabled"
                  label="Enabled"
                  description={
                    triggerType === "inbound"
                      ? "Trigger accepts calls. A disabled one refuses them."
                      : "Trigger will run automatically"
                  }
                  checked={formData.enabled}
                  onCheckedChange={(checked) =>
                    setFormData((prev) => ({ ...prev, enabled: checked }))
                  }
                  disabled={scheduleLocked}
                />
              )}

              <FormAdvancedSection
                hasError={Boolean(
                  validationErrors.maxRunsToKeep ||
                  validationErrors.includeMemories ||
                  validationErrors.extractMemories,
                )}
              >
                <FormTextField
                  className="w-1/2"
                  label="Max runs to keep"
                  name="maxRunsToKeep"
                  type="number"
                  min={TRIGGER_MAX_RUNS_TO_KEEP_MIN}
                  max={TRIGGER_MAX_RUNS_TO_KEEP_MAX}
                  value={String(formData.maxRunsToKeep)}
                  onChange={(value) => setNumberField("maxRunsToKeep", value)}
                  disabled={isSubmitting || readOnly}
                  error={validationErrors.maxRunsToKeep}
                  description="Minimum number of recent run records to keep; older ones are pruned"
                />
                <FormSwitchField
                  className="pt-2"
                  name="includeMemories"
                  label="Include memories"
                  description="Give this trigger's runs your User facts and the agent's recent session recaps, and let the agent search and open its past sessions."
                  checked={formData.includeMemories}
                  onCheckedChange={(checked) =>
                    setFormData((prev) => ({
                      ...prev,
                      includeMemories: checked,
                    }))
                  }
                  disabled={isSubmitting || readOnly}
                />
                <FormSwitchField
                  className="pt-2"
                  name="extractMemories"
                  label="Extract memories"
                  description="Write a recap of each run, which this agent can find later. Runs never create User facts."
                  checked={formData.extractMemories}
                  onCheckedChange={(checked) =>
                    setFormData((prev) => ({
                      ...prev,
                      extractMemories: checked,
                    }))
                  }
                  disabled={isSubmitting || readOnly}
                />
              </FormAdvancedSection>
            </>
          )}
        </FieldGroup>
      </FieldSet>

      {!readOnly && (
        <FormFooterButtons
          type="submit"
          submitText={triggerId ? "Update" : "Save"}
          pending={isSubmitting}
          submitDisabled={
            isSubmitting || !canSubmit || !typeFieldsValid || inboundBlocked
          }
          deleteVisible={!!triggerId}
          deleteDisabled={isSubmitting}
          onDelete={openDeleteDialog}
        />
      )}

      <DeleteConfirmDialog
        noun="trigger"
        consequence="This will also delete all run history for this trigger."
        {...dialogProps}
      />
    </form>
  );

  return (
    <DetailFormState
      {...loadState}
      isLoading={agentsLoading || filterListsLoading || loadState.isLoading}
      subject="trigger"
      skeleton={<TriggerFormSkeleton editing={!!triggerId} />}
      backHref={workspaceRoutes(orgId, workspaceId).root}
      backLabel="Back to Workspace"
    >
      {form}
    </DetailFormState>
  );
}

export { TriggerForm };
