import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { UIMessage } from "ai";
import {
  resetSharedSpies,
  stubAcceptedSave,
  stubRejectedSave,
  toastError,
} from "@/test/test-utils";
import type { ModelSelection } from "@/hooks/use-model-selection";
import { TURN_SELECTION_ERROR } from "@/lib/turn";
import { reportPdf } from "@/test/agent-session-test-fixtures";
import { useTurn } from "./use-turn";

const agent: ModelSelection = { agentId: "a1" };

function harness({
  selection = agent,
  runHeldElsewhere = false,
}: {
  selection?: ModelSelection;
  runHeldElsewhere?: boolean;
} = {}) {
  const calls: string[] = [];
  const spy = (name: string) =>
    vi.fn<(...args: unknown[]) => void>(() => void calls.push(name));
  const agentSessionActions = {
    sendMessage: spy("sendMessage"),
    regenerate: spy("regenerate"),
    addToolApprovalResponse: spy("addToolApprovalResponse"),
    stop: spy("stop"),
    setMessages: spy("setMessages"),
  };
  const refreshAgentSession = spy("refreshAgentSession");
  const onInboxReturned = vi.fn();
  const { result } = renderHook(() =>
    useTurn<UIMessage>({
      selection,
      search: false,
      runHeldElsewhere,
      agentSession: agentSessionActions,
      refreshAgentSession,
      backendUrl: "http://test",
      scope: { orgId: "org1", workspaceId: "ws1" },
      agentSessionId: "agent-session-1",
      onInboxReturned,
    }),
  );
  return {
    turn: result.current,
    ...agentSessionActions,
    refreshAgentSession,
    onInboxReturned,
    calls,
  };
}

const body = {
  agentId: "a1",
  search: false,
};
const edit = { text: "Rewritten", files: [] };

type Turn = ReturnType<typeof harness>["turn"];
const starts: [string, (turn: Turn) => boolean][] = [
  ["send", (turn) => turn.send(edit)],
  ["regenerate", (turn) => turn.regenerate("a1")],
  ["resendEdited", (turn) => turn.resendEdited(1, edit)],
  ["respond", (turn) => turn.respond("ap1", true)],
];

beforeEach(() => resetSharedSpies());

describe("useTurn refusing a turn", () => {
  it.each(starts)(
    "%s refuses with no Agent and touches nothing",
    (_, start) => {
      const h = harness({ selection: { agentId: "" } });

      expect(start(h.turn)).toBe(false);

      expect(toastError).toHaveBeenCalledWith(TURN_SELECTION_ERROR);
      expect(h.calls).toEqual([]);
    },
  );

  it.each(starts)(
    "%s refuses while a run is held elsewhere and touches nothing",
    (_, start) => {
      const h = harness({ runHeldElsewhere: true });

      expect(start(h.turn)).toBe(false);

      expect(h.calls).toEqual([]);
    },
  );
});

describe("useTurn starting a turn", () => {
  it("answers an approval with the turn's body, and no refresh", () => {
    const h = harness();

    expect(h.turn.respond("ap1", false)).toBe(true);

    expect(h.addToolApprovalResponse).toHaveBeenCalledWith({
      id: "ap1",
      approved: false,
      options: { body },
    });
    expect(h.calls).toEqual(["addToolApprovalResponse"]);
  });

  it("sends a composer message with the turn's body, then refreshes the row", () => {
    const h = harness();

    expect(h.turn.send({ text: "Hi", files: [reportPdf] })).toBe(true);

    expect(h.sendMessage).toHaveBeenCalledWith(
      { text: "Hi", files: [reportPdf] },
      { body },
    );
    expect(h.calls).toEqual(["sendMessage", "refreshAgentSession"]);
  });

  it("stands in a text for a message with attachments and no words", () => {
    const h = harness();

    h.turn.send({ text: "", files: [reportPdf] });

    expect(h.sendMessage.mock.calls[0]).toEqual([
      { text: "Sent with attachments", files: [reportPdf] },
      { body },
    ]);
  });

  it("sends a message's Sandbox uploads as parts of it", () => {
    const h = harness();
    const upload = { path: "data.csv", size: 3 };

    h.turn.send({ text: "", files: [reportPdf], sandboxUploads: [upload] });

    expect(h.sendMessage.mock.calls[0]).toEqual([
      {
        parts: [
          reportPdf,
          { type: "data-sandbox-upload", data: upload },
          { type: "text", text: "Sent with attachments" },
        ],
      },
      { body },
    ]);
  });

  it("regenerates the named reply with the turn's body, then refreshes the row", () => {
    const h = harness();

    expect(h.turn.regenerate("a1")).toBe(true);

    expect(h.regenerate).toHaveBeenCalledWith({ body, messageId: "a1" });
    expect(h.calls).toEqual(["regenerate", "refreshAgentSession"]);
  });

  it("truncates an edit's transcript before sending it, then refreshes", () => {
    const h = harness();

    expect(h.turn.resendEdited(1, edit)).toBe(true);

    expect(h.calls).toEqual([
      "setMessages",
      "sendMessage",
      "refreshAgentSession",
    ]);
    expect(h.sendMessage).toHaveBeenCalledWith(edit, { body });
    const update = h.setMessages.mock.calls[0][0] as (
      held: string[],
    ) => string[];
    expect(update(["u1", "a1", "u2"])).toEqual(["u1"]);
  });

  it("sends an edit under the parent it names", () => {
    const h = harness();

    h.turn.resendEdited(1, edit, "a0");

    expect(h.sendMessage).toHaveBeenCalledWith(edit, {
      body: { ...body, parentId: "a0" },
    });
  });

  it("sends an edit of a Session's first message as opening it", () => {
    const h = harness();

    h.turn.resendEdited(0, edit, null);

    expect(h.sendMessage).toHaveBeenCalledWith(edit, {
      body: { ...body, parentId: null },
    });
  });

  it("sends a chosen Agent turn as the Agent and search alone", () => {
    const h = harness({ selection: { agentId: "a2" } });

    h.turn.regenerate("a1");

    expect(h.regenerate).toHaveBeenCalledWith({
      body: { agentId: "a2", search: false },
      messageId: "a1",
    });
  });
});

describe("useTurn cancelling a turn", () => {
  it("posts the cancel and stops the stream", async () => {
    const fetchMock = stubAcceptedSave();
    const h = harness();

    h.turn.cancel();

    expect(h.stop).toHaveBeenCalled();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/agent-session-1/cancel",
    );
    expect(init).toMatchObject({ method: "POST" });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says so when the cancel fails", async () => {
    stubRejectedSave("Run not found", 404);
    const h = harness();

    h.turn.cancel();

    expect(h.stop).toHaveBeenCalled();
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Run not found"),
    );
    expect(h.onInboxReturned).not.toHaveBeenCalled();
  });

  it("hands back the waiting messages Stop removed", async () => {
    const returned = [{ id: "waiting-1" }];
    stubAcceptedSave({ message: "Cancellation requested", returned });
    const h = harness();

    h.turn.cancel();

    await waitFor(() =>
      expect(h.onInboxReturned).toHaveBeenCalledWith(returned),
    );
    expect(toastError).not.toHaveBeenCalled();
  });
});
