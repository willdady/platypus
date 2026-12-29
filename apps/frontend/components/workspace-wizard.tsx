"use client";

import { useState } from "react";
import { z } from "zod";
import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import { toast } from "sonner";
import { Box, Unplug } from "lucide-react";
import {
  CONTEXT_MAX_LENGTH,
  workspaceCreateSchema,
  workspaceCreateSchemaFor,
  type Provider,
  type Workspace,
} from "@platypus/schemas";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useMutation } from "@/hooks/use-mutation";
import { writeEntity, type WriteOutcome } from "@/lib/api-write";
import {
  parseValidationErrors,
  retractFieldError,
  type FormErrors,
} from "@/lib/form-errors";
import { workspaceRoutes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { toggleInList } from "@/lib/toggle-in-list";
import { ProviderForm } from "@/components/provider-form";
import { SandboxSettings } from "@/components/sandbox-settings";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { FormTextField } from "@/components/form-text-field";
import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { providerHasModelFor } from "@/lib/provider-model-label";
import { ExpandableTextarea } from "@/components/expandable-textarea";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemTitle,
} from "@/components/ui/item";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyCard } from "@/components/empty-card";
import { ReadErrorAlert } from "@/components/read-error-alert";
import { ListError } from "@/components/list-state";
import {
  InlineSkeleton,
  ItemRowsSkeleton,
  LoadingRegion,
} from "@/components/list-skeletons";
import { FieldGroup, FieldSet } from "@/components/ui/field";
import { SelectItem } from "@/components/ui/select";

const STEPS = ["Workspace", "Provider", "Memory", "Sandbox"] as const;

// why: each step uses the schema the backend validates the create with
const workspaceStepSchema = z.object({
  name: workspaceCreateSchema.shape.name,
  context: workspaceCreateSchema.shape.context,
});
// why: the backend decides whether the Operator allows ambient Bedrock credentials
const providerStepSchema = workspaceCreateSchemaFor({
  allowBedrockAmbientCredentials: true,
}).shape.provider.unwrap();
const sandboxStepSchema = workspaceCreateSchema.shape.sandbox.unwrap();

type Member = { userId: string; user: { name: string; email: string } };

function invalid(issues: readonly unknown[]): WriteOutcome<undefined> {
  return {
    outcome: "invalid",
    message: "Please fix the errors below",
    fieldErrors: parseValidationErrors({ error: issues }),
  };
}

const accepted: WriteOutcome<undefined> = {
  outcome: "success",
  data: undefined,
  revalidateKeys: [],
};

export function WorkspaceWizard({ orgId }: { orgId: string }) {
  const { user } = useAuth();
  const backendUrl = useBackendUrl();
  const { mutate } = useSWRConfig();
  const router = useRouter();

  const [step, setStep] = useState(0);

  const [name, setName] = useState("");
  const [context, setContext] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [workspaceErrors, setWorkspaceErrors] = useState<FormErrors>({});

  // why: unset until picked, so it defaults to Shared once the read lands
  const [pickedSource, setProviderSource] = useState<"new" | "shared">();
  const [provider, setProvider] =
    useState<z.output<typeof providerStepSchema>>();
  const [providerServerErrors, setProviderServerErrors] = useState<FormErrors>(
    {},
  );
  const [sharedProviderIds, setSharedProviderIds] = useState<string[]>([]);

  const [memoryOn, setMemoryOn] = useState(false);
  const [pickedMemorySharedProviderId, setPickedMemorySharedProviderId] =
    useState<string | null>(null);
  const [
    showNewProviderMemoryModelPicker,
    setShowNewProviderMemoryModelPicker,
  ] = useState(false);

  const [withSandbox, setWithSandbox] = useState(false);

  // why: re-selecting the default owner changes nothing the backend sends
  const ownerChanged = ownerId !== "" && ownerId !== user?.id;

  // why: the wizard owns its state, so typing then reverting clears the guard
  const isDirty =
    step > 0 ||
    name !== "" ||
    context !== "" ||
    ownerChanged ||
    sharedProviderIds.length > 0 ||
    provider !== undefined ||
    memoryOn ||
    withSandbox;
  useUnsavedChangesGuard(isDirty);

  const {
    data: membersData,
    results: members,
    error: membersError,
    mutate: mutateMembers,
  } = useScopedList<Member>("members", { orgId });
  const membersFailed = Boolean(membersError && !membersData);
  const {
    data: sharedProvidersData,
    results: sharedProviders,
    error: sharedProvidersError,
    isLoading: isLoadingSharedProviders,
    mutate: mutateSharedProviders,
  } = useScopedList<Provider>("providers", {
    orgId,
  });
  const {
    data: backendsData,
    results: backends,
    error: backendsError,
    isLoading: isLoadingBackends,
    mutate: mutateBackends,
  } = useScopedList<unknown>("sandbox-backends", {
    orgId,
  });
  // why: hold the tab until the read settles, or New claims there are none
  const providersReadable = !isLoadingSharedProviders && !sharedProvidersError;
  const providerSource =
    pickedSource ??
    (providersReadable && sharedProviders.length === 0 ? "new" : "shared");
  const hasSandboxBackends = backends.length > 0;
  const backendsFailed = Boolean(backendsError && !backendsData);

  const sharedProvidersServingMemory = (ids: string[]) =>
    sharedProviders.filter(
      (p) => ids.includes(p.id) && providerHasModelFor(p, "memoryExtraction"),
    );
  const sharedMemoryProviders = sharedProvidersServingMemory(sharedProviderIds);
  const memoryAvailable =
    providerSource === "new"
      ? Boolean(provider?.memoryExtractionModelId)
      : sharedMemoryProviders.length > 0;
  const memorySharedProviderId =
    sharedMemoryProviders.find((p) => p.id === pickedMemorySharedProviderId)
      ?.id ??
    sharedMemoryProviders[0]?.id ??
    null;
  const turnOffMemoryIfUnavailable = (available: boolean) => {
    if (!available) setMemoryOn(false);
  };

  // why: offer the current user — a super-admin may not appear in /members
  const ownerOptions =
    user && !members.some((m) => m.userId === user.id)
      ? [
          { userId: user.id, user: { name: user.name, email: user.email } },
        ].concat(members)
      : members;

  const nextFromWorkspace = () => {
    const parsed = workspaceStepSchema.safeParse({
      name,
      context: context || null,
    });
    if (!parsed.success) {
      setWorkspaceErrors(parseValidationErrors({ error: parsed.error.issues }));
      return;
    }
    setStep(1);
  };

  const stashProvider = (
    payload: Record<string, unknown>,
  ): Promise<WriteOutcome<undefined>> => {
    const parsed = providerStepSchema.safeParse(payload);
    if (!parsed.success) return Promise.resolve(invalid(parsed.error.issues));
    setProvider(parsed.data);
    setProviderServerErrors({});
    setShowNewProviderMemoryModelPicker(!parsed.data.memoryExtractionModelId);
    turnOffMemoryIfUnavailable(Boolean(parsed.data.memoryExtractionModelId));
    setStep(2);
    return Promise.resolve(accepted);
  };

  const pickNewProviderMemoryModel = (modelId: string) => {
    setProvider((prev) =>
      prev
        ? {
            ...prev,
            memoryExtractionModelId: modelId,
            memoryExtractionModelSettings: null,
          }
        : prev,
    );
  };

  const create = async (
    sandbox?: Record<string, unknown>,
  ): Promise<WriteOutcome<undefined>> => {
    let parsedSandbox: z.output<typeof sandboxStepSchema> | undefined;
    if (sandbox) {
      const parsed = sandboxStepSchema.safeParse(sandbox);
      if (!parsed.success) return invalid(parsed.error.issues);
      parsedSandbox = parsed.data;
    }
    const memoryRequest =
      memoryOn && memoryAvailable
        ? providerSource === "new"
          ? { source: "new" as const }
          : memorySharedProviderId
            ? { source: "shared" as const, providerId: memorySharedProviderId }
            : undefined
        : undefined;
    const outcome = await writeEntity<"workspaces", Workspace>(
      backendUrl,
      "workspaces",
      { orgId },
      {
        data: {
          name,
          context: context || null,
          ownerId: ownerId || undefined,
          ...(providerSource === "new" ? { provider } : { sharedProviderIds }),
          ...(memoryRequest ? { memory: memoryRequest } : {}),
          sandbox: parsedSandbox,
        },
      },
    );
    if (outcome.outcome === "success") {
      outcome.revalidateKeys.forEach((key) => void mutate(key));
      toast.success("Workspace created");
      router.push(workspaceRoutes(orgId, outcome.data.id).root);
      return accepted;
    }
    if (outcome.outcome === "invalid") {
      const providerErrors = Object.fromEntries(
        Object.entries(outcome.fieldErrors)
          .filter(([key]) => key.startsWith("provider."))
          .map(([key, message]) => [key.slice("provider.".length), message]),
      );
      if (Object.keys(providerErrors).length > 0) {
        setProviderSource("new");
        setProviderServerErrors(providerErrors);
        setStep(1);
        return sandbox
          ? { outcome: "error", message: outcome.message }
          : { ...outcome, fieldErrors: providerErrors };
      }
      // why: only the Sandbox's fields are on screen to show an error against
      const sandboxErrors = Object.fromEntries(
        Object.entries(outcome.fieldErrors)
          .filter(([key]) => key.startsWith("sandbox."))
          .map(([key, message]) => [key.slice("sandbox.".length), message]),
      );
      return Object.keys(sandboxErrors).length > 0
        ? { ...outcome, fieldErrors: sandboxErrors }
        : { outcome: "error", message: outcome.message };
    }
    return outcome;
  };

  const { run: createWithoutSandbox, pending } = useMutation(async () => {
    const outcome = await create();
    if (outcome.outcome !== "success") toast.error(outcome.message);
  });

  const back = () => setStep((s) => s - 1);

  // why: force-mounted, so a half-filled form survives a tab switch
  return (
    <div>
      <ol className="mb-8 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {STEPS.map((label, index) => (
          <li
            key={label}
            aria-current={index === step ? "step" : undefined}
            className={cn(
              "flex items-center gap-2",
              index === step ? "font-medium" : "text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "flex size-6 items-center justify-center rounded-full border text-xs",
                index <= step &&
                  "border-primary bg-primary text-primary-foreground",
              )}
            >
              {index + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>

      <div hidden={step !== 0}>
        <FieldSet className="mb-6">
          <FieldGroup>
            <FormTextField
              label="Name"
              name="workspace-name"
              placeholder="Workspace name"
              value={name}
              onChange={(value) => {
                setWorkspaceErrors((prev) => retractFieldError(prev, "name"));
                setName(value);
              }}
              error={workspaceErrors.name}
              initialFocus
            />

            <FormSelectField
              label="Owner"
              name="ownerId"
              value={ownerId || user?.id || ""}
              onValueChange={setOwnerId}
              placeholder="Select an owner"
              description="Who will own this Workspace. Defaults to you."
            >
              {ownerOptions.map((m) => (
                <SelectItem key={m.userId} value={m.userId}>
                  {m.user.name || m.user.email}
                  {m.userId === user?.id ? " (you)" : ""}
                </SelectItem>
              ))}
            </FormSelectField>

            {membersFailed && (
              <ReadErrorAlert
                error={membersError}
                subject="members"
                onRetry={() => void mutateMembers()}
              />
            )}

            <ExpandableTextarea
              id="workspace-context"
              label="About this Workspace"
              placeholder="Optional context for this workspace"
              value={context}
              onChange={(e) => {
                setWorkspaceErrors((prev) =>
                  retractFieldError(prev, "context"),
                );
                setContext(e.target.value);
              }}
              error={workspaceErrors.context}
              description="Context included in every Session, Trigger run and A2A conversation in this Workspace."
              className="!font-mono"
              maxLength={CONTEXT_MAX_LENGTH}
            />
          </FieldGroup>
        </FieldSet>
        <Button onClick={nextFromWorkspace}>Next</Button>
      </div>

      <div hidden={step !== 1}>
        <p className="mb-6 text-sm text-muted-foreground">
          Add at least one Provider to run Sessions or Agents. A new Provider is
          added to your Organization, and admins can attach it to other
          Workspaces.
        </p>
        <Tabs
          value={providerSource}
          onValueChange={(value) => {
            const next = value as "new" | "shared";
            setProviderSource(next);
            turnOffMemoryIfUnavailable(
              next === "new"
                ? Boolean(provider?.memoryExtractionModelId)
                : sharedProvidersServingMemory(sharedProviderIds).length > 0,
            );
          }}
        >
          <TabsList className="mb-6">
            <TabsTrigger value="shared">Shared provider</TabsTrigger>
            <TabsTrigger value="new">New provider</TabsTrigger>
          </TabsList>
          <TabsContent
            value="new"
            forceMount
            className="data-[state=inactive]:hidden"
          >
            <ProviderForm
              orgId={orgId}
              draft={{ write: stashProvider, onBack: back, submitText: "Next" }}
              draftMemoryExtractionModelId={provider?.memoryExtractionModelId}
              draftErrors={providerServerErrors}
            />
          </TabsContent>
          <TabsContent
            value="shared"
            forceMount
            className="data-[state=inactive]:hidden"
          >
            {isLoadingSharedProviders ? (
              <LoadingRegion label="Loading shared providers" className="mb-6">
                <ItemRowsSkeleton rows={2} />
              </LoadingRegion>
            ) : sharedProvidersError && !sharedProvidersData ? (
              <div className="mb-6">
                <ListError
                  error={sharedProvidersError}
                  subject="providers"
                  onRetry={() => void mutateSharedProviders()}
                />
              </div>
            ) : sharedProviders.length === 0 ? (
              <EmptyCard
                className="mb-6"
                icon={<Unplug />}
                title="No shared providers configured"
                description="This organization has no shared providers yet. Create a new provider for your organization instead."
              />
            ) : (
              <ul className="mb-6">
                {sharedProviders.map((p) => (
                  <li key={p.id} className="mb-2">
                    <Item variant="outline" className="cursor-pointer" asChild>
                      <label htmlFor={`shared-${p.id}`}>
                        <ItemContent>
                          <ItemTitle>{p.name}</ItemTitle>
                        </ItemContent>
                        <ItemActions>
                          <Switch
                            id={`shared-${p.id}`}
                            checked={sharedProviderIds.includes(p.id)}
                            onCheckedChange={(on) => {
                              const nextIds = toggleInList(
                                sharedProviderIds,
                                p.id,
                                on,
                              );
                              setSharedProviderIds(nextIds);
                              if (providerSource === "shared") {
                                turnOffMemoryIfUnavailable(
                                  sharedProvidersServingMemory(nextIds).length >
                                    0,
                                );
                              }
                            }}
                          />
                        </ItemActions>
                      </label>
                    </Item>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Button variant="outline" onClick={back}>
                Back
              </Button>
              <Button
                onClick={() => setStep(2)}
                disabled={sharedProviderIds.length === 0}
              >
                Next
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <div hidden={step !== 2}>
        <div className="mb-6">
          <FormSwitchField
            align="end"
            name="memoryOn"
            label="Turn on Memory (Recommended)"
            description={
              <>
                Agents remember past Sessions and what they learn about you. A
                model reads your conversations in the background, which costs
                tokens on your Provider. You can change this later in Workspace
                settings.
                {!memoryAvailable && (
                  <>
                    {" "}
                    {providerSource === "new"
                      ? "Choose a Memory extraction model below to turn on Memory."
                      : sharedProviderIds.length === 0
                        ? "Choose a Shared Provider in the Provider step to turn on Memory."
                        : "None of the chosen Shared Providers has a Memory extraction model. Pick one that does in the Provider step."}
                  </>
                )}
              </>
            }
            checked={memoryOn && memoryAvailable}
            onCheckedChange={(on) => setMemoryOn(on && memoryAvailable)}
            disabled={!memoryAvailable}
          />
          {providerSource === "new" &&
            provider &&
            showNewProviderMemoryModelPicker &&
            provider.modelIds.length > 0 && (
              <FormSelectField
                className="pt-2"
                label="Memory extraction model"
                name="newProviderMemoryExtractionModel"
                value={provider.memoryExtractionModelId}
                onValueChange={pickNewProviderMemoryModel}
                placeholder="Select a model"
                description="Model used to extract memories in the background."
              >
                {Array.from(
                  new Set(provider.modelIds.map((model) => model.id)),
                ).map((modelId) => (
                  <SelectItem key={modelId} value={modelId}>
                    {modelId}
                  </SelectItem>
                ))}
              </FormSelectField>
            )}
          {providerSource === "shared" &&
            memoryOn &&
            memorySharedProviderId && (
              <FormSelectField
                className="pt-2"
                label="Memory extraction Provider"
                name="memorySharedProviderId"
                value={memorySharedProviderId}
                onValueChange={setPickedMemorySharedProviderId}
                description="Shared Provider for background memory extraction."
              >
                {sharedMemoryProviders.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </FormSelectField>
            )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={back}>
            Back
          </Button>
          <Button onClick={() => setStep(3)}>Next</Button>
        </div>
      </div>

      <div hidden={step !== 3}>
        <div className="mb-6">
          <FormSwitchField
            align="end"
            name="withSandbox"
            label="Configure a sandbox (Recommended)"
            description={
              isLoadingBackends ? (
                <InlineSkeleton className="w-80 max-w-full" />
              ) : backendsFailed ? undefined : hasSandboxBackends ? (
                "Adds shell and filesystem tools in an isolated environment. You can add one later in Workspace settings."
              ) : (
                "No sandbox backends are installed on this server."
              )
            }
            checked={withSandbox}
            onCheckedChange={setWithSandbox}
            disabled={!hasSandboxBackends || pending}
          />
          {backendsFailed && (
            <ListError
              error={backendsError}
              subject="sandbox backends"
              onRetry={() => void mutateBackends()}
            />
          )}
        </div>
        {withSandbox ? (
          <SandboxSettings
            orgId={orgId}
            draft={{ write: create, onBack: back, submitText: "Save" }}
          />
        ) : (
          <>
            <EmptyCard
              className="mb-6"
              icon={<Box />}
              title="No sandbox"
              description="Agents in this workspace won't have shell or filesystem tools."
            />
            <div className="flex gap-2">
              <Button variant="outline" onClick={back} disabled={pending}>
                Back
              </Button>
              <Button onClick={createWithoutSandbox} disabled={pending}>
                {pending ? "Saving..." : "Save"}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
