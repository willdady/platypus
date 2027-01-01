"use client";

import { FieldGroup, FieldSet, FieldLegend } from "@/components/ui/field";
import { ExpandableTextarea } from "@/components/expandable-textarea";
import { FormTextField } from "@/components/form-text-field";
import { AgentModelSelect } from "@/components/agent-model-select";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormAdvancedSection } from "@/components/form-advanced-section";
import { DetailFormState } from "@/components/detail-form-state";
import { ReadErrorAlert } from "@/components/read-error-alert";
import {
  ReferenceSection,
  type ReferenceOption,
} from "@/components/agent-reference-picker";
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  AGENT_DESCRIPTION_MAX_LENGTH,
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

const RETRACTABLE_FIELDS = [
  "name",
  "description",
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
      toolSetIds: agent.toolSetIds ?? [],
      skillIds: agent.skillIds ?? [],
      subAgentIds: agent.subAgentIds ?? [],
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
      ? "This Provider can't search the web. Choose another or set up Web search on it."
      : "Let this Agent search the web using the Provider's Web search setting.";

  const toolSetOptions: ReferenceOption[] = (() => {
    const toolSetsByCategory = toolSets.reduce(
      (acc, toolSet) => {
        const category = toolSet.category || "Uncategorized";
        if (!acc[category]) acc[category] = [];
        acc[category].push(toolSet);
        return acc;
      },
      {} as Record<string, ToolSet[]>,
    );
    const sortedCategories = Object.keys(toolSetsByCategory).sort((a, b) => {
      if (a === "Uncategorized") return 1;
      if (b === "Uncategorized") return -1;
      return a.localeCompare(b);
    });
    return sortedCategories.flatMap((category) =>
      toolSetsByCategory[category].map((toolSet) => ({
        id: toolSet.id,
        name: toolSet.name,
        description: toolSet.description || undefined,
        category,
        warning:
          toolSet.id === SANDBOX_TOOLSET_ID && workspaceHasNoSandbox ? (
            <FieldWarning className="mt-1 text-sm">
              No Sandbox is configured for this workspace, so the Sandbox tools
              will not be available in turns here.
            </FieldWarning>
          ) : undefined,
      })),
    );
  })();

  const skillOptions: ReferenceOption[] = skills.map((skill) => ({
    id: skill.id,
    name: skill.name,
    description: skill.description || undefined,
  }));

  const subAgentOptions: ReferenceOption[] = agents
    .filter((candidate) => candidate.id !== agentId)
    .map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      description: candidate.description || "No description",
      leading: <AgentAvatar agent={candidate} className="size-6" decorative />,
    }));

  const addReferences =
    (field: "toolSetIds" | "skillIds" | "subAgentIds") => (ids: string[]) => {
      setFormData((prev) => {
        const next = [...prev[field]];
        for (const id of ids) {
          if (!next.includes(id)) next.push(id);
        }
        return { ...prev, [field]: next };
      });
    };

  const removeReference =
    (field: "toolSetIds" | "skillIds" | "subAgentIds") => (id: string) => {
      setFormData((prev) => ({
        ...prev,
        [field]: prev[field].filter((item) => item !== id),
      }));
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
            <Tooltip>
              <TooltipTrigger asChild>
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
              </TooltipTrigger>
              <TooltipContent>Choose avatar image</TooltipContent>
            </Tooltip>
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
                What this Agent does, what to give it, and what it returns.
                Added to the system prompt of every Agent that uses it as a
                Sub-Agent, so longer text costs more tokens.
              </>
            }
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
                How this Agent should behave. Platypus adds Workspace and user
                context, memories, Skills, Sub-Agents and the Provider&apos;s
                security guardrails around it.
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
        </FieldGroup>

        <ReferenceSection
          title="Tools"
          emptyText="No tools chosen."
          addLabel="tools"
          dialogTitle="Add tools"
          dialogDescription="Choose one or more tool sets to add to this Agent."
          searchLabel="Search tools"
          searchPlaceholder="Search tools..."
          dialogEmptyText="No tools are available to add."
          allChosenText="Every tool is already chosen."
          noMatchesText="No tools match your search."
          unavailableNoun="tool"
          place={readOwner}
          options={toolSetOptions}
          selectedIds={formData.toolSetIds}
          disabled={isSubmitting || readOnly}
          onAdd={addReferences("toolSetIds")}
          onRemove={removeReference("toolSetIds")}
          error={
            toolSetsError ? (
              <ToolSetsUnavailableNotice
                reason={toolSetsError}
                scope={orgScoped ? "organization" : "workspace"}
                hasExistingSelections={Boolean(agentId)}
              />
            ) : undefined
          }
        >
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
        </ReferenceSection>

        <ReferenceSection
          title="Skills"
          emptyText="No skills chosen."
          addLabel="skills"
          dialogTitle="Add skills"
          dialogDescription="Choose one or more Skills to attach to this Agent."
          searchLabel="Search skills"
          searchPlaceholder="Search skills..."
          dialogEmptyText="No Skills in this Workspace yet."
          allChosenText="Every Skill is already chosen."
          noMatchesText="No skills match your search."
          unavailableNoun="Skill"
          place={readOwner}
          options={skillOptions}
          selectedIds={formData.skillIds}
          disabled={isSubmitting || readOnly}
          onAdd={addReferences("skillIds")}
          onRemove={removeReference("skillIds")}
          error={
            skillsFailed ? (
              <ReadErrorAlert
                error={skillsError}
                subject="skills"
                note={referenceReadNote(
                  "skills",
                  "Skill choices",
                  "choose Skills",
                )}
                onRetry={() => void mutateSkills()}
              />
            ) : undefined
          }
        />

        <ReferenceSection
          title="Sub-Agents"
          description="Agents this Agent can delegate to. Sub-Agents can't delegate further."
          emptyText="No sub-agents chosen."
          addLabel="sub-agents"
          dialogTitle="Add sub-agents"
          dialogDescription="Choose one or more Agents this Agent can delegate tasks to."
          searchLabel="Search sub-agents"
          searchPlaceholder="Search sub-agents..."
          dialogEmptyText="No other Agents to add."
          allChosenText="Every other Agent is already chosen."
          noMatchesText="No sub-agents match your search."
          unavailableNoun="Sub-Agent"
          place={readOwner}
          options={subAgentOptions}
          selectedIds={formData.subAgentIds}
          disabled={isSubmitting || readOnly}
          onAdd={addReferences("subAgentIds")}
          onRemove={removeReference("subAgentIds")}
          error={
            agentsFailed ? (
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
            ) : undefined
          }
        />

        <FormAdvancedSection
          hasError={Boolean(
            validationErrors.fallbackProviderId ||
            validationErrors.fallbackModelId ||
            validationErrors.maxSteps ||
            validationErrors.reasoningThinking ||
            validationErrors.reasoningEffort ||
            validationErrors.thinkingBudget ||
            validationErrors.temperature ||
            validationErrors.topP ||
            validationErrors.topK ||
            validationErrors.seed ||
            validationErrors.presencePenalty ||
            validationErrors.frequencyPenalty,
          )}
        >
          <FieldGroup>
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
              description="Used by Trigger runs when the primary Provider is unavailable. Turns never switch models."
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
              description="Most model calls the Agent can make in one Turn or run, including its final answer."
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
            <SamplingControls
              value={formData}
              onChange={applyControlPatch}
              errors={validationErrors}
              disabled={isSubmitting || readOnly}
            />
          </FieldGroup>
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
