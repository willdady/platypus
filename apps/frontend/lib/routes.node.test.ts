import { describe, it, expect, vi } from "vitest";
import {
  adminRoutes,
  appRoutes,
  invitationLink,
  isWorkspaceSidebarRoute,
  orgRoutes,
  signInDestination,
  signInReturningTo,
  stripBasePath,
  userRoutes,
  withBasePath,
  withSessionsTray,
  workspaceRoutes,
} from "./routes";

describe("orgRoutes", () => {
  const routes = orgRoutes("org1");

  it("builds the organization root and workspace-creation paths", () => {
    expect(routes.root).toBe("/org1");
    expect(routes.createWorkspace).toBe("/org1/create");
  });

  it("builds every organization settings list path", () => {
    expect(routes.settings.root).toBe("/org1/settings");
    expect(routes.settings.members).toBe("/org1/settings/members");
    expect(routes.settings.invitations).toBe("/org1/settings/invitations");
    expect(routes.settings.providers).toBe("/org1/settings/providers");
    expect(routes.settings.mcp).toBe("/org1/settings/mcp");
    expect(routes.settings.skills).toBe("/org1/settings/skills");
    expect(routes.settings.agents).toBe("/org1/settings/agents");
    expect(routes.settings.blueprints).toBe("/org1/settings/blueprints");
    expect(routes.settings.plugins).toBe("/org1/settings/plugins");
    expect(routes.settings.inboundTriggers).toBe(
      "/org1/settings/inbound-triggers",
    );
    expect(routes.settings.a2a).toBe("/org1/settings/a2a");
  });

  it("builds the organization settings create paths", () => {
    expect(routes.settings.createMcp).toBe("/org1/settings/mcp/create");
    expect(routes.settings.createBlueprint).toBe(
      "/org1/settings/blueprints/create",
    );
  });

  it("builds the organization settings detail paths", () => {
    expect(routes.settings.mcpDetail("m1")).toBe("/org1/settings/mcp/m1");
    expect(routes.settings.skillDetail("s1")).toBe("/org1/settings/skills/s1");
    expect(routes.settings.agentDetail("a1")).toBe("/org1/settings/agents/a1");
    expect(routes.settings.blueprintDetail("b1")).toBe(
      "/org1/settings/blueprints/b1",
    );
  });

  it("exposes exactly the organization settings keys", () => {
    expect(Object.keys(routes.settings).sort()).toEqual([
      "a2a",
      "agentDetail",
      "agents",
      "blueprintDetail",
      "blueprints",
      "createBlueprint",
      "createMcp",
      "inboundTriggers",
      "invitations",
      "mcp",
      "mcpDetail",
      "members",
      "plugins",
      "providers",
      "root",
      "skillDetail",
      "skills",
    ]);
  });

  it("scopes every path to the given organization", () => {
    const other = orgRoutes("org2");
    expect(other.root).toBe("/org2");
    expect(other.createWorkspace).toBe("/org2/create");
    expect(other.settings.members).toBe("/org2/settings/members");
    expect(other.settings.agentDetail("a1")).toBe("/org2/settings/agents/a1");
  });
});

describe("workspaceRoutes", () => {
  const routes = workspaceRoutes("org1", "ws1");

  it("builds the workspace root", () => {
    expect(routes.root).toBe("/org1/workspace/ws1");
  });

  it("builds session paths", () => {
    expect(routes.sessions.root).toBe("/org1/workspace/ws1/sessions");
    expect(routes.sessions.detail("c1")).toBe(
      "/org1/workspace/ws1/sessions/c1",
    );
    expect(routes.sessions.forAgent("a1")).toBe(
      "/org1/workspace/ws1/sessions?agentId=a1",
    );
  });

  it("builds the collection roots", () => {
    expect(routes.agents.root).toBe("/org1/workspace/ws1/agents");
    expect(routes.skills.root).toBe("/org1/workspace/ws1/skills");
    expect(routes.boards.root).toBe("/org1/workspace/ws1/boards");
    expect(routes.memory.root).toBe("/org1/workspace/ws1/memory");
    expect(routes.triggers.root).toBe("/org1/workspace/ws1/triggers");
  });

  it("builds the create paths", () => {
    expect(routes.agents.create).toBe("/org1/workspace/ws1/agents/create");
    expect(routes.skills.create).toBe("/org1/workspace/ws1/skills/create");
    expect(routes.boards.create).toBe("/org1/workspace/ws1/boards/create");
    expect(routes.triggers.create).toBe("/org1/workspace/ws1/triggers/create");
  });

  it("builds item paths", () => {
    expect(routes.agents.detail("a1")).toBe("/org1/workspace/ws1/agents/a1");
    expect(withSessionsTray(routes.sessions.detail("c1"), "a1")).toBe(
      "/org1/workspace/ws1/sessions/c1?sessions=a1",
    );
    expect(withSessionsTray(routes.sessions.forAgent("a1"), "a1")).toBe(
      "/org1/workspace/ws1/sessions?agentId=a1&sessions=a1",
    );
    expect(routes.agents.sessions("a1")).toBe(
      "/org1/workspace/ws1/agents/a1/sessions",
    );
    expect(routes.boards.detail("b1")).toBe("/org1/workspace/ws1/boards/b1");
    expect(routes.triggers.detail("t1")).toBe(
      "/org1/workspace/ws1/triggers/t1",
    );
  });

  it("builds the per-item settings paths", () => {
    expect(routes.boards.settings("b1")).toBe(
      "/org1/workspace/ws1/boards/b1/settings",
    );
  });

  it("builds the trigger-runs paths", () => {
    expect(routes.triggerRuns.root).toBe("/org1/workspace/ws1/trigger-runs");
    expect(routes.triggerRuns.detail("r1")).toBe(
      "/org1/workspace/ws1/trigger-runs/r1",
    );
    expect(routes.triggerRuns.forTrigger("t1")).toBe(
      "/org1/workspace/ws1/trigger-runs?triggerId=t1",
    );
  });

  it("escapes ids interpolated into a query string", () => {
    expect(routes.triggerRuns.forTrigger("a b&c")).toBe(
      "/org1/workspace/ws1/trigger-runs?triggerId=a%20b%26c",
    );
    expect(routes.sessions.forAgent("a b&c")).toBe(
      "/org1/workspace/ws1/sessions?agentId=a%20b%26c",
    );
  });

  it("builds every workspace settings list path", () => {
    expect(routes.settings.root).toBe("/org1/workspace/ws1/settings");
    expect(routes.settings.providers).toBe(
      "/org1/workspace/ws1/settings/providers",
    );
    expect(routes.settings.mcp).toBe("/org1/workspace/ws1/settings/mcp");
    expect(routes.settings.sandbox).toBe(
      "/org1/workspace/ws1/settings/sandbox",
    );
    expect(routes.settings.webhooks).toBe(
      "/org1/workspace/ws1/settings/webhooks",
    );
    expect(routes.settings.about).toBe("/org1/workspace/ws1/settings/about");
  });

  it("builds the workspace settings create and detail paths", () => {
    expect(routes.settings.createMcp).toBe(
      "/org1/workspace/ws1/settings/mcp/create",
    );
    expect(routes.settings.mcpDetail("m1")).toBe(
      "/org1/workspace/ws1/settings/mcp/m1",
    );
    expect(routes.settings.createWebhook).toBe(
      "/org1/workspace/ws1/settings/webhooks/create",
    );
    expect(routes.settings.webhookDetail("w1")).toBe(
      "/org1/workspace/ws1/settings/webhooks/w1",
    );
    expect(routes.settings.a2aEndpoints).toBe(
      "/org1/workspace/ws1/settings/a2a-endpoints",
    );
    expect(routes.settings.createA2aEndpoint).toBe(
      "/org1/workspace/ws1/settings/a2a-endpoints/create",
    );
    expect(routes.settings.a2aEndpointDetail("e1")).toBe(
      "/org1/workspace/ws1/settings/a2a-endpoints/e1",
    );
  });

  it("exposes exactly the workspace settings keys", () => {
    expect(Object.keys(routes.settings).sort()).toEqual([
      "a2aEndpointDetail",
      "a2aEndpoints",
      "about",
      "createA2aEndpoint",
      "createMcp",
      "createWebhook",
      "mcp",
      "mcpDetail",
      "providers",
      "root",
      "sandbox",
      "webhookDetail",
      "webhooks",
    ]);
  });

  it("scopes every path to the given org and workspace", () => {
    const other = workspaceRoutes("org2", "ws2");
    expect(other.root).toBe("/org2/workspace/ws2");
    expect(other.sessions.detail("c1")).toBe("/org2/workspace/ws2/sessions/c1");
    expect(other.settings.about).toBe("/org2/workspace/ws2/settings/about");
  });
});

describe("userRoutes", () => {
  it("builds the user-scoped settings paths", () => {
    expect(userRoutes.profile).toBe("/settings");
    expect(userRoutes.contexts).toBe("/settings/contexts");
    expect(userRoutes.security).toBe("/settings/security");
    expect(userRoutes.invitations).toBe("/settings/invitations");
  });

  it("builds the workspace-context create and detail paths", () => {
    expect(userRoutes.createContext).toBe("/settings/contexts/create");
    expect(userRoutes.contextDetail("wc1")).toBe("/settings/contexts/wc1");
  });
});

describe("adminRoutes", () => {
  it("builds the deployment-wide Users path", () => {
    expect(adminRoutes.users).toBe("/admin/users");
  });
});

describe("appRoutes", () => {
  it("builds an invitation's path", () => {
    expect(appRoutes.inviteToken("tok_1")).toBe("/invite/tok_1");
  });

  it("encodes an invitation token as one path segment", () => {
    expect(appRoutes.inviteToken("a/b?c")).toBe("/invite/a%2Fb%3Fc");
  });
});

describe("withBasePath", () => {
  it("returns the path unchanged when no base path is set", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "");
    expect(withBasePath("/")).toBe("/");
    expect(withBasePath("/org1/settings")).toBe("/org1/settings");
  });

  it("prefixes the base path", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/platypus-app");
    expect(withBasePath("/invite")).toBe("/platypus-app/invite");
    expect(withBasePath("/icon-192x192.png")).toBe(
      "/platypus-app/icon-192x192.png",
    );
  });

  it("maps the root to the base path itself, with no trailing slash", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/platypus-app");
    expect(withBasePath("/")).toBe("/platypus-app");
  });
});

describe("stripBasePath", () => {
  it("returns the pathname unchanged when no base path is set", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "");
    expect(stripBasePath("/org1/settings")).toBe("/org1/settings");
  });

  it("strips the base path, mapping the base path itself to the root", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/platypus-app");
    expect(stripBasePath("/platypus-app/org1")).toBe("/org1");
    expect(stripBasePath("/platypus-app")).toBe("/");
  });

  it("returns null for a path outside the base path", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/platypus-app");
    expect(stripBasePath("/other")).toBeNull();
    expect(stripBasePath("/platypus-application")).toBeNull();
  });
});

describe("invitationLink", () => {
  it("builds an absolute link at the root", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "");
    expect(invitationLink("https://chat.example.com", "tok_1")).toBe(
      "https://chat.example.com/invite/tok_1",
    );
  });

  it("builds an absolute link under the base path", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", "/platypus-app");
    expect(invitationLink("https://chat.example.com", "tok_1")).toBe(
      "https://chat.example.com/platypus-app/invite/tok_1",
    );
  });
});

describe("sign-in next", () => {
  it("returns to the requested page", () => {
    const path = "/org1/workspace/ws1/sessions/c1?tab=runs#latest";
    const { search } = new URL(signInReturningTo(path), "http://x");

    expect(signInDestination(search)).toBe(path);
  });

  it.each([
    "",
    "https://evil.example/org1",
    "//evil.example/org1",
    "/\\evil.example/org1",
    "javascript:alert(1)",
    "http://[",
  ])("goes home for %j", (next) => {
    expect(signInDestination(`?next=${encodeURIComponent(next)}`)).toBe("/");
  });
});

// why: must agree with the (sidebar) / (plain) route groups under a Workspace
describe("isWorkspaceSidebarRoute", () => {
  const routes = workspaceRoutes("org1", "ws1");

  it.each([
    routes.sessions.root,
    routes.sessions.detail("c1"),
    routes.agents.sessions("a1"),
  ])("draws the sidebar on %s", (pathname) => {
    expect(isWorkspaceSidebarRoute(pathname)).toBe(true);
  });

  it.each([
    routes.root,
    routes.agents.create,
    routes.agents.detail("a1"),
    routes.boards.settings("b1"),
    `${routes.triggers.detail("t1")}/runs`,
    routes.settings.mcp,
    "/org1",
  ])("draws no sidebar on %s", (pathname) => {
    expect(isWorkspaceSidebarRoute(pathname)).toBe(false);
  });
});
