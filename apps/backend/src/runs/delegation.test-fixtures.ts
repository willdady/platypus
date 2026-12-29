import type { PlatypusUIMessage } from "../types.ts";
import type { Delegation, TurnEnding } from "./types.ts";

export const assistantReply = (
  parts: PlatypusUIMessage["parts"],
): PlatypusUIMessage => ({ id: "reply", role: "assistant", parts });

// why: a parent that waits for tasks which only report what a test says
export const waitingDelegation = ({
  reply = assistantReply([]),
  ...ending
}: {
  reply?: PlatypusUIMessage;
} & Partial<Omit<TurnEnding, "messages">> = {}) => {
  const asked: { agentId: string; text: string }[] = [];
  const delegation: Delegation = {
    waits: true,
    start: ({ agentId, text, onProgress }) => {
      asked.push({ agentId, text });
      onProgress?.({ runId: "delegated-1", messages: [reply], stats: {} });
      return Promise.resolve({
        agentSessionId: "delegated-1",
        ended: Promise.resolve({
          status: "succeeded",
          stats: {},
          ...ending,
          messages: [reply],
        }),
        cancel: () => undefined,
      });
    },
  };
  return { asked, delegation };
};

export const delegatingRun = {
  setDelegateUsage: () => undefined,
  setDelegatedSession: () => undefined,
};
