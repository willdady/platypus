"use client";

import {
  FieldGroup,
  FieldSet,
  FieldLegend,
  FieldDescription,
} from "@/components/ui/field";
import { ExpandableTextarea } from "@/components/expandable-textarea";
import { FormTextField } from "@/components/form-text-field";
import { AgentModelSelect } from "@/components/agent-model-select";
import { FormSwitchField } from "@/components/form-switch-field";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { FormAdvancedSection } from "@/components/form-advanced-section";
import { DetailFormState } from "@/components/detail-form-state";
import { ReadErrorAlert } from "@/components/read-error-alert";
import { SearchInput } from "@/components/search-input";
import { ListState } from "@/components/list-state";
import { defaultFilter } from "cmdk";
import { FormFooterButtons } from "@/components/form-footer-buttons";
import { AgentFormSkeleton } from "@/components/agent-form-skeleton";
import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { useEntityForm } from "@/hooks/use-entity-form";
import Link from "next/link";
import { ImageIcon, Camera, X } from "lucide-react";
import { ReadOnlyAlert } from "@/components/read-only-alert";
import {
  AGENT_DESCRIPTION_MAX_LENGTH,
  AGENT_INPUT_PLACEHOLDER_MAX_LENGTH,
  AGENT_MAX_STEPS_MIN,
  DEFAULT_AGENT_MAX_STEPS,
  type ToolSet,
  type Agent,
  type AgentResponse,
  type Provider,
  SANDBOX_TOOLSET_ID,
  type Sandbox,
  type Skill,
} from "@platypus/schemas";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import {
  writeAt,
  errorMessage,
  scopedUrl,
  type Serialized,
} from "@/lib/api-write";
import { toastGuidanceOrError } from "@/lib/apply-write-outcome";
import {
  defaultAgentModel,
  findModelOption,
  getSearchCapability,
  type AgentModelSelection,
} from "@/lib/model-config";
import { optionalFetcher } from "@/lib/utils";
import { resolveModel } from "@/lib/resolve-model";
import {
  hasReasoningControls,
  ReasoningControls,
  type ReasoningValue,
} from "@/components/reasoning-controls";
import { SamplingControls } from "@/components/sampling-controls";
import { ModelCapabilityNotice } from "@/components/model-capability-notice";
import { FieldWarning } from "@/components/field-warning";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { canManageOrgSharedResource } from "@/lib/authorization";
import { AgentAvatar } from "@/components/agent-avatar";
import { ToolSetsUnavailableNotice } from "@/components/tool-sets-unavailable-notice";
import type { ToolSetsFailureReason } from "@/lib/tool-sets-request";
import { orgRoutes, workspaceRoutes } from "@/lib/routes";
import { sortByName } from "@/lib/utils";
import { toggleInList } from "@/lib/toggle-in-list";

const RETRACTABLE_FIELDS = [
  "name",
  "description",
  "inputPlaceholder",
  "instructions",
  "providerId",
  "modelId",
  "fallbackProviderId",
  "fallbackModelId",
  "maxSteps",
  "temperature",
  "topP",
  "topK",
  "seed",
  "presencePenalty",
  "frequencyPenalty",
  "reasoningThinking",
  "reasoningEffort",
  "thinkingBudget",
] as const;

type AgentFormData = {
  name: string;
  description: string;
  inputPlaceholder: string;
  instructions: string;
  providerId: string;
  modelId: string;
  fallbackProviderId: string;
  fallbackModelId: string;
  maxSteps: number;
  temperature?: number;
  search: boolean;
  toolSetIds: string[];
  skillIds: string[];
  subAgentIds: string[];
  topP?: number;
  topK?: number;
  seed?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
} & ReasoningValue;

function AgentForm({
  classNames,
  orgId,
  workspaceId,
  agentId,
  toolSets,
  toolSetsError,
  agents: propAgents,
  orgScoped = false,
}: {
  classNames?: string;
  orgId: string;
  workspaceId?: string;
  agentId?: string;
  toolSets: ToolSet[];
  toolSetsError?: ToolSetsFailureReason;
  agents?: Serialized<Agent>[];
  orgScoped?: boolean;
}) {
  const backendUrl = useBackendUrl();
  const { actor } = useAuth();
  const { mutate } = useSWRConfig();

  const scope = orgScoped ? { orgId } : { orgId, workspaceId: workspaceId! };
  const doneHref = orgScoped
    ? orgRoutes(orgId).settings.agents
    : workspaceRoutes(orgId, workspaceId!).root;

  const {
    data: workspaceSandbox,
    error: workspaceSandboxError,
    isLoading: workspaceSandboxLoading,
  } = useScopedSWR<Sandbox | null>(
    "sandbox",
    orgScoped ? null : { orgId, workspaceId: workspaceId! },
    { fetcher: optionalFetcher },
  );
  // why: only a settled 404-style null means "no sandbox"; pending/failed reads stay silent
  const workspaceHasNoSandbox =
    !orgScoped &&
    !workspaceSandboxLoading &&
    !workspaceSandboxError &&
    workspaceSandbox === null;

  const {
    data: providersData,
    results: providers,
    error: providersError,
    isLoading: providersLoading,
    mutate: mutateProviders,
  } = useScopedList<Provider>("providers", scope);
  const providersFailed = Boolean(providersError && !providersData);

  const {
    data: skillsData,
    results: allSkills,
    error: skillsError,
    isLoading: skillsLoading,
    mutate: mutateSkills,
  } = useScopedList<Skill>("skills", scope);
  const skillsFailed = Boolean(skillsError && !skillsData);
  const skills = sortByName(allSkills);
  const [skillQuery, setSkillQuery] = useState("");
  const query = skillQuery.trim();
  const shownSkills = skills.filter(
    (skill) => !query || defaultFilter(skill.name, query) > 0,
  );

  const {
    data: agentsData,
    results: fetchedAgents,
    error: agentsError,
    isLoading: agentsLoading,
    mutate: mutateAgents,
  } = useScopedList<Agent>("agents", propAgents ? null : scope);
  const agentsFailed = Boolean(agentsError && !agentsData);
  const agents = propAgents || fetchedAgents;

  const router = useRouter();

  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [avatarDeleted, setAvatarDeleted] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const {
    record: agent,
    loadState,
    formData,
    setFormData,
    seedFormData,
    validationErrors,
    isSubmitting,
    canSubmit,
    handleChange,
    toFieldChange,
    setNumberField,
    clearErrors,
    submit,
  } = useEntityForm<AgentFormData, Agent, AgentResponse>({
    initialData: {
      name: "",
      description: "",
      inputPlaceholder: "",
      instructions: "",
      providerId: "",
      modelId: "",
      fallbackProviderId: "",
      fallbackModelId: "",
      maxSteps: DEFAULT_AGENT_MAX_STEPS,
      search: false,
      toolSetIds: [],
      skillIds: [],
      subAgentIds: [],
    },
    entity: "agents",
    scope,
    id: agentId,
    fromRecord: (agent) => ({
      name: agent.name,
      description: agent.description,
      inputPlaceholder: agent.inputPlaceholder || "",
      instructions: agent.instructions || "",
      providerId: agent.providerId,
      modelId: agent.modelId,
      fallbackProviderId: agent.fallbackProviderId || "",
      fallbackModelId: agent.fallbackModelId || "",
      maxSteps: agent.maxSteps || DEFAULT_AGENT_MAX_STEPS,
      temperature: agent.temperature ?? undefined,
      topP: agent.topP ?? undefined,
      topK: agent.topK ?? undefined,
      seed: agent.seed ?? undefined,
      presencePenalty: agent.presencePenalty ?? undefined,
      frequencyPenalty: agent.frequencyPenalty ?? undefined,
      reasoningThinking: agent.reasoningThinking ?? undefined,
      reasoningEffort: agent.reasoningEffort ?? undefined,
      thinkingBudget: agent.thinkingBudget ?? undefined,
      search: agent.search ?? false,
      toolSetIds: agent.toolSetIds,
      skillIds: agent.skillIds,
      subAgentIds: agent.subAgentIds,
    }),
    sideState: { avatarFile, avatarDeleted },
    onSeed: (agent) => {
      if (agent.avatarUrl) {
        setAvatarPreviewUrl(agent.avatarUrl);
        setAvatarDeleted(false);
      }
    },
    retractableFields: RETRACTABLE_FIELDS,
    buildPayload: (data) => {
      const submittedProvider = providers.find((p) => p.id === data.providerId);
      const submittedModelId =
        (submittedProvider && data.modelId
          ? findModelOption(submittedProvider, data.modelId)?.value
          : undefined) ?? data.modelId;

      const submittedFallbackProvider = providers.find(
        (p) => p.id === data.fallbackProviderId,
      );
      const submittedFallbackModelId = data.fallbackModelId
        ? ((submittedFallbackProvider
            ? findModelOption(submittedFallbackProvider, data.fallbackModelId)
                ?.value
            : undefined) ?? data.fallbackModelId)
        : "";

      return {
        providerId: data.providerId,
        name: data.name,
        description: data.description,
        inputPlaceholder: data.inputPlaceholder || undefined,
        instructions: data.instructions,
        modelId: submittedModelId,
        fallbackProviderId: data.fallbackProviderId || null,
        fallbackModelId: submittedFallbackModelId || null,
        maxSteps: data.maxSteps,
        // why: null, not undefined — the key must survive JSON.stringify so the clear persists
        temperature: data.temperature ?? null,
        topP: data.topP ?? null,
        topK: data.topK ?? null,
        seed: data.seed ?? null,
        presencePenalty: data.presencePenalty ?? null,
        frequencyPenalty: data.frequencyPenalty ?? null,
        reasoningThinking: data.reasoningThinking ?? null,
        reasoningEffort: data.reasoningEffort ?? null,
        thinkingBudget: data.thinkingBudget ?? null,
        search: data.search,
        toolSetIds: data.toolSetIds,
        skillIds: data.skillIds,
        subAgentIds: data.subAgentIds,
      };
    },
    successMessage: () => (agentId ? "Agent updated" : "Agent created"),
    onError: toastGuidanceOrError,
    failureMessage: "Failed to save agent",
    onSuccess: async (data) => {
      const savedAgentId = data.id || agentId;

      if (avatarDeleted && agentId) {
        const avatarOutcome = await writeAt(
          scopedUrl(backendUrl, `agents/${savedAgentId}/avatar`, scope),
          { method: "DELETE" },
        );
        if (avatarOutcome.outcome !== "success") {
          toast.error(avatarOutcome.message);
        }
      } else if (avatarFile) {
        const avatarFormData = new FormData();
        avatarFormData.append("file", avatarFile);
        const avatarOutcome = await writeAt(
          scopedUrl(backendUrl, `agents/${savedAgentId}/avatar`, scope),
          { method: "POST", data: avatarFormData },
        );
        if (avatarOutcome.outcome !== "success") {
          toast.error(
            errorMessage(avatarOutcome.body) ?? "Failed to upload the avatar",
          );
        }
      }

      // why: the save's revalidation ran before the avatar write landed, so refetch after it
      if (avatarDeleted || avatarFile) {
        const agentsUrl = scopedUrl(backendUrl, "agents", scope);
        void mutate(agentsUrl);
        void mutate(`${agentsUrl}/${savedAgentId}`);
      }

      router.push(doneHref);
    },
  });

  useResetOnChange(
    `${providers.length}:${formData.modelId ?? ""}:${formData.providerId ?? ""}:${agentId ?? ""}`,
    () => {
      const defaultModel = defaultAgentModel(providers);
      if (
        defaultModel &&
        !formData.modelId &&
        !formData.providerId &&
        !agentId
      ) {
        seedFormData((prevData) => ({
          ...prevData,
          providerId: defaultModel.providerId,
          modelId: defaultModel.modelId,
        }));
      }
    },
  );

  const isOrgScoped = agent?.scope === "organization";
  const readOnly = isOrgScoped && !orgScoped;
  const readOwner = orgScoped ? "Organization" : "Workspace";
  const referenceReadNote = (
    subject: string,
    choices: string,
    createChoice: string,
  ) =>
    `The ${subject} for this ${readOwner} are unavailable. ${
      agentId
        ? `You can still edit and save this Agent; its existing ${choices} are left unchanged.`
        : `You can still create this Agent, then ${createChoice} once they load.`
    }`;
  const canEditShared = canManageOrgSharedResource(actor);

  const setAvatarFromFile = useCallback(
    (file: File) => {
      if (avatarPreviewUrl) {
        URL.revokeObjectURL(avatarPreviewUrl);
      }
      setAvatarFile(file);
      setAvatarPreviewUrl(URL.createObjectURL(file));
      setAvatarDeleted(false);
    },
    [avatarPreviewUrl],
  );

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setAvatarFromFile(file);
    }
  };

  const handleAvatarDelete = () => {
    if (avatarPreviewUrl) {
      URL.revokeObjectURL(avatarPreviewUrl);
    }
    setAvatarFile(null);
    setAvatarPreviewUrl(null);
    setAvatarDeleted(true);
  };

  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            setAvatarFromFile(file);
          }
          break;
        }
      }
    };
    document.addEventListener("paste", handlePaste);
    return () => document.removeEventListener("paste", handlePaste);
  }, [setAvatarFromFile]);

  const handleModelChange = (selection: AgentModelSelection | null) => {
    clearErrors("providerId", "modelId");
    const nextProvider = selection
      ? providers.find((p) => p.id === selection.providerId)
      : undefined;
    const nextCanSearch = nextProvider
      ? getSearchCapability(nextProvider)
      : false;
    setFormData((prevData) => ({
      ...prevData,
      providerId: selection?.providerId ?? "",
      modelId: selection?.modelId ?? "",
      ...(selection &&
      selection.providerId !== prevData.providerId &&
      !nextCanSearch
        ? { search: false }
        : {}),
    }));
  };

  const handleFallbackModelChange = (selection: AgentModelSelection | null) => {
    clearErrors("fallbackProviderId", "fallbackModelId");
    setFormData((prevData) => ({
      ...prevData,
      fallbackProviderId: selection?.providerId ?? "",
      fallbackModelId: selection?.modelId ?? "",
    }));
  };

  const applyControlPatch = (patch: Partial<AgentFormData>) => {
    setFormData((prev) => ({ ...prev, ...patch }));
    clearErrors(...Object.keys(patch));
  };

  const selectedModel = resolveModel({
    providers,
    selection: { providerId: formData.providerId, modelId: formData.modelId },
  });
  const reasoningMap = selectedModel?.reasoning;
  const selectedProvider = providers.find((p) => p.id === formData.providerId);
  const canSearch = selectedProvider
    ? getSearchCapability(selectedProvider)
    : false;
  const searchDescription = !selectedProvider
    ? "Choose a Provider that can search the web."
    : !canSearch
      ? "The chosen Provider can't search the web. Choose another Provider or set up Web search on it."
      : "Let this Agent search the web using the Provider's Web search setting.";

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
              This is a shared Organization Agent and is read-only here. Edit it
              in{" "}
              <Link
                href={orgRoutes(orgId).settings.agentDetail(agentId!)}
                className="underline"
              >
                Organization settings
              </Link>
              .
            </>
          ) : (
            "This is a shared Organization Agent and is read-only here. Clone it to make an Agent of your own."
          )}
        </ReadOnlyAlert>
      )}
      <FieldSet className="mb-6">
        <div className="flex flex-col items-center">
          <div className="relative">
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              className="relative group flex focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              aria-label="Choose avatar image"
              disabled={isSubmitting || readOnly}
            >
              <div className="size-20 rounded-full bg-muted flex items-center justify-center overflow-hidden border-2 border-dashed border-muted-foreground/20 hover:border-muted-foreground/40 transition-colors">
                {avatarPreviewUrl ? (
                  // why: object URL — the Next image optimizer cannot process it
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={avatarPreviewUrl}
                    alt="Avatar"
                    className="size-full object-cover"
                    width={80}
                    height={80}
                    decoding="async"
                  />
                ) : (
                  <ImageIcon className="size-8 text-muted-foreground" />
                )}
              </div>
              {avatarPreviewUrl && (
                <div className="absolute inset-0 bg-black/50 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity gap-2">
                  <Camera className="size-6 text-white" />
                </div>
              )}
            </button>
          </div>
          <div className="h-7 flex items-center justify-center">
            {avatarPreviewUrl && (
              <button
                type="button"
                onClick={handleAvatarDelete}
                className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-destructive whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                disabled={isSubmitting || readOnly}
              >
                <X className="size-4" />
                Remove
              </button>
            )}
          </div>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            aria-label="Avatar"
            onChange={handleAvatarChange}
            className="hidden"
            disabled={isSubmitting || readOnly}
          />
        </div>

        <FieldGroup>
          <FormTextField
            label="Name"
            name="name"
            placeholder="Name"
            value={formData.name}
            onChange={toFieldChange("name")}
            disabled={isSubmitting || readOnly}
            error={validationErrors.name}
            initialFocus
          />
          <ExpandableTextarea
            id="description"
            label="Description"
            expandable={false}
            placeholder="Description of the agent..."
            value={formData.description}
            onChange={handleChange}
            disabled={isSubmitting || readOnly}
            maxLength={AGENT_DESCRIPTION_MAX_LENGTH}
            error={validationErrors.description}
            description={
              <>
                What this Agent does, what to give it, and what it returns. It
                goes into the system prompt of every Agent that uses this one as
                a Sub-Agent, so a longer description costs tokens.
              </>
            }
          />
          <FormTextField
            label="Input placeholder"
            name="inputPlaceholder"
            placeholder="What would you like to know?"
            value={formData.inputPlaceholder}
            onChange={toFieldChange("inputPlaceholder")}
            disabled={isSubmitting || readOnly}
            maxLength={AGENT_INPUT_PLACEHOLDER_MAX_LENGTH}
            error={validationErrors.inputPlaceholder}
            description="Custom placeholder text shown in the session input when this agent is selected"
          />
          <ExpandableTextarea
            id="instructions"
            label="Instructions"
            placeholder="You are a helpful agent..."
            value={formData.instructions}
            onChange={handleChange}
            disabled={isSubmitting || readOnly}
            className="!font-mono"
            error={validationErrors.instructions}
            description={
              <>
                How this Agent should behave. Platypus builds the full system
                prompt around it, adding workspace and user context, memories,
                Skills, Sub-Agents, and your Provider&apos;s security
                guardrails.
              </>
            }
          />
          {providersFailed && (
            <ReadErrorAlert
              error={providersError}
              subject="providers"
              note={referenceReadNote(
                "providers",
                "Provider choices",
                "choose a Provider",
              )}
              onRetry={() => void mutateProviders()}
            />
          )}
          <div className="flex flex-col gap-3">
            <AgentModelSelect
              allowNone={false}
              label="Model"
              modelFieldId="modelId"
              providerFieldId="providerId"
              selection={{
                providerId: formData.providerId,
                modelId: formData.modelId,
              }}
              providers={providers}
              errors={validationErrors}
              disabled={isSubmitting || readOnly}
              onChange={handleModelChange}
            />
            {selectedModel && (
              <ModelCapabilityNotice
                passthroughFileTypes={selectedModel.passthroughFileTypes}
              />
            )}
          </div>
          <AgentModelSelect
            allowNone
            label="Fallback model"
            modelFieldId="fallbackModelId"
            providerFieldId="fallbackProviderId"
            selection={{
              providerId: formData.fallbackProviderId,
              modelId: formData.fallbackModelId,
            }}
            providers={providers}
            errors={validationErrors}
            disabled={isSubmitting || readOnly}
            onChange={handleFallbackModelChange}
            description="Used by Trigger runs when this Agent's primary Provider is unavailable. Turns never switch models."
          />
          <FormTextField
            className="w-1/2"
            label="Max steps"
            name="maxSteps"
            type="number"
            min={AGENT_MAX_STEPS_MIN}
            value={String(formData.maxSteps)}
            onChange={(value) => setNumberField("maxSteps", value)}
            disabled={isSubmitting || readOnly}
            error={validationErrors.maxSteps}
            description="Controls when a tool-calling loop should stop based on the number of steps executed"
          />
          {hasReasoningControls(reasoningMap) && (
            <FieldSet>
              <FieldLegend variant="label">Reasoning</FieldLegend>
              <ReasoningControls
                map={reasoningMap}
                value={formData}
                onChange={applyControlPatch}
                disabled={isSubmitting || readOnly}
                budgetError={validationErrors.thinkingBudget}
              />
            </FieldSet>
          )}
        </FieldGroup>

        <Card>
          <CardHeader>
            <CardTitle>Tools</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldSet className="mb-4">
              <FieldGroup className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormSwitchField
                  name="search"
                  label="Web search"
                  description={searchDescription}
                  checked={formData.search}
                  onCheckedChange={(checked) =>
                    setFormData((prevData) => ({
                      ...prevData,
                      search: checked,
                    }))
                  }
                  disabled={
                    isSubmitting || readOnly || (!canSearch && !formData.search)
                  }
                />
              </FieldGroup>
            </FieldSet>
            {toolSetsError && (
              <ToolSetsUnavailableNotice
                reason={toolSetsError}
                scope={orgScoped ? "organization" : "workspace"}
                hasExistingSelections={Boolean(agentId)}
              />
            )}
            {!toolSetsError &&
              toolSets.length > 0 &&
              (() => {
                const toolSetsByCategory = toolSets.reduce(
                  (acc, toolSet) => {
                    const category = toolSet.category || "Uncategorized";
                    if (!acc[category]) {
                      acc[category] = [];
                    }
                    acc[category].push(toolSet);
                    return acc;
                  },
                  {} as Record<string, ToolSet[]>,
                );

                const sortedCategories = Object.keys(toolSetsByCategory).sort(
                  (a, b) => {
                    if (a === "Uncategorized") return 1;
                    if (b === "Uncategorized") return -1;
                    return a.localeCompare(b);
                  },
                );

                return sortedCategories.map((category) => (
                  <FieldSet key={category} className="mb-4">
                    <FieldLegend variant="label">{category}</FieldLegend>
                    <FieldGroup className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {toolSetsByCategory[category].map((toolSet) => (
                        <FormSwitchField
                          key={toolSet.id}
                          name={toolSet.id}
                          label={toolSet.name}
                          description={
                            toolSet.id === SANDBOX_TOOLSET_ID &&
                            workspaceHasNoSandbox ? (
                              <>
                                {toolSet.description}
                                <FieldWarning className="mt-1">
                                  No Sandbox is configured for this workspace,
                                  so the Sandbox tools will not be available in
                                  turns here.
                                </FieldWarning>
                              </>
                            ) : (
                              toolSet.description
                            )
                          }
                          checked={formData.toolSetIds.includes(toolSet.id)}
                          onCheckedChange={(checked) =>
                            setFormData((prevData) => ({
                              ...prevData,
                              toolSetIds: toggleInList(
                                prevData.toolSetIds,
                                toolSet.id,
                                checked,
                              ),
                            }))
                          }
                          disabled={isSubmitting || readOnly}
                        />
                      ))}
                    </FieldGroup>
                  </FieldSet>
                ));
              })()}
          </CardContent>
        </Card>

        {skillsFailed ? (
          <ReadErrorAlert
            error={skillsError}
            subject="skills"
            note={referenceReadNote("skills", "Skill choices", "choose Skills")}
            onRetry={() => void mutateSkills()}
          />
        ) : (
          skills.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Skills</CardTitle>
              </CardHeader>
              <CardContent>
                <SearchInput
                  placeholder="Search skills..."
                  aria-label="Search skills"
                  value={skillQuery}
                  onValueChange={setSkillQuery}
                  className="mb-4 w-full sm:w-64"
                  disabled={isSubmitting}
                />
                {shownSkills.length === 0 ? (
                  <ListState variant="empty">
                    No skills match your search.
                  </ListState>
                ) : (
                  <FieldGroup className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {shownSkills.map((skill) => (
                      <FormSwitchField
                        key={skill.id}
                        name={`skill-${skill.id}`}
                        label={skill.name}
                        description={skill.description}
                        descriptionClassName="line-clamp-6"
                        checked={formData.skillIds.includes(skill.id)}
                        onCheckedChange={(checked) =>
                          setFormData((prevData) => ({
                            ...prevData,
                            skillIds: toggleInList(
                              prevData.skillIds,
                              skill.id,
                              checked,
                            ),
                          }))
                        }
                        disabled={isSubmitting || readOnly}
                      />
                    ))}
                  </FieldGroup>
                )}
              </CardContent>
            </Card>
          )
        )}

        {agentsFailed ? (
          <ReadErrorAlert
            error={agentsError}
            subject="agents"
            note={referenceReadNote(
              "sub-agents",
              "Sub-Agent choices",
              "choose Sub-Agents",
            )}
            onRetry={() => void mutateAgents()}
          />
        ) : (
          agents.filter((a) => a.id !== agentId).length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Sub-Agents</CardTitle>
              </CardHeader>
              <CardContent>
                <FieldDescription className="mb-4">
                  Select agents that this agent can delegate tasks to. When
                  running as a Sub-Agent, these agents will not be able to
                  delegate further.
                </FieldDescription>
                <FieldGroup className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {agents
                    .filter((a) => a.id !== agentId)
                    .map((agent) => (
                      <FormSwitchField
                        key={agent.id}
                        name={`subagent-${agent.id}`}
                        label={agent.name}
                        description={agent.description || "No description"}
                        descriptionClassName="line-clamp-6"
                        leading={
                          <AgentAvatar
                            agent={agent}
                            className="size-6"
                            decorative
                          />
                        }
                        checked={formData.subAgentIds.includes(agent.id)}
                        onCheckedChange={(checked) =>
                          setFormData((prevData) => ({
                            ...prevData,
                            subAgentIds: toggleInList(
                              prevData.subAgentIds,
                              agent.id,
                              checked,
                            ),
                          }))
                        }
                        disabled={isSubmitting || readOnly}
                      />
                    ))}
                </FieldGroup>
              </CardContent>
            </Card>
          )
        )}

        <FormAdvancedSection
          hasError={Boolean(
            validationErrors.temperature ||
            validationErrors.topP ||
            validationErrors.topK ||
            validationErrors.seed ||
            validationErrors.presencePenalty ||
            validationErrors.frequencyPenalty,
          )}
        >
          <SamplingControls
            value={formData}
            onChange={applyControlPatch}
            errors={validationErrors}
            disabled={isSubmitting || readOnly}
          />
        </FormAdvancedSection>
      </FieldSet>

      <FormFooterButtons
        type="submit"
        submitText={agentId ? "Update" : "Save"}
        pending={isSubmitting}
        submitDisabled={isSubmitting || readOnly || !canSubmit}
      />
    </form>
  );

  return (
    <DetailFormState
      {...loadState}
      isLoading={
        providersLoading ||
        skillsLoading ||
        (!propAgents && agentsLoading) ||
        loadState.isLoading
      }
      subject="agent"
      loadingLabel={agentId ? "Loading agent" : "Loading form"}
      skeleton={
        <AgentFormSkeleton className={classNames} editing={!!agentId} />
      }
      backHref={doneHref}
      backLabel={orgScoped ? "Back to Agents" : "Back to Workspace"}
    >
      {form}
    </DetailFormState>
  );
}

export { AgentForm };
