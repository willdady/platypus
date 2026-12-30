import { describe, it, expect } from "vitest";
import type { PlatypusUIMessage } from "@platypus/schemas";
import { agentSessionMessage as message } from "@/test/agent-session-test-fixtures";
import { prepareTurnRequest } from "./turn-transport";

const AGENT_SESSION_ID = "agent-session-1";

function prepare(over: Partial<Parameters<typeof prepareTurnRequest>[0]>) {
  return prepareTurnRequest({
    id: AGENT_SESSION_ID,
    messages: [],
    body: { providerId: "p1" },
    requestMetadata: undefined,
    headers: undefined,
    credentials: undefined,
    api: "",
    trigger: "submit-message",
    messageId: undefined,
    ...over,
  });
}

describe("prepareTurnRequest", () => {
  it("sends a new message with the id it follows, and no history", () => {
    const next = message("u2", "follow up");

    const { body } = prepare({
      messages: [message("u1", "q"), message("a1", "a"), next],
    });

    expect(body).toEqual({
      providerId: "p1",
      trigger: "submit",
      message: next,
      parentId: "a1",
    });
  });

  it("sends a new message under the parent an edit names", () => {
    const { body } = prepare({
      messages: [message("u1", "q"), message("u2-edit", "q2")],
      body: { providerId: "p1", parentId: "a1" },
    });

    expect(body).toEqual({
      providerId: "p1",
      trigger: "submit",
      message: message("u2-edit", "q2"),
      parentId: "a1",
    });
  });

  it("sends a Session's first message as following nothing", () => {
    const { body } = prepare({ messages: [message("u1", "q")] });

    expect(body.parentId).toBeNull();
  });

  it("sends a regenerate as the reply to regenerate, and no message", () => {
    const { body } = prepare({
      messages: [message("u1", "q")],
      trigger: "regenerate-message",
      messageId: "a1",
    });

    expect(body).toEqual({
      providerId: "p1",
      trigger: "regenerate-message",
      messageId: "a1",
    });
  });

  it("sends a reply's answered approvals as the answers alone", () => {
    const answered = (id: string, approved: boolean) => ({
      type: "dynamic-tool",
      toolName: "db__drop_table",
      toolCallId: `c-${id}`,
      state: "approval-responded",
      input: {},
      approval: { id, approved },
    });
    const reply = {
      ...message("a1", "a"),
      role: "assistant",
      parts: [answered("ap1", true), answered("ap2", false)],
    } as unknown as PlatypusUIMessage;

    const { body } = prepare({
      messages: [message("u1", "q"), reply],
      messageId: "a1",
    });

    expect(body).toEqual({
      providerId: "p1",
      trigger: "respond-to-approvals",
      messageId: "a1",
      responses: [
        { approvalId: "ap1", approved: true },
        { approvalId: "ap2", approved: false },
      ],
    });
  });
});
