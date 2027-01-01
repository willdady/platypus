import { useMemo, type ReactNode } from "react";
import {
  BUILT_IN_AGENT_SESSION_COMMANDS,
  isBuiltInAgentSessionCommandName,
  SANDBOX_TOOLSET_ID,
  type AgentResponse,
  type Provider,
  type Sandbox,
  type Skill,
} from "@platypus/schemas";
import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { useBackendUrl } from "@/components/auth-provider";
import { useSandboxUploads } from "@/hooks/use-sandbox-uploads";
import { useScopedList } from "@/hooks/use-scoped-list";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import type { TurnMessage } from "@/hooks/use-turn";
import { scopedUrl, type Serialized } from "@/lib/api-write";
import { resolveModel } from "@/lib/resolve-model";
import { skillsForAgent, type SlashCommand } from "@/lib/slash-commands";
import { optionalFetcher } from "@/lib/utils";

export function useComposerSetup({
  scope,
  agent,
  providers,
  includeBuiltInCommands,
}: {
  scope: { orgId: string; workspaceId: string };
  agent: Serialized<AgentResponse> | null;
  providers: Serialized<Provider>[];
  includeBuiltInCommands: boolean;
}): {
  passthroughFileTypes: string[];
  maxExtractedTextChars: number | undefined;
  canUploadToSandbox: boolean;
  slashCommands: SlashCommand[];
  agentSkills: SlashCommand[];
  uploading: boolean;
  // why: null means there is nothing to send; a failed Sandbox upload rejects
  toTurnMessage: (message: PromptInputMessage) => Promise<TurnMessage | null>;
  // why: the caller must render it, or an overwrite question never shows and the send hangs
  dialog: ReactNode;
} {
  const backendUrl = useBackendUrl();
  const { data: sandbox } = useScopedSWR<Sandbox | null>("sandbox", scope, {
    fetcher: optionalFetcher,
  });
  const { upload, uploading, dialog } = useSandboxUploads(
    scopedUrl(backendUrl || "", "sandbox/file", scope),
  );
  const { results: skills } = useScopedList<Skill>("skills", scope);

  const agentSkills = useMemo(
    () => skillsForAgent(skills, agent ? agent.skillIds : []),
    [agent, skills],
  );

  const resolvedModel = resolveModel({
    providers,
    agents: agent ? [agent] : [],
    selection: { agentId: agent?.id },
  });

  const toTurnMessage = async (
    message: PromptInputMessage,
  ): Promise<TurnMessage | null> => {
    const { text, files, sandboxFiles = [], sandboxUploads = [] } = message;
    if (
      !text &&
      !files.length &&
      !sandboxFiles.length &&
      !sandboxUploads.length
    ) {
      return null;
    }
    return {
      ...message,
      sandboxUploads: [...sandboxUploads, ...(await upload(sandboxFiles))],
    };
  };

  return {
    passthroughFileTypes: resolvedModel?.passthroughFileTypes ?? [],
    maxExtractedTextChars: resolvedModel?.maxExtractedTextChars,
    canUploadToSandbox: Boolean(
      sandbox?.transfer.upload &&
      agent?.toolSetIds.includes(SANDBOX_TOOLSET_ID),
    ),
    slashCommands: [
      ...(includeBuiltInCommands ? BUILT_IN_AGENT_SESSION_COMMANDS : []),
      ...agentSkills.filter(
        (skill) => !isBuiltInAgentSessionCommandName(skill.name),
      ),
    ],
    agentSkills,
    uploading,
    toTurnMessage,
    dialog,
  };
}
