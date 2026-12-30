import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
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

let reads: Record<string, unknown>;
let fetchMock: ReturnType<typeof vi.fn>;

function baseReads(): Record<string, unknown> {
  return {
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
}

function sessionRead(messages: unknown[]) {
  return {
    id: AGENT_SESSION_ID,
    status: "succeeded",
    agentId: "a1",
    messages,
    tree: [
      { id: "u1", parentId: null },
      { id: "a1", parentId: "u1" },
    ],
    labelText: "Question",
    label: "Question",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastActiveAt: "2026-01-01T00:00:00.000Z",
  };
}

function renderSession() {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <AgentSessionView
        orgId="org1"
        workspaceId="ws1"
        agentSessionId={AGENT_SESSION_ID}
        initialAgentId="a1"
      />
    </SWRConfig>,
  );
}

beforeEach(() => {
  authState.user = { id: "u1" };
  authState.ownsWorkspace = true;
  reads = baseReads();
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
    renderSession();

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
      message: {
        role: "user",
        parts: [{ type: "text", text: "Hi there" }],
      },
    });
    expect(body).not.toHaveProperty("messages");
  });

  it("shows a steering message from the Session read inside its reply and drops it from the waiting list", async () => {
    reads[`${BASE}/sessions/${AGENT_SESSION_ID}`] = sessionRead([
      {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Question" }],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "text", text: "Before" },
          {
            type: "steering-message",
            id: "entry-1",
            parts: [
              { type: "text", text: "Steer from reload" },
              {
                type: "file",
                filename: "spec.pdf",
                url: "http://localhost:4196/files/spec.pdf",
                mediaType: "application/pdf",
              },
              {
                type: "text",
                text: "User uploaded `data.csv` (12 B) to the Sandbox",
                sandboxUpload: { path: "data.csv", size: 12 },
              },
            ],
          },
          { type: "text", text: "After" },
        ],
      },
    ]);
    reads[`${BASE}/sessions/${AGENT_SESSION_ID}/inbox`] = {
      results: [
        {
          id: "entry-1",
          agentSessionId: AGENT_SESSION_ID,
          position: 1,
          kind: "user",
          delivery: "steer",
          parts: [{ type: "text", text: "Steer from reload" }],
          search: false,
          state: "waiting",
          taskAgentSessionId: null,
          taskOutcome: null,
          taskTurnId: null,
          taskRequests: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    };

    renderSession();

    const group = await screen.findByRole("group", { name: "Your message" });
    expect(group).toHaveTextContent("Steer from reload");
    expect(group).toHaveTextContent("spec.pdf");
    expect(group).not.toHaveTextContent("User uploaded");
    expect(
      within(group).getByRole("group", { name: "Sandbox upload data.csv" }),
    ).toHaveTextContent("12 B");
    expect(
      within(group).queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
    expect(
      within(group).queryByRole("button", { name: "Delete" }),
    ).not.toBeInTheDocument();
    expect(
      within(group).queryByRole("button", { name: "Regenerate" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Before")).toBeInTheDocument();
    expect(screen.getByText("After")).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Waiting messages" }),
    ).not.toBeInTheDocument();
  });

  it("shows a message sent too late as an ordinary user message with its own reply", async () => {
    reads[`${BASE}/sessions/${AGENT_SESSION_ID}`] = sessionRead([
      {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Late steer" }],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "text", text: "Its own reply" }],
      },
    ]);

    renderSession();

    expect(await screen.findByText("Late steer")).toBeInTheDocument();
    expect(screen.getByText("Its own reply")).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Your message" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });
});
