"use client";

import { FieldGroup, FieldSet } from "@/components/ui/field";
import { FormTextField } from "@/components/form-text-field";
import { ExpandableTextarea } from "@/components/expandable-textarea";
import { FormSwitchField } from "@/components/form-switch-field";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { DetailFormState } from "@/components/detail-form-state";
import { FormFooterButtons } from "@/components/form-footer-buttons";
import {
  FieldSkeleton,
  FooterSkeleton,
  FormSkeletonGroup,
  FormSkeletonSet,
  ReferenceCardSkeleton,
  SkillBundleSkeleton,
  SwitchRowSkeleton,
  TextareaSkeleton,
} from "@/components/form-skeleton";
import { useState } from "react";
import Link from "next/link";
import { useEntityDelete, useEntityForm } from "@/hooks/use-entity-form";
import { useRouter } from "next/navigation";
import {
  SKILL_ARGUMENT_HINT_MAX_LENGTH,
  SKILL_BODY_MAX_LENGTH,
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_NAME_MAX_LENGTH,
  type Skill,
  type SkillResponse,
  type AgentResponse,
} from "@platypus/schemas";
import { useScopedList } from "@/hooks/use-scoped-list";
import { AgentAvatar } from "@/components/agent-avatar";
import { toastGuidanceOrError } from "@/lib/apply-write-outcome";
import { orgRoutes, workspaceRoutes } from "@/lib/routes";
import { SkillBundleCard } from "@/components/skill-bundle";
import type { Serialized } from "@/lib/api-write";
import { ReadOnlyAlert } from "@/components/read-only-alert";
import { ReadErrorAlert } from "@/components/read-error-alert";
import {
  ReferenceSection,
  type ReferenceOption,
} from "@/components/reference-picker";
import { useAuth } from "@/components/auth-provider";
import { canManageOrgSharedResource } from "@/lib/authorization";
import { sortByName } from "@/lib/utils";

const RETRACTABLE_FIELDS = [
  "name",
  "description",
  "body",
  "argumentHint",
] as const;

const INITIAL_DATA = {
  name: "",
  description: "",
  body: "",
  argumentHint: "",
  disableModelInvocation: false,
};

function toForm(skill: Serialized<Skill>) {
  return {
    name: skill.name,
    description: skill.description,
    body: skill.body,
    argumentHint: skill.argumentHint ?? "",
    disableModelInvocation: skill.disableModelInvocation,
  };
}

function SkillFormSkeleton({
  className,
  editing,
  agents,
}: {
  className?: string;
  editing: boolean;
  agents: boolean;
}) {
  return (
    <div className={className}>
      <FormSkeletonSet>
        <FormSkeletonGroup className="gap-4">
          <FieldSkeleton counter />
          <TextareaSkeleton counter />
          <TextareaSkeleton heightClassName="h-[200px]" counter />
          <FieldSkeleton description={[2, 1]} counter />
          <SwitchRowSkeleton description={[2, 1]} />
        </FormSkeletonGroup>
        {agents && <ReferenceCardSkeleton description />}
        {editing && <SkillBundleSkeleton />}
      </FormSkeletonSet>
      <FooterSkeleton buttons={editing ? 2 : 1} />
    </div>
  );
}

function SkillForm({
  classNames,
  orgId,
  workspaceId,
  skillId,
}: {
  classNames?: string;
  orgId: string;
  workspaceId?: string;
  skillId?: string;
}) {
  const returnPath = workspaceId
    ? workspaceRoutes(orgId, workspaceId).root
    : orgRoutes(orgId).settings.skills;
  const scope = workspaceId ? { orgId, workspaceId } : { orgId };

  const {
    data: agentsData,
    results: agents,
    error: agentsError,
    isLoading: agentsLoading,
    mutate: mutateAgents,
  } = useScopedList<AgentResponse>("agents", workspaceId ? scope : null);
  const agentsFailed = Boolean(agentsError && !agentsData);

  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const { actor } = useAuth();

  const router = useRouter();

  const {
    record,
    mutateRecord,
    loadState,
    formData,
    setFormData,
    seedFormData,
    validationErrors,
    isSubmitting,
    canSubmit,
    handleChange,
    toFieldChange,
    submit,
  } = useEntityForm<typeof INITIAL_DATA, unknown, SkillResponse>({
    initialData: INITIAL_DATA,
    entity: "skills",
    scope,
    id: skillId,
    fromRecord: toForm,
    sideState: selectedAgentIds,
    onSeed: (skill) => {
      if (skill.agentIds) setSelectedAgentIds(skill.agentIds);
    },
    retractableFields: RETRACTABLE_FIELDS,
    transformField: (id, value) =>
      id === "name" ? value.toLowerCase() : value,
    buildPayload: (data) => ({
      name: data.name,
      description: data.description,
      body: data.body,
      argumentHint: data.argumentHint || null,
      disableModelInvocation: data.disableModelInvocation,
      ...(workspaceId ? { agentIds: selectedAgentIds } : {}),
    }),
    successMessage: () => (skillId ? "Skill updated" : "Skill created"),
    onSuccess: () => router.push(returnPath),
    onError: toastGuidanceOrError,
  });

  const { dialogProps, openDeleteDialog } = useEntityDelete({
    entity: "skills",
    scope,
    id: skillId,
    successMessage: "Skill deleted",
    onSuccess: () => router.push(returnPath),
    guidanceOnForbidden: true,
  });

  const assignableAgents = sortByName(
    agents.filter((agent) => agent.scope !== "organization"),
  );
  const agentOptions: ReferenceOption[] = assignableAgents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    description: agent.description || "No description",
    leading: <AgentAvatar agent={agent} className="size-6" decorative />,
  }));
  const offeredAgentIds = new Set(assignableAgents.map((agent) => agent.id));
  const shownAgentIds = selectedAgentIds.filter((id) =>
    offeredAgentIds.has(id),
  );

  const readOnly = !!workspaceId && record?.scope === "organization";
  const canEditShared = canManageOrgSharedResource(actor);

  const savedAgentIds = record?.agentIds ?? [];
  const agentsDirty =
    savedAgentIds.length !== selectedAgentIds.length ||
    savedAgentIds.some((id) => !selectedAgentIds.includes(id));

  const agentsReadNote = `The agents for this Workspace are unavailable. ${
    skillId
      ? "You can still edit and save this Skill; its existing Agent choices are left unchanged."
      : "You can still create this Skill, then choose Agents once they load."
  }`;

  const addAgents = (ids: string[]) => {
    setSelectedAgentIds((prev) => {
      const next = [...prev];
      for (const id of ids) {
        if (!next.includes(id)) next.push(id);
      }
      return next;
    });
  };

  const removeAgent = (id: string) => {
    setSelectedAgentIds((prev) => prev.filter((item) => item !== id));
  };

  const form = (
    <form
      noValidate
      className={classNames}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {readOnly && (
        <ReadOnlyAlert>
          {canEditShared ? (
            <>
              This is a shared Organization Skill and is read-only here. Edit it
              in{" "}
              <Link
                href={orgRoutes(orgId).settings.skillDetail(skillId!)}
                className="underline"
              >
                Organization settings
              </Link>
              .
            </>
          ) : (
            "This is a shared Organization Skill and is read-only here. Only an Organization admin can edit it."
          )}
        </ReadOnlyAlert>
      )}
      <FieldSet className="mb-6">
        <FieldGroup className="gap-4">
          <FormTextField
            label="Name"
            name="name"
            placeholder="skill-name"
            value={formData.name}
            onChange={toFieldChange("name")}
            disabled={isSubmitting || readOnly}
            error={validationErrors.name}
            maxLength={SKILL_NAME_MAX_LENGTH}
            initialFocus
            trailing={
              <p className="text-xs text-muted-foreground">
                {formData.name.length}/{SKILL_NAME_MAX_LENGTH}
              </p>
            }
          />
          <ExpandableTextarea
            id="description"
            label="Description"
            placeholder="A brief description of what this skill does..."
            value={formData.description}
            onChange={handleChange}
            disabled={isSubmitting || readOnly}
            maxLength={SKILL_DESCRIPTION_MAX_LENGTH}
            error={validationErrors.description}
          />
          <ExpandableTextarea
            id="body"
            label="Body"
            placeholder="Instructions for this skill..."
            value={formData.body}
            onChange={handleChange}
            disabled={isSubmitting || readOnly}
            className="min-h-[200px] !font-mono"
            maxLength={SKILL_BODY_MAX_LENGTH}
            error={validationErrors.body}
          />
          <FormTextField
            label="Argument hint"
            name="argumentHint"
            value={formData.argumentHint}
            onChange={toFieldChange("argumentHint")}
            disabled={isSubmitting || readOnly}
            error={validationErrors.argumentHint}
            description="Text shown after the command when someone invokes this Skill."
            placeholder="What should follow the command?"
            maxLength={SKILL_ARGUMENT_HINT_MAX_LENGTH}
            trailing={
              <p className="text-xs text-muted-foreground">
                {formData.argumentHint.length}/{SKILL_ARGUMENT_HINT_MAX_LENGTH}
              </p>
            }
          />
          <FormSwitchField
            name="disableModelInvocation"
            label="User-invocable only"
            description="Agents aren't told about this Skill. People can still invoke it directly."
            checked={formData.disableModelInvocation}
            onCheckedChange={(checked) =>
              setFormData((previous) => ({
                ...previous,
                disableModelInvocation: checked,
              }))
            }
            disabled={isSubmitting || readOnly}
          />
        </FieldGroup>
      </FieldSet>

      {workspaceId && (
        <div className="mb-6">
          <ReferenceSection
            title="Agents"
            description="Agents this Skill is enabled for."
            emptyText="No agents chosen."
            addLabel="agents"
            dialogTitle="Add agents"
            dialogDescription="Choose one or more Agents to enable this Skill for."
            searchLabel="Search agents"
            searchPlaceholder="Search agents..."
            dialogEmptyText="No Workspace Agents to add."
            allChosenText="Every Workspace Agent is already chosen."
            noMatchesText="No agents match your search."
            unavailableNoun="Agent"
            place="Workspace"
            options={agentOptions}
            selectedIds={shownAgentIds}
            disabled={isSubmitting || readOnly}
            onAdd={addAgents}
            onRemove={removeAgent}
            error={
              agentsFailed ? (
                <ReadErrorAlert
                  error={agentsError}
                  subject="agents"
                  note={agentsReadNote}
                  onRetry={() => void mutateAgents()}
                />
              ) : undefined
            }
          />
        </div>
      )}

      {record && (
        <SkillBundleCard
          scope={scope}
          skill={record}
          readOnly={readOnly}
          onReplaced={(replaced) => {
            // why: a bundle replace rewrites the fields, so the form re-seeds
            seedFormData(toForm(replaced));
            void mutateRecord();
          }}
        />
      )}

      {!readOnly && (
        <FormFooterButtons
          type="submit"
          submitText={skillId ? "Update" : "Save"}
          pending={isSubmitting}
          submitDisabled={isSubmitting || !canSubmit}
          deleteVisible={!!skillId}
          deleteDisabled={isSubmitting || agentsDirty}
          onDelete={openDeleteDialog}
        />
      )}
      {!readOnly && skillId && agentsDirty && (
        <p className="mt-2 text-sm text-muted-foreground">
          This skill has unsaved agent changes. Update first.
        </p>
      )}

      <DeleteConfirmDialog noun="skill" {...dialogProps} />
    </form>
  );

  return (
    <DetailFormState
      {...loadState}
      // why: hold the Agents card back with the record, so it never pops in after
      isLoading={agentsLoading || loadState.isLoading}
      subject="skill"
      skeleton={
        <SkillFormSkeleton
          className={classNames}
          editing={!!skillId}
          agents={!!workspaceId}
        />
      }
      backHref={returnPath}
      backLabel={workspaceId ? "Back to Workspace" : "Back to Skills"}
    >
      {form}
    </DetailFormState>
  );
}

export { SkillForm };
