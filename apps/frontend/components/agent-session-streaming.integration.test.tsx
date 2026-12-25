import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { SWRConfig } from "swr";
import type { UIMessageChunk } from "ai";
import { turnSubmitSchema } from "@platypus/schemas";
import {
  authMock,
  authState,
  expectSentBodyToMatchSchema,
  jsonResponse,
  setupUser,
} from "@/test/test-utils";
import { AgentSessionView } from "./agent-session-view";

// why: the only test with the real useChat and transport; agent-session-view.test.tsx stubs both

vi.mock("@/components/auth-provider", () => authMock);

vi.mock("@/components/ui/sidebar", () => ({
  useSidebar: () => ({ open: true, isMobile: false }),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgId: "org1", workspaceId: "ws1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const BASE = "http://test/organizations/org1/workspaces/ws1";
const AGENT_SESSION_ID = "agent-session-1";

const provider = {
  id: "p1",
  name: "OpenRouter",
  modelIds: [{ id: "m1", passthroughFileTypes: [] }],
};

const chunks: UIMessageChunk[] = [
  { type: "start", messageId: "a1" },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: "Hel" },
  { type: "text-delta", id: "t1", delta: "lo" },
  { type: "text-end", id: "t1" },
  { type: "finish" },
];

function sseResponse() {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`),
        );
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream",
      "x-vercel-ai-ui-message-stream": "v1",
    },
  });
}

const reads: Record<string, unknown> = {
  [`${BASE}/providers`]: { results: [provider] },
  [`${BASE}/agents`]: {
    results: [
      {
        id: "a1",
        name: "Writer",
        providerId: "p1",
        modelId: "m1",
        toolSetIds: [],
        skillIds: [],
        subAgentIds: [],
      },
    ],
  },
  [`${BASE}/tools`]: { results: [] },
  [`${BASE}/skills`]: { results: [] },
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  authState.user = { id: "u1" };
  authState.ownsWorkspace = true;
  fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (
      init?.method === "POST" &&
      url === `${BASE}/sessions/${AGENT_SESSION_ID}/turns`
    ) {
      return Promise.resolve(sseResponse());
    }
    return Promise.resolve(
      url in reads ? jsonResponse(200, reads[url]) : jsonResponse(404, {}),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
});

describe("Session streaming", () => {
  it("posts the turn and renders the streamed reply", async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <AgentSessionView
          orgId="org1"
          workspaceId="ws1"
          agentSessionId={AGENT_SESSION_ID}
          initialAgentId="a1"
        />
      </SWRConfig>,
    );

    const user = setupUser();
    const input = await screen.findByPlaceholderText(
      "What would you like to know?",
    );
    await user.type(input, "Hi there{Enter}");

    expect(await screen.findByText("Hello")).toBeInTheDocument();
    expect(screen.getByText("Hi there")).toBeInTheDocument();

    const postIndex = fetchMock.mock.calls.findIndex(
      ([, init]) => (init as RequestInit | undefined)?.method === "POST",
    );
    const post = fetchMock.mock.calls[postIndex];
    expect(post?.[0]).toBe(`${BASE}/sessions/${AGENT_SESSION_ID}/turns`);
    const body = expectSentBodyToMatchSchema(
      fetchMock,
      turnSubmitSchema,
      postIndex,
    );
    expect(body).toMatchObject({
      trigger: "submit",
      parentId: null,
      agentId: "a1",
      search: false,
      message: {
        role: "user",
        parts: [{ type: "text", text: "Hi there" }],
      },
    });
    expect(body).not.toHaveProperty("messages");
  });
});
