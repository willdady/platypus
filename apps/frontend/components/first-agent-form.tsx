"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import { toast } from "sonner";
import type { AgentResponse, Provider } from "@platypus/schemas";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { FormTextField } from "@/components/form-text-field";
import { AgentModelSelect } from "@/components/agent-model-select";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { useMutation } from "@/hooks/use-mutation";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { applyWriteOutcome } from "@/lib/apply-write-outcome";
import {
  matchesCollection,
  writeEntity,
  type Serialized,
} from "@/lib/api-write";
import { canCreateAgent } from "@/lib/authorization";
import { retractExactKeys, type FormErrors } from "@/lib/form-errors";
import {
  defaultAgentModel,
  type AgentModelSelection,
} from "@/lib/model-config";
import { workspaceRoutes } from "@/lib/routes";

const DEFAULT_NAME = "My Assistant";
const DEFAULT_DESCRIPTION = "A helpful assistant for this workspace.";

export function FirstAgentForm({
  orgId,
  workspaceId,
  providers,
}: {
  orgId: string;
  workspaceId: string;
  providers: Serialized<Provider>[];
}) {
  const { ownsWorkspace } = useAuth();
  const backendUrl = useBackendUrl();
  const router = useRouter();
  const { mutate } = useSWRConfig();

  const defaultModel = defaultAgentModel(providers);
  const [name, setName] = useState(DEFAULT_NAME);
  const [selection, setSelection] = useState<AgentModelSelection>(
    () => defaultModel ?? { providerId: "", modelId: "" },
  );
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});
  const [error, setError] = useState<string | null>(null);

  useResetOnChange(
    `${defaultModel?.providerId ?? ""}:${defaultModel?.modelId ?? ""}`,
    () => {
      if (!selection.modelId && defaultModel) setSelection(defaultModel);
    },
  );

  const { run: create, pending } = useMutation(async () => {
    if (!selection.providerId || !selection.modelId) {
      setError("Choose a model before creating an agent.");
      return;
    }
    if (!backendUrl) {
      setError("Couldn't reach the server. Try again.");
      return;
    }
    setError(null);
    setFieldErrors({});
    const outcome = await writeEntity<"agents", AgentResponse>(
      backendUrl,
      "agents",
      { orgId, workspaceId },
      {
        data: {
          name,
          description: DEFAULT_DESCRIPTION,
          providerId: selection.providerId,
          modelId: selection.modelId,
        },
      },
    );
    await applyWriteOutcome(outcome, {
      mutate,
      setValidationErrors: setFieldErrors,
      onInvalid: (errors, message) => {
        setFieldErrors(errors);
        const shown = ["name", "modelId", "providerId"].some(
          (field) => field in errors,
        );
        if (!shown) setError(message);
      },
      onError: (message) => setError(message),
      onSuccess: async (agent) => {
        toast.success("Agent created");
        // why: wait for the list to include the Agent, or the AgentSession would offer the form again
        // why: no data argument, since passing undefined empties the cache and returns before the refetch
        await Promise.resolve(
          mutate((key) =>
            matchesCollection(key, backendUrl, "agents", {
              orgId,
              workspaceId,
            }),
          ),
        ).catch(() => undefined);
        router.push(
          workspaceRoutes(orgId, workspaceId).sessions.forAgent(agent.id),
        );
      },
      conflictField: null,
    });
  });

  if (!canCreateAgent(ownsWorkspace) || providers.length === 0) return null;

  const fullFormLink = (
    <Button variant="outline" asChild>
      <Link href={workspaceRoutes(orgId, workspaceId).agents.create}>
        Open the full agent form
      </Link>
    </Button>
  );

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="text-lg">Create your first agent</CardTitle>
        <CardDescription>
          Pick a name and model, then start chatting. You can change everything
          else later.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!defaultModel ? (
          <div className="flex flex-col gap-4">
            <Alert>
              <AlertTitle>No model available</AlertTitle>
              <AlertDescription>
                None of your providers lists a model yet. Add a model to a
                provider before creating an agent.
              </AlertDescription>
            </Alert>
            <div>{fullFormLink}</div>
          </div>
        ) : (
          <form
            noValidate
            aria-label="Create your first agent"
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            {error && (
              <Alert variant="destructive">
                <AlertTitle>Couldn&apos;t create the agent</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <FormTextField
              label="Name"
              name="first-agent-name"
              value={name}
              onChange={(value) => {
                setName(value);
                setFieldErrors((previous) =>
                  retractExactKeys(previous, ["name"]),
                );
                setError(null);
              }}
              error={fieldErrors.name}
              disabled={pending}
              required
            />
            <AgentModelSelect
              allowNone={false}
              label="Model"
              modelFieldId="modelId"
              providerFieldId="providerId"
              selection={selection}
              providers={providers}
              errors={fieldErrors}
              disabled={pending}
              onChange={(next) => {
                setSelection(next ?? { providerId: "", modelId: "" });
                setFieldErrors((previous) =>
                  retractExactKeys(previous, ["providerId", "modelId"]),
                );
                setError(null);
              }}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={pending}>
                {pending ? "Creating..." : "Create agent"}
              </Button>
              {fullFormLink}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
