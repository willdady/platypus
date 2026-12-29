import { describe, it, expect } from "vitest";
import { z } from "zod";
import * as schemas from "./index.ts";
import {
  webhookEventSchema,
  timezoneSchema,
  eventTriggerEventSchema,
  eventTriggerConfigSchema,
  webhookEventDataSchemas,
  webhookEventChangedFields,
  webhookEventEntity,
  webhookEventScope,
  organizationSchema,
  organizationUpdateSchema,
  kanbanBoardUpdateSchema,
  workspaceSchema,
  workspaceCreateSchema,
  workspaceUpdateSchema,
  agentSchema,
  organizationCreateSchema,
  invitationCreateSchema,
  mcpSchema,
  mcpCreateSchema,
  mcpUpdateSchema,
  mcpTestSchema,
  mcpStoredTestSchema,
  slugifyMcpName,
  namespaceMcpToolName,
  MAX_PLUGIN_NAME_LENGTH,
  MAX_PLUGIN_TOOL_NAME_LENGTH,
  namespaceToolName,
  TOOL_NAME_PATTERN,
  skillSchema,
  skillCreateSchema,
  skillUpdateSchema,
  attachmentSchema,
  nextTurnOccupancy,
  clearingEngaged,
  clearingPrefixLength,
  occupancyReadingsOf,
  TOOL_CLEARING_BATCH,
  attachmentCreateSchema,
  turnSubmitSchema,
  agentSessionSchema,
  agentSessionListQuerySchema,
  triggerRunSchema,
  agentCreateSchema,
  agentUpdateSchema,
  sandboxEnvSchema,
  SANDBOX_ENV_MAX_ENTRIES,
  SANDBOX_ENV_MAX_VALUE_BYTES,
  providerCreateSchema,
  providerCreateSchemaFor,
  providerUpdateSchema,
  providerTestSchema,
  providerTestSchemaFor,
  cronTriggerConfigSchema,
  providerTestResponseSchema,
  providerSchema,
  providerResponseSchema,
  mcpResponseSchema,
  agentResponseSchema,
  skillResponseSchema,
  providerHasNativeSearch,
  stripUnsupportedProviderFields,
  SEARCH_SOURCE_NONE,
  SEARCH_SOURCE_NATIVE,
  isPresentableUrl,
  type Provider,
  classifyFile,
  extractableDocumentFormat,
  resolveExtractedTextCap,
  sliceWhole,
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  CONTEXT_WINDOW_MIN,
  CONTEXT_WINDOW_MAX,
  MODEL_ALIAS_PREFIX,
  isAliasReference,
  aliasNameFromReference,
  modelReferenceFor,
  modelLabelFor,
  findModelEntry,
  resolveModelReference,
  webhookSchema,
  webhookCreateSchema,
  webhookUpdateSchema,
  triggerRunStatsSchema,
  runEventSchema,
  triggerRunStatusSchema,
  TRIGGER_RUN_STATUS_LABELS,
  triggerUpdateSchema,
  triggerCreateSchema,
  kanbanCardCreateSchema,
  kanbanCardUpdateSchema,
  kanbanCardCommentUpdateSchema,
  partialWithoutDefaults,
  artifactListQuerySchema,
  paginationQuerySchema,
  a2aEndpointCreateSchema,
  AGENT_DESCRIPTION_MAX_LENGTH,
} from "./index";

describe("Organization Schema", () => {
  it("should validate a valid organization", () => {
    const validOrg = {
      id: "123",
      name: "Test Org",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = organizationSchema.safeParse(validOrg);
    expect(result.success).toBe(true);
  });

  it("should reject organization with short name", () => {
    const invalidOrg = {
      id: "123",
      name: "AB",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = organizationSchema.safeParse(invalidOrg);
    expect(result.success).toBe(false);
  });

  it("should reject organization with long name", () => {
    const invalidOrg = {
      id: "123",
      name: "A".repeat(31),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = organizationSchema.safeParse(invalidOrg);
    expect(result.success).toBe(false);
  });
});

describe("Organization Create Schema", () => {
  it("should validate create input with only required fields", () => {
    const result = organizationCreateSchema.safeParse({ name: "New Org" });
    expect(result.success).toBe(true);
  });

  it("should reject empty name", () => {
    const result = organizationCreateSchema.safeParse({ name: "" });
    expect(result.success).toBe(false);
  });
});

describe("Attachment Schema", () => {
  it.each(["mcp", "provider", "skill", "agent"])(
    "accepts a %s attachment, full and create",
    (resourceType) => {
      expect(
        attachmentSchema.safeParse({
          id: "att-1",
          workspaceId: "ws-1",
          resourceType,
          resourceId: "res-1",
          createdAt: new Date(),
        }).success,
      ).toBe(true);
      expect(
        attachmentCreateSchema.safeParse({ resourceType, resourceId: "res-1" })
          .success,
      ).toBe(true);
    },
  );

  it("rejects an unknown resource type", () => {
    const result = attachmentSchema.safeParse({
      id: "att-1",
      workspaceId: "ws-1",
      resourceType: "blueprint",
      resourceId: "bp-1",
      createdAt: new Date(),
    });
    expect(result.success).toBe(false);
  });

  it("create schema rejects a missing resourceId", () => {
    const result = attachmentCreateSchema.safeParse({ resourceType: "mcp" });
    expect(result.success).toBe(false);
  });

  it("rejects an unknown key on a create body", () => {
    expect(
      attachmentCreateSchema.safeParse({
        resourceType: "mcp",
        resourceId: "res-1",
        workspaceId: "ws-1",
      }).success,
    ).toBe(false);
  });
});

describe("MCP Schema", () => {
  const base = {
    id: "mcp-1",
    name: "Test MCP",
    slug: "test_mcp",
    url: "https://mcp.example.com",
    authType: "None" as const,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("accepts a workspace-scoped MCP", () => {
    const result = mcpSchema.safeParse({ ...base, workspaceId: "ws-1" });
    expect(result.success).toBe(true);
  });

  it("accepts an org-scoped MCP", () => {
    const result = mcpSchema.safeParse({ ...base, organizationId: "org-1" });
    expect(result.success).toBe(true);
  });

  it("rejects an MCP scoped to both an organization and a workspace", () => {
    const result = mcpSchema.safeParse({
      ...base,
      organizationId: "org-1",
      workspaceId: "ws-1",
    });
    expect(result.success).toBe(false);
  });

  it("rejects an MCP scoped to neither", () => {
    const result = mcpSchema.safeParse(base);
    expect(result.success).toBe(false);
  });

  it.each([
    ["full", mcpSchema, { ...base, workspaceId: "ws-1" }],
    ["create", mcpCreateSchema, { name: "Test MCP", url: base.url }],
    ["update", mcpUpdateSchema, { name: "Test MCP", url: base.url }],
    ["test", mcpTestSchema, { name: "Test MCP", url: base.url }],
  ] as const)(
    "requires a bearer token for Bearer auth on the %s schema",
    (_, schema, body) => {
      const bearer = { ...body, authType: "Bearer" };
      expect(schema.safeParse(bearer).success).toBe(false);
      expect(schema.safeParse({ ...bearer, bearerToken: "" }).success).toBe(
        false,
      );
      expect(schema.safeParse({ ...bearer, bearerToken: "t" }).success).toBe(
        true,
      );
    },
  );

  it.each([
    ["create", mcpCreateSchema, { name: "Test MCP", url: base.url }],
    ["update", mcpUpdateSchema, { name: "Test MCP", url: base.url }],
  ] as const)(
    "trims a pasted OAuth client ID and secret on the %s schema",
    (_, schema, body) => {
      const parsed = schema.parse({
        ...body,
        authType: "OAuth",
        oauthClientId: "Ov23ctclient ",
        oauthClientSecret: "\tsecret\n",
      });
      expect(parsed).toMatchObject({
        oauthClientId: "Ov23ctclient",
        oauthClientSecret: "secret",
      });
    },
  );

  it("requires an anonymous MCP test to carry a name", () => {
    const test = { url: base.url, authType: "None" as const };
    expect(mcpTestSchema.safeParse(test).success).toBe(false);
    expect(mcpTestSchema.safeParse({ ...test, name: "Test MCP" }).success).toBe(
      true,
    );
  });

  it("tests an OAuth MCP only on the stored, path-addressed schema", () => {
    const oauth = { url: base.url, authType: "OAuth" as const };
    expect(
      mcpTestSchema.safeParse({ ...oauth, name: "Test MCP" }).success,
    ).toBe(false);
    // The stored schema can omit the name: the row supplies it.
    expect(mcpStoredTestSchema.safeParse(oauth).success).toBe(true);
  });
});

describe("MCP name slugification (issue #467)", () => {
  it("lowercases, maps disallowed characters to a single underscore, and trims edges", () => {
    expect(slugifyMcpName("Marys MCP Server")).toBe("marys_mcp_server");
    expect(slugifyMcpName("Mary's MCP Server")).toBe("marys_mcp_server");
    expect(slugifyMcpName("  GitHub!!  ")).toBe("github");
  });

  it("never produces a slug containing a double underscore", () => {
    expect(slugifyMcpName("a---__--b")).toBe("a_b");
    expect(slugifyMcpName("a__b")).toBe("a_b");
  });

  it("slugifies a name of only disallowed characters to an empty string", () => {
    expect(slugifyMcpName("!!!")).toBe("");
  });

  it("namespaces a tool name under a slug, without stripping an existing prefix", () => {
    expect(namespaceMcpToolName("github", "pull")).toBe("github__pull");
    expect(namespaceMcpToolName("github", "github__pull")).toBe(
      "github__github__pull",
    );
  });

  it("TOOL_NAME_PATTERN matches the model-provider name ceiling", () => {
    expect(TOOL_NAME_PATTERN.test("a".repeat(64))).toBe(true);
    expect(TOOL_NAME_PATTERN.test("a".repeat(65))).toBe(false);
    expect(TOOL_NAME_PATTERN.test("has.a.dot")).toBe(false);
  });

  // The two caps a third-party plugin is held to (issue #664) exist to keep a
  // composed `<manifest-name>__<toolName>` under the pattern above by
  // arithmetic, so nothing downstream needs a total-length check.
  it("bounds a composed plugin tool name below the pattern's ceiling", () => {
    const longest = namespaceToolName(
      "a".repeat(MAX_PLUGIN_NAME_LENGTH),
      "b".repeat(MAX_PLUGIN_TOOL_NAME_LENGTH),
    );
    expect(longest).toHaveLength(58);
    expect(TOOL_NAME_PATTERN.test(longest)).toBe(true);
  });
});

describe("MCP create/update schemas reject a name that slugifies to empty", () => {
  const createBase = {
    name: "!!!",
    url: "https://mcp.example.com",
    authType: "None" as const,
  };

  it("rejects on create", () => {
    expect(mcpCreateSchema.safeParse(createBase).success).toBe(false);
  });

  it("rejects on update", () => {
    expect(
      mcpUpdateSchema.safeParse({
        name: "!!!",
        url: "https://mcp.example.com",
        authType: "None" as const,
      }).success,
    ).toBe(false);
  });

  it("accepts an ordinary name", () => {
    expect(
      mcpCreateSchema.safeParse({ ...createBase, name: "My Server" }).success,
    ).toBe(true);
  });
});

describe("Skill Schema", () => {
  const base = {
    id: "skill-1",
    name: "my-skill",
    description: "A description that is at least twenty-four chars long.",
    body: "A skill body that is comfortably longer than the forty-eight character minimum requirement.",
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("accepts a workspace-scoped Skill", () => {
    const result = skillSchema.safeParse({ ...base, workspaceId: "ws-1" });
    expect(result.success).toBe(true);
  });

  it("accepts an org-scoped Skill", () => {
    const result = skillSchema.safeParse({ ...base, organizationId: "org-1" });
    expect(result.success).toBe(true);
  });

  it("rejects a Skill scoped to both an organization and a workspace", () => {
    const result = skillSchema.safeParse({
      ...base,
      organizationId: "org-1",
      workspaceId: "ws-1",
    });
    expect(result.success).toBe(false);
  });

  it("rejects a Skill scoped to neither", () => {
    const result = skillSchema.safeParse(base);
    expect(result.success).toBe(false);
  });

  it("rejects a non-kebab-case name", () => {
    const result = skillSchema.safeParse({
      ...base,
      workspaceId: "ws-1",
      name: "Not Kebab",
    });
    expect(result.success).toBe(false);
  });

  it("rejects a name a built-in command reserves, on create and rename", () => {
    expect(
      skillCreateSchema.safeParse({
        name: "compact",
        description: base.description,
        body: base.body,
        workspaceId: "ws-1",
      }).success,
    ).toBe(false);
    const update = { description: base.description, body: base.body };
    expect(
      skillUpdateSchema.safeParse({ ...update, name: "compact" }).success,
    ).toBe(false);
    expect(
      skillUpdateSchema.safeParse({ ...update, name: "compact-notes" }).success,
    ).toBe(true);
  });

  it("defaults model invocation on and accepts an argument hint", () => {
    const result = skillSchema.safeParse({
      ...base,
      workspaceId: "ws-1",
      argumentHint: "Describe the release note to write",
    });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.disableModelInvocation).toBe(false);
  });

  it("enforces the argument hint length in create and update payloads", () => {
    const hint = "x".repeat(121);

    expect(
      skillCreateSchema.safeParse({
        name: base.name,
        description: base.description,
        body: base.body,
        workspaceId: "ws-1",
        argumentHint: hint,
      }).success,
    ).toBe(false);
    expect(skillUpdateSchema.safeParse({ argumentHint: hint }).success).toBe(
      false,
    );
  });
});

describe("Workspace Schema", () => {
  it("should validate a valid workspace", () => {
    const validWorkspace = {
      id: "456",
      organizationId: "123",
      ownerId: "user-1",
      name: "Test Workspace",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = workspaceSchema.safeParse(validWorkspace);
    expect(result.success).toBe(true);
  });
});

describe("Workspace Create Schema", () => {
  // ADR-0008: ownerId is admin-assignable but optional (defaults to caller).
  it("accepts an optional ownerId", () => {
    const result = workspaceCreateSchema.safeParse({
      name: "Test Workspace",
      ownerId: "member-2",
    });
    expect(result.success).toBe(true);
  });

  it("is valid without an ownerId", () => {
    const result = workspaceCreateSchema.safeParse({
      name: "Test Workspace",
    });
    expect(result.success).toBe(true);
  });

  // The organization is a tenancy boundary, taken from the route rather than
  // the body. Pinned here so the field cannot drift back into the create
  // contract: a body that names one is a 400.
  it("rejects an organizationId supplied in the payload", () => {
    expect(
      workspaceCreateSchema.safeParse({
        name: "Test Workspace",
        organizationId: "org-2",
      }).success,
    ).toBe(false);
  });

  it("accepts Memory from the Provider created in the same request", () => {
    expect(
      workspaceCreateSchema.safeParse({
        name: "Test Workspace",
        provider: {
          name: "OpenAI",
          providerType: "OpenAI",
          apiKey: "sk-test",
          apiMode: "responses",
          searchSource: "native",
          modelIds: [{ id: "gpt-4o" }],
          memoryExtractionModelId: "gpt-4o",
        },
        memory: { source: "new" },
      }).success,
    ).toBe(true);
  });

  it("rejects Memory from a new Provider when the request creates none", () => {
    expect(
      workspaceCreateSchema.safeParse({
        name: "Test Workspace",
        memory: { source: "new" },
      }).success,
    ).toBe(false);
  });

  it("accepts Memory from one of the attached Shared Providers", () => {
    expect(
      workspaceCreateSchema.safeParse({
        name: "Test Workspace",
        sharedProviderIds: ["shared-1"],
        memory: { source: "shared", providerId: "shared-1" },
      }).success,
    ).toBe(true);
  });

  it("rejects Memory from a Shared Provider the request does not attach", () => {
    expect(
      workspaceCreateSchema.safeParse({
        name: "Test Workspace",
        sharedProviderIds: ["shared-1"],
        memory: { source: "shared", providerId: "shared-2" },
      }).success,
    ).toBe(false);
  });

  it("rejects an unknown Memory source", () => {
    expect(
      workspaceCreateSchema.safeParse({
        name: "Test Workspace",
        memory: { source: "workspace" },
      }).success,
    ).toBe(false);
  });
});

describe("Workspace Update Schema", () => {
  it("accepts dismissing the Memory note without changing other settings", () => {
    expect(
      workspaceUpdateSchema.safeParse({
        name: "Test Workspace",
        memoryNoteDismissed: true,
      }).success,
    ).toBe(true);
  });
});

describe("Invitation Create Schema", () => {
  // ADR-0008: invitation carries an optional Workspace name.
  it("accepts an optional workspaceName", () => {
    const result = invitationCreateSchema.safeParse({
      email: "user@example.com",
      workspaceName: "Contractor Sandbox",
    });
    expect(result.success).toBe(true);
  });

  it("is valid with just an email", () => {
    const result = invitationCreateSchema.safeParse({
      email: "user@example.com",
    });
    expect(result.success).toBe(true);
  });

  // Pins what `z.string().email()` accepted before the move to `z.email()`.
  it.each(["a.b+c@d.com", "USER@EXAMPLE.COM"])("accepts %s", (email) => {
    expect(invitationCreateSchema.safeParse({ email }).success).toBe(true);
  });

  it.each([
    "user@example",
    "user@example.c",
    "user@@example.com",
    "a..b@example.com",
    "user@example.com ",
    "ü@example.com",
    '"q"@example.com',
    "",
  ])("rejects %j", (email) => {
    expect(invitationCreateSchema.safeParse({ email }).success).toBe(false);
  });
});

describe("Agent Schema", () => {
  const { workspaceId: _, ...unscoped } = {
    id: "789",
    workspaceId: "456",
    providerId: "provider-123",
    name: "Test Agent",
    description: "A test agent",
    modelId: "gpt-4",
    toolSetIds: [],
    skillIds: [],
    subAgentIds: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const validAgent = { ...unscoped, workspaceId: "456" };

  it("should validate a valid agent", () => {
    expect(agentSchema.safeParse(validAgent).success).toBe(true);
  });

  it("defaults Web search off on create and leaves it alone on update", () => {
    const create = {
      name: "Bot",
      description: "A test agent",
      providerId: "provider-123",
      modelId: "gpt-4",
    };
    const created = agentCreateSchema.parse(create);
    expect(created.search).toBe(false);
    expect(agentCreateSchema.parse({ ...create, search: true }).search).toBe(
      true,
    );
    expect(agentUpdateSchema.parse(create)).not.toHaveProperty("search");
    expect(agentUpdateSchema.parse({ ...create, search: true }).search).toBe(
      true,
    );
  });

  it("should allow optional fields", () => {
    const result = agentSchema.safeParse({
      ...validAgent,
      instructions: "You are a helpful assistant",
      temperature: 0.7,
      maxSteps: 10,
    });
    expect(result.success).toBe(true);
  });

  it("no longer has an Input placeholder on reads or writes", () => {
    expect(agentSchema.shape).not.toHaveProperty("inputPlaceholder");
    expect(agentCreateSchema.shape).not.toHaveProperty("inputPlaceholder");
    expect(agentUpdateSchema.shape).not.toHaveProperty("inputPlaceholder");
    const write = {
      name: "Bot",
      description: "A test agent",
      providerId: "provider-123",
      modelId: "gpt-4",
    };
    expect(
      agentCreateSchema.safeParse({ ...write, inputPlaceholder: "Ask" })
        .success,
    ).toBe(false);
    expect(
      agentUpdateSchema.safeParse({ ...write, inputPlaceholder: "Ask" })
        .success,
    ).toBe(false);
  });

  it("accepts an org-scoped agent", () => {
    expect(
      agentSchema.safeParse({ ...unscoped, organizationId: "org-1" }).success,
    ).toBe(true);
  });

  it.each([
    [
      "both an organization and a workspace",
      { organizationId: "org-1", workspaceId: "456" },
    ],
    ["neither", {}],
  ])("rejects an agent scoped to %s", (_, scope) => {
    expect(agentSchema.safeParse({ ...unscoped, ...scope }).success).toBe(
      false,
    );
  });

  // A maxSteps below 1 reaches `stepCountIs(n)`, which compares `n` against a
  // step count that is never less than 1 — so it silently removes the ceiling
  // instead of tightening it. Reject it here rather than at the run.
  it.each([0, -1, 2.5])("should reject a maxSteps of %s", (maxSteps) => {
    const result = agentSchema.safeParse({ ...validAgent, maxSteps });
    expect(result.success).toBe(false);
  });
});

describe("Turn Submit Schema", () => {
  const userMessage = {
    id: "u1",
    role: "user",
    parts: [
      { type: "text", text: "What is this?" },
      { type: "file", mediaType: "image/png", url: "data:image/png;base64,AA" },
    ],
  };
  const baseSubmit = {
    trigger: "submit" as const,
    message: userMessage,
    parentId: null,
    agentId: "agent-1",
  };
  const { message: _, parentId: __, ...baseTurn } = baseSubmit;

  it("should accept a new message and the message it follows", () => {
    const result = turnSubmitSchema.safeParse({
      ...baseSubmit,
      parentId: "a1",
    });
    expect(result.success).toBe(true);
  });

  it("should accept a regenerate naming its reply", () => {
    const result = turnSubmitSchema.safeParse({
      ...baseTurn,
      trigger: "regenerate-message",
      messageId: "a1",
    });
    expect(result.success).toBe(true);
  });

  it("should accept answers to a reply's approvals, and only the answers", () => {
    const respond = {
      ...baseTurn,
      trigger: "respond-to-approvals",
      messageId: "a1",
      responses: [{ approvalId: "ap1", approved: true }],
    };
    expect(turnSubmitSchema.safeParse(respond).success).toBe(true);
    expect(
      turnSubmitSchema.safeParse({ ...respond, responses: [] }).success,
    ).toBe(false);
    // The server writes the reason; the client sends only the decision.
    expect(
      turnSubmitSchema.safeParse({
        ...respond,
        responses: [{ approvalId: "ap1", approved: false, reason: "No." }],
      }).success,
    ).toBe(false);
  });

  // The server owns the Transcript (ADR-0026): a client that still sends its
  // whole history is refused, not quietly half-honoured.
  it.each([
    ["on its own", baseTurn],
    ["beside a new message", baseSubmit],
  ])("should reject a body carrying messages %s", (_, body) => {
    const result = turnSubmitSchema.safeParse({ ...body, messages: [] });
    expect(result.success).toBe(false);
  });

  it("should require parentId to be stated, null for a Session's first message", () => {
    const { parentId: _, ...withoutParent } = baseSubmit;
    expect(turnSubmitSchema.safeParse(withoutParent).success).toBe(false);
  });

  it("refuses the removed per-message search flag", () => {
    expect(
      turnSubmitSchema.safeParse({ ...baseSubmit, search: true }).success,
    ).toBe(false);
  });

  // The incoming message is a trust boundary: an assistant message, a tool
  // part or metadata would plant content in the model's context that the
  // user never wrote.
  it.each([
    ["an assistant message", { ...userMessage, role: "assistant" }],
    [
      "a tool part",
      {
        ...userMessage,
        parts: [
          {
            type: "tool-loadSkill",
            toolCallId: "call-1",
            state: "output-available",
            input: {},
            output: {},
          },
        ],
      },
    ],
    ["metadata", { ...userMessage, metadata: { agentId: "a" } }],
  ])("should reject %s", (_, message) => {
    const result = turnSubmitSchema.safeParse({ ...baseSubmit, message });
    expect(result.success).toBe(false);
  });

  it("accepts a turn with no Agent, for a Session that already has one", () => {
    const { agentId: _, ...withoutAgent } = baseSubmit;
    expect(turnSubmitSchema.safeParse(withoutAgent).success).toBe(true);
  });

  it("refuses an empty Agent id", () => {
    expect(
      turnSubmitSchema.safeParse({ ...baseSubmit, agentId: "" }).success,
    ).toBe(false);
  });

  it("refuses a turn naming a Provider and model instead of an Agent", () => {
    const { agentId: _, ...withoutAgent } = baseSubmit;
    const result = turnSubmitSchema.safeParse({
      ...withoutAgent,
      providerId: "p1",
      modelId: "gpt-4",
    });
    expect(result.success).toBe(false);
  });

  it("refuses per-Session generation settings on a turn", () => {
    expect(
      turnSubmitSchema.safeParse({ ...baseSubmit, temperature: 0.7 }).success,
    ).toBe(false);
  });
});

describe("Provider Create Schema", () => {
  const baseProvider = {
    name: "Test Provider",
    providerType: "OpenAI" as const,
    apiKey: "sk-test",
    apiMode: "responses" as const,
    searchSource: SEARCH_SOURCE_NATIVE,
    modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
    memoryExtractionModelId: "gpt-4",
  };

  it.each(["searchSource", "apiMode"] as const)(
    "requires %s on create",
    (field) => {
      const { [field]: _, ...without } = baseProvider;
      expect(providerCreateSchema.safeParse(without).success).toBe(false);
    },
  );

  it("preserves searchSource when explicitly set to none", () => {
    const result = providerCreateSchema.safeParse({
      ...baseProvider,
      searchSource: SEARCH_SOURCE_NONE,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.searchSource).toBe(SEARCH_SOURCE_NONE);
    }
  });

  it("accepts ${SESSION_ID} and a bare $ in a header value", () => {
    expect(
      providerCreateSchema.safeParse({
        ...baseProvider,
        headers: {
          "x-session": "sess-${SESSION_ID}-${SESSION_ID}",
          "x-price": "costs $5",
        },
      }).success,
    ).toBe(true);
  });

  it.each(["create", "update"] as const)(
    "rejects an unknown placeholder in a header value on %s",
    (variant) => {
      const schema =
        variant === "create" ? providerCreateSchema : providerUpdateSchema;
      for (const value of [
        "sess-${AGENT_SESSION_ID}",
        "sess-${}",
        "sess-${SESSION_ID",
      ]) {
        expect(
          schema.safeParse({
            ...baseProvider,
            headers: { "x-session": value },
          }).success,
        ).toBe(false);
      }
    },
  );

  it("leaves header names alone when validating placeholders", () => {
    // Only values are substituted, so a name carrying a dollar sign is sent
    // as written rather than rejected as a placeholder.
    expect(
      providerCreateSchema.safeParse({
        ...baseProvider,
        headers: { "${SESSION_ID}": "plain" },
      }).success,
    ).toBe(true);
  });

  it("accepts securityGuardrails when omitted or null", () => {
    expect(providerCreateSchema.safeParse(baseProvider).success).toBe(true);
    expect(
      providerCreateSchema.safeParse({
        ...baseProvider,
        securityGuardrails: null,
      }).success,
    ).toBe(true);
  });

  it("accepts securityGuardrails up to 8000 chars and rejects beyond", () => {
    expect(
      providerCreateSchema.safeParse({
        ...baseProvider,
        securityGuardrails: "a".repeat(8000),
      }).success,
    ).toBe(true);
    expect(
      providerCreateSchema.safeParse({
        ...baseProvider,
        securityGuardrails: "a".repeat(8001),
      }).success,
    ).toBe(false);
  });

  it("round-trips a backend id through searchSource on create and update", () => {
    // Free text, deliberately unvalidated against the plugin registry — the
    // valid set is whichever plugins the deployment loaded (ADR-0014).
    const created = providerCreateSchema.safeParse({
      ...baseProvider,
      searchSource: "acme.searx",
    });
    expect(created.success).toBe(true);
    if (created.success) {
      expect(created.data.searchSource).toBe("acme.searx");
    }

    const cleared = providerUpdateSchema.safeParse({
      ...baseProvider,
      searchSource: SEARCH_SOURCE_NONE,
    });
    expect(cleared.success).toBe(true);
    if (cleared.success) {
      expect(cleared.data.searchSource).toBe(SEARCH_SOURCE_NONE);
    }
  });

  it("bounds searchSource and rejects the empty string", () => {
    // The column holds one representation of "no search": SEARCH_SOURCE_NONE,
    // never `""`.
    expect(
      providerCreateSchema.safeParse({
        ...baseProvider,
        searchSource: "",
      }).success,
    ).toBe(false);

    // Bounded because the value is free text that reaches a log line on every
    // searching turn; 200 is far above a namespaced plugin id.
    expect(
      providerCreateSchema.safeParse({
        ...baseProvider,
        searchSource: "x".repeat(200),
      }).success,
    ).toBe(true);
    expect(
      providerCreateSchema.safeParse({
        ...baseProvider,
        searchSource: "x".repeat(201),
      }).success,
    ).toBe(false);
  });

  // The pre-collapse `nativeSearchEnabled` / `webBackend` pair is gone from the
  // request shape entirely; a body still carrying either is a 400.
});

describe("Provider Test Schema", () => {
  const baseTest = {
    providerType: "OpenAI" as const,
    apiKey: "sk-test",
    apiMode: "responses" as const,
    modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
    modelId: "gpt-4",
  };

  it("requires the model being tested", () => {
    const { modelId: _, ...without } = baseTest;
    expect(providerTestSchema.safeParse(without).success).toBe(false);
    expect(
      providerTestSchema.safeParse({ ...baseTest, modelId: "" }).success,
    ).toBe(false);
  });

  it("does not demand the save-only settings a half-filled form lacks", () => {
    // Name, Web search and the memory/embedding models are not read by
    // the probe, so requiring them would make a form that is not yet savable
    // untestable — exactly when a test is most useful.
    expect(providerTestSchema.safeParse(baseTest).success).toBe(true);
  });

  it("keeps the create rules for every field the probe opens with", () => {
    for (const field of ["providerType", "apiKey", "apiMode"] as const) {
      const { [field]: _, ...without } = baseTest;
      expect(providerTestSchema.safeParse(without).success).toBe(false);
    }
    // A provider test still needs the model list the tested id resolves against.
    const { modelIds: _, ...withoutModelIds } = baseTest;
    expect(providerTestSchema.safeParse(withoutModelIds).success).toBe(false);
    // Name is optional, but a supplied one is held to the same length rule.
    expect(
      providerTestSchema.safeParse({ ...baseTest, name: "AB" }).success,
    ).toBe(false);
    // The picked header field keeps the create rule too.
    expect(
      providerTestSchema.safeParse({
        ...baseTest,
        headers: { "x-session": "sess-${SESSION_ID}" },
      }).success,
    ).toBe(true);
  });

  it("rejects an unknown key and a scope the body must not choose", () => {
    expect(
      providerTestSchema.safeParse({ ...baseTest, workspaceId: "ws-1" })
        .success,
    ).toBe(false);
    // A save-only field is not part of a test's request.
    expect(
      providerTestSchema.safeParse({
        ...baseTest,
        memoryExtractionModelId: "gpt-4",
      }).success,
    ).toBe(false);
  });

  it("defaults a test to the chat model kind", () => {
    const parsed = providerTestSchema.parse(baseTest);
    expect(parsed.kind).toBe("chat");
  });

  it("tests an embedding model without the Provider's model list", () => {
    const embedding = {
      providerType: "OpenAI" as const,
      apiKey: "sk-test",
      apiMode: "responses" as const,
      kind: "embedding" as const,
      modelId: "text-embedding-3-small",
    };
    expect(providerTestSchema.safeParse(embedding).success).toBe(true);
    // The id under test is still required.
    expect(
      providerTestSchema.safeParse({ ...embedding, modelId: "" }).success,
    ).toBe(false);
  });

  it("accepts each failure class on a failed result", () => {
    for (const failureClass of [
      "api-key-rejected",
      "model-not-available",
      "api-mode-wrong",
      "base-url-unreachable",
      "rate-limited",
      "embeddings-unsupported",
      "unknown",
    ]) {
      expect(
        providerTestResponseSchema.safeParse({
          success: false,
          modelId: "gpt-4",
          failureClass,
          message: "vendor said no",
          sessionIdSubstituted: false,
        }).success,
      ).toBe(true);
    }
  });

  it("accepts a successful result with no failure fields", () => {
    expect(
      providerTestResponseSchema.safeParse({
        success: true,
        modelId: "gpt-4",
        sessionIdSubstituted: true,
      }).success,
    ).toBe(true);
  });

  it("reports the dimensions an embedding test returned", () => {
    expect(
      providerTestResponseSchema.safeParse({
        success: true,
        modelId: "text-embedding-3-small",
        sessionIdSubstituted: false,
        dimensions: 1536,
      }).success,
    ).toBe(true);
  });
});

describe("Bedrock region rule on Provider requests", () => {
  const apiKey = "sk-test";
  const apiMode = "responses" as const;
  const modelIds = [
    { id: "amazon.nova-lite-v1:0", passthroughFileTypes: [] as string[] },
  ];
  const regionlessBedrock = {
    name: "Bedrock",
    providerType: "Bedrock",
    apiKey,
    apiMode,
    searchSource: "none",
    modelIds,
    memoryExtractionModelId: modelIds[0].id,
  };

  // The test request takes only the fields that open the connection.
  const {
    name: _name,
    searchSource: _searchSource,
    memoryExtractionModelId: _memoryExtractionModelId,
    ...regionlessBedrockTest
  } = regionlessBedrock;

  // Each schema differs in which save-only fields it takes, so each case pairs
  // a payload that would otherwise parse with its parser.
  const cases: Array<
    [
      string,
      (input: unknown) => { success: boolean; error?: z.ZodError },
      Record<string, unknown>,
    ]
  > = [
    [
      "create",
      (input) => providerCreateSchema.safeParse(input),
      { ...regionlessBedrock },
    ],
    [
      "update",
      (input) => providerUpdateSchema.safeParse(input),
      { ...regionlessBedrock },
    ],
    [
      "test",
      (input) => providerTestSchema.safeParse(input),
      { ...regionlessBedrockTest, modelId: modelIds[0].id },
    ],
  ];

  it.each(cases)(
    "rejects a %s request for a Bedrock Provider with no region",
    (_, parse, payload) => {
      const result = parse(payload);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(
          result.error?.issues.map((issue) => issue.path.join(".")),
        ).toContain("region");
      }
    },
  );

  it.each(cases)(
    "accepts the same %s request once it carries a region",
    (_, parse, payload) => {
      expect(parse({ ...payload, region: "us-east-1" }).success).toBe(true);
    },
  );

  describe.each(cases)("%s Provider capability rules", (_, parse, payload) => {
    const openAI = { ...payload, providerType: "OpenAI" };

    it.each([
      [
        "embeddingModelId",
        { providerType: "Anthropic", embeddingModelId: "embed-v1" },
      ],
      ["extraBody", { extraBody: {} }],
      ["region", { region: "us-east-1" }],
      [
        "baseUrl",
        {
          providerType: "Bedrock",
          region: "us-east-1",
          apiKey: "",
          baseUrl: "https://proxy.example",
        },
      ],
      [
        "searchSource",
        {
          providerType: "Bedrock",
          region: "us-east-1",
          searchSource: "native",
        },
      ],
      ["searchSource", { apiMode: "chat", searchSource: "native" }],
      ["apiMode", { providerType: "Google", apiMode: "chat" }],
      ["organization", { providerType: "Google", organization: "org-1" }],
      ["project", { providerType: "Google", project: "proj-1" }],
      ["apiKey", { apiKey: undefined }],
      ["apiKey", { apiKey: " " }],
    ] as const)("rejects an invalid %s", (field, settings) => {
      const result = parse({ ...openAI, ...settings });
      expect(result.error?.issues.map((issue) => issue.path)).toContainEqual([
        field,
      ]);
    });

    it.each([
      {
        providerType: "Bedrock",
        region: "us-east-1",
        baseUrl: "https://proxy.example",
      },
      {
        providerType: "OpenRouter",
        extraBody: { custom: true },
        searchSource: "native",
      },
      {
        apiMode: "chat",
        organization: "org-1",
        project: "proj-1",
        searchSource: "none",
      },
      {
        providerType: "Anthropic",
        embeddingModelId: null,
        searchSource: "native",
      },
    ])("accepts supported settings %j", (settings) => {
      expect(parse({ ...openAI, ...settings }).success).toBe(true);
    });
  });

  describe.each([
    [
      "create",
      providerCreateSchema,
      providerCreateSchemaFor,
      { ...regionlessBedrock, region: "us-east-1" },
    ],
    [
      "update",
      providerUpdateSchema,
      providerCreateSchemaFor,
      { ...regionlessBedrock, region: "us-east-1" },
    ],
    [
      "test",
      providerTestSchema,
      providerTestSchemaFor,
      {
        ...regionlessBedrockTest,
        region: "us-east-1",
        modelId: modelIds[0].id,
      },
    ],
  ] as const)(
    "%s Bedrock ambient credential rule",
    (_, defaultSchema, ambientSchemaFor, payload) => {
      it.each([undefined, "", "   "])(
        "rejects a blank API key %j when ambient credentials are not enabled",
        (apiKey) => {
          const result = defaultSchema.safeParse({ ...payload, apiKey });
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(
              result.error.issues.map((issue) => issue.path.join(".")),
            ).toContain("apiKey");
          }
        },
      );

      it.each([undefined, "", "   "])(
        "accepts a blank API key %j when ambient credentials are enabled",
        (apiKey) => {
          expect(
            ambientSchemaFor({
              allowBedrockAmbientCredentials: true,
            }).safeParse({ ...payload, apiKey }).success,
          ).toBe(true);
        },
      );

      it("still requires a key for a custom Base URL when ambient credentials are enabled", () => {
        const result = ambientSchemaFor({
          allowBedrockAmbientCredentials: true,
        }).safeParse({
          ...payload,
          apiKey: "",
          baseUrl: "https://proxy.example",
        });
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(
            result.error.issues.map((issue) => issue.path.join(".")),
          ).toContain("baseUrl");
        }
      });
    },
  );

  it.each(cases)(
    "accepts a non-Bedrock %s request with no region",
    (_, parse, payload) => {
      expect(parse({ ...payload, providerType: "OpenAI" }).success).toBe(true);
    },
  );

  it("strips unsupported provider settings consistently for requests and DB updates", () => {
    const rich = {
      apiKey: "",
      region: "us-east-1",
      baseUrl: "https://proxy.example",
      extraBody: { foo: "bar" },
      organization: "org-1",
      project: "proj-1",
      apiMode: "chat" as const,
      embeddingModelId: "embed-1",
    };

    expect(
      stripUnsupportedProviderFields(
        { ...rich, providerType: "Anthropic" },
        null,
      ),
    ).toEqual({
      region: null,
      baseUrl: "https://proxy.example",
      extraBody: null,
      organization: null,
      project: null,
      apiMode: "responses",
      embeddingModelId: null,
    });

    expect(
      stripUnsupportedProviderFields(
        { ...rich, providerType: "Bedrock" },
        undefined,
      ),
    ).toEqual({
      region: "us-east-1",
      baseUrl: undefined,
      extraBody: undefined,
      organization: undefined,
      project: undefined,
      apiMode: "responses",
      embeddingModelId: "embed-1",
    });

    expect(
      stripUnsupportedProviderFields(
        { ...rich, providerType: "OpenRouter" },
        undefined,
      ),
    ).toEqual({
      region: undefined,
      baseUrl: "https://proxy.example",
      extraBody: { foo: "bar" },
      organization: undefined,
      project: undefined,
      apiMode: "responses",
      embeddingModelId: "embed-1",
    });

    expect(
      stripUnsupportedProviderFields({ ...rich, providerType: "OpenAI" }, null),
    ).toEqual({
      region: null,
      baseUrl: "https://proxy.example",
      extraBody: null,
      organization: "org-1",
      project: "proj-1",
      apiMode: "chat",
      embeddingModelId: "embed-1",
    });
  });

  it.each(cases)(
    "still rejects an unknown key on a %s request",
    (_, parse, payload) => {
      expect(
        parse({ ...payload, region: "us-east-1", nope: true }).success,
      ).toBe(false);
    },
  );

  it.each(cases)(
    "rejects the removed embeddingDimensions setting on a %s request",
    (_, parse, payload) => {
      const result = parse({
        ...payload,
        region: "us-east-1",
        embeddingDimensions: 1536,
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues).toContainEqual(
        expect.objectContaining({
          code: "unrecognized_keys",
          keys: ["embeddingDimensions"],
        }),
      );
    },
  );

  it.each([
    "us-east-1",
    "us-gov-west-1",
    "us-gov-east-1",
    "us-iso-east-1",
    "us-isob-east-1",
    "eusc-de-east-1",
    "ap-southeast-2",
    "cn-north-1",
  ])("accepts the AWS region %s", (region) => {
    expect(
      providerCreateSchema.safeParse({ ...regionlessBedrock, region }).success,
    ).toBe(true);
  });

  it.each(["", "us-east", "US-EAST-1", "us_east_1"])(
    "rejects the malformed region %j",
    (region) => {
      expect(
        providerCreateSchema.safeParse({ ...regionlessBedrock, region })
          .success,
      ).toBe(false);
    },
  );
});

describe("Provider Schema", () => {
  const { organizationId: _, ...unscoped } = {
    id: "prov-1",
    organizationId: "org-1",
    name: "Test Provider",
    providerType: "OpenAI" as const,
    apiKey: "sk-test",
    apiMode: "responses" as const,
    searchSource: SEARCH_SOURCE_NATIVE,
    modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
    memoryExtractionModelId: "gpt-4",
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("requires an organizationId and has no workspaceId field", () => {
    expect(providerSchema.safeParse(unscoped).success).toBe(false);
    expect(
      providerSchema.safeParse({ ...unscoped, organizationId: "org-1" })
        .success,
    ).toBe(true);
    expect(Object.keys(providerSchema.shape)).not.toContain("workspaceId");
  });

  it("accepts a Provider name up to 80 characters and refuses 81", () => {
    expect(
      providerCreateSchema.safeParse({
        name: "A".repeat(80),
        providerType: "OpenAI",
        apiKey: "sk-test",
        apiMode: "responses",
        searchSource: SEARCH_SOURCE_NATIVE,
        modelIds: [{ id: "gpt-4" }],
        memoryExtractionModelId: "gpt-4",
      }).success,
    ).toBe(true);
    expect(
      providerCreateSchema.safeParse({
        name: "A".repeat(81),
        providerType: "OpenAI",
        apiKey: "sk-test",
        apiMode: "responses",
        searchSource: SEARCH_SOURCE_NATIVE,
        modelIds: [{ id: "gpt-4" }],
        memoryExtractionModelId: "gpt-4",
      }).success,
    ).toBe(false);
  });

  it("requires a region for a Bedrock provider", () => {
    const bedrock = {
      ...unscoped,
      organizationId: "org-1",
      providerType: "Bedrock" as const,
    };
    expect(providerSchema.safeParse(bedrock).success).toBe(false);
    expect(
      providerSchema.safeParse({ ...bedrock, region: "us-east-1" }).success,
    ).toBe(true);
  });
});

describe("Scoped response schemas", () => {
  const provider = {
    id: "prov-1",
    organizationId: "org-1",
    name: "Test Provider",
    providerType: "OpenAI" as const,
    region: null,
    baseUrl: null,
    headers: null,
    extraBody: null,
    organization: null,
    project: null,
    apiMode: "responses" as const,
    searchSource: "native",
    securityGuardrails: null,
    modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
    memoryExtractionModelId: "gpt-4",
    embeddingModelId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("requires a scope on a Provider response", () => {
    expect(
      providerResponseSchema.safeParse({
        ...provider,
        apiKeySet: { configured: false },
        headersSet: { configured: false },
      }).success,
    ).toBe(false);
    expect(
      providerResponseSchema.safeParse({
        ...provider,
        scope: "organization",
        apiKeySet: { configured: false },
        headersSet: { configured: false },
      }).success,
    ).toBe(true);
  });

  it("accepts a redacted and a revealed Provider under the same schema", () => {
    const redacted = {
      ...provider,
      scope: "organization",
      apiKeySet: { configured: true },
      headersSet: { configured: false },
    };
    const revealed = {
      ...redacted,
      apiKey: "sk-test",
      headers: { Authorization: "Bearer token" },
    };
    expect(providerResponseSchema.safeParse(redacted).success).toBe(true);
    expect(providerResponseSchema.safeParse(revealed).success).toBe(true);
  });

  it("requires the presence indicators, not just the optional values", () => {
    expect(
      providerResponseSchema.safeParse({ ...provider, scope: "organization" })
        .success,
    ).toBe(false);
    expect(Object.keys(providerResponseSchema.shape)).not.toContain(
      "workspaceId",
    );
  });

  it("describes an MCP response with its scope and without minted secrets", () => {
    const mcp = {
      id: "mcp-1",
      organizationId: null,
      workspaceId: "ws-1",
      name: "Rovo",
      slug: "rovo",
      url: "https://mcp.example.com",
      authType: "OAuth" as const,
      oauthClientId: "client",
      oauthRequestedScope: "read",
      oauthAuthorized: true,
      scope: "workspace" as const,
      bearerTokenSet: { configured: false },
      headersSet: { configured: false },
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(mcpResponseSchema.safeParse(mcp).success).toBe(true);
    expect(Object.keys(mcpResponseSchema.shape)).not.toContain(
      "oauthClientSecret",
    );
    expect(Object.keys(mcpResponseSchema.shape)).not.toContain(
      "oauthAccessToken",
    );
  });

  it("requires a scope on Agent and Skill responses", () => {
    const agent = {
      id: "agent-1",
      organizationId: "org-1",
      providerId: "prov-1",
      name: "Agent",
      description: "An agent",
      modelId: "gpt-4",
      toolSetIds: [],
      skillIds: [],
      subAgentIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(agentResponseSchema.safeParse(agent).success).toBe(false);
    expect(
      agentResponseSchema.safeParse({ ...agent, scope: "organization" })
        .success,
    ).toBe(true);

    const skill = {
      id: "skill-1",
      workspaceId: "ws-1",
      name: "my-skill",
      description: "A skill",
      body: "Instructions",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(skillResponseSchema.safeParse(skill).success).toBe(false);
    expect(
      skillResponseSchema.safeParse({ ...skill, scope: "workspace" }).success,
    ).toBe(true);
  });
});

describe("providerHasNativeSearch", () => {
  // The whole capability table, both API modes, because the backend's injection
  // gate and the frontend's toggle visibility both hang off this one function.
  const cases: Array<
    [Provider["providerType"], "chat" | "responses", boolean]
  > = [
    ["Anthropic", "chat", true],
    ["Anthropic", "responses", true],
    ["Google", "chat", true],
    ["Google", "responses", true],
    ["OpenRouter", "chat", true],
    ["OpenRouter", "responses", true],
    // OpenAI's native search lives on the Responses API only, so an
    // OpenAI-compatible chat endpoint (vLLM, llama.cpp) has none.
    ["OpenAI", "chat", false],
    ["OpenAI", "responses", true],
    ["Bedrock", "chat", false],
    ["Bedrock", "responses", false],
  ];

  it.each(cases)("%s on the %s API → %s", (providerType, apiMode, expected) => {
    expect(providerHasNativeSearch({ providerType, apiMode })).toBe(expected);
  });

  it("treats an unknown provider type as having no native search", () => {
    expect(
      providerHasNativeSearch({
        providerType: "Fictional" as Provider["providerType"],
        apiMode: "responses",
      }),
    ).toBe(false);
  });
});

describe("isPresentableUrl", () => {
  // Both consumers are downstream of this: the backend drops an unpresentable
  // `web_search` result before the model sees it, and the frontend re-checks
  // before the URL becomes an `href`. The rejection cases are the point.
  it("accepts http and https only", () => {
    expect(isPresentableUrl("http://example.com/")).toBe(true);
    expect(isPresentableUrl("https://example.com/")).toBe(true);
  });

  it("rejects other schemes, non-URLs, and non-strings", () => {
    expect(isPresentableUrl("javascript:alert(1)")).toBe(false);
    expect(isPresentableUrl("data:text/html,<script>alert(1)</script>")).toBe(
      false,
    );
    expect(isPresentableUrl("file:///etc/passwd")).toBe(false);
    expect(isPresentableUrl("not a url")).toBe(false);
    expect(isPresentableUrl("")).toBe(false);
    expect(isPresentableUrl(undefined)).toBe(false);
    expect(isPresentableUrl(null)).toBe(false);
    expect(isPresentableUrl(42)).toBe(false);
  });

  // Case-insensitive by way of `new URL`, which normalises the scheme — so
  // `JavaScript:` is not a bypass.
  it("is not fooled by scheme casing", () => {
    expect(isPresentableUrl("HTTPS://example.com/")).toBe(true);
    expect(isPresentableUrl("JavaScript:alert(1)")).toBe(false);
  });
});

describe("Provider modelIds (per-model config)", () => {
  const base = {
    name: "Test Provider",
    providerType: "OpenAI" as const,
    apiKey: "sk-test",
    apiMode: "responses" as const,
    searchSource: SEARCH_SOURCE_NATIVE,
    memoryExtractionModelId: "gpt-4",
  };

  it("rejects a bare string[] model list", () => {
    expect(
      providerCreateSchema.safeParse({
        ...base,
        modelIds: ["gpt-4", "gpt-4o"],
      }).success,
    ).toBe(false);
  });

  it("accepts per-model objects and defaults passthroughFileTypes to []", () => {
    const result = providerCreateSchema.safeParse({
      ...base,
      modelIds: [
        { id: "gpt-4o" },
        { id: "qwen-vl", passthroughFileTypes: ["image/*"] },
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.modelIds).toEqual([
        { id: "gpt-4o", passthroughFileTypes: [] },
        { id: "qwen-vl", passthroughFileTypes: ["image/*"] },
      ]);
    }
  });

  it("requires at least one model", () => {
    expect(
      providerCreateSchema.safeParse({ ...base, modelIds: [] }).success,
    ).toBe(false);
  });

  it("accepts a per-model maxExtractedTextChars override", () => {
    const result = providerCreateSchema.safeParse({
      ...base,
      modelIds: [{ id: "qwen", maxExtractedTextChars: 20000 }],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.modelIds[0].maxExtractedTextChars).toBe(20000);
    }
  });

  it("leaves maxExtractedTextChars undefined when not declared", () => {
    const result = providerCreateSchema.safeParse({
      ...base,
      modelIds: [{ id: "qwen" }],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.modelIds[0].maxExtractedTextChars).toBeUndefined();
    }
  });

  it("rejects a non-positive or fractional maxExtractedTextChars", () => {
    for (const value of [0, -1, 1.5]) {
      expect(
        providerCreateSchema.safeParse({
          ...base,
          modelIds: [{ id: "qwen", maxExtractedTextChars: value }],
        }).success,
      ).toBe(false);
    }
  });

  it("accepts a per-model maxOutputTokens override", () => {
    const result = providerCreateSchema.safeParse({
      ...base,
      modelIds: [{ id: "qwen", maxOutputTokens: 64000 }],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.modelIds[0].maxOutputTokens).toBe(64000);
    }
  });

  // Optional on BOTH paths for the same reason the window is: a Provider saved
  // untouched through the update schema must not become a 400.
  it.each([
    ["create", providerCreateSchema],
    ["update", providerUpdateSchema],
  ])(
    "leaves maxOutputTokens undefined on %s when not declared",
    (_, schema) => {
      const result = schema.safeParse({ ...base, modelIds: [{ id: "qwen" }] });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.modelIds).toHaveLength(1);
        expect(result.data.modelIds[0].maxOutputTokens).toBeUndefined();
      }
    },
  );

  it("rejects a non-positive or fractional maxOutputTokens", () => {
    for (const value of [0, -1, 1.5]) {
      expect(
        providerCreateSchema.safeParse({
          ...base,
          modelIds: [{ id: "qwen", maxOutputTokens: value }],
        }).success,
        `maxOutputTokens ${value} should be rejected`,
      ).toBe(false);
    }
  });

  // No upper bound, unlike the Context window: the ceiling that matters is the
  // model's own, Platypus cannot know it, and a value above it is the vendor's
  // to reject.
  it("accepts a maxOutputTokens far above any published ceiling", () => {
    expect(
      providerCreateSchema.safeParse({
        ...base,
        modelIds: [{ id: "qwen", maxOutputTokens: 10_000_000 }],
      }).success,
    ).toBe(true);
  });

  it("accepts a declared contextWindow", () => {
    const result = providerCreateSchema.safeParse({
      ...base,
      modelIds: [{ id: "qwen", contextWindow: 128000 }],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.modelIds[0].contextWindow).toBe(128000);
    }
  });

  // Optional on BOTH paths, and deliberately so: a Provider configured before
  // the field existed is edited through the update schema, and a
  // create-vs-update divergence would make saving it untouched a 400.
  it.each([
    ["create", providerCreateSchema],
    ["update", providerUpdateSchema],
  ])("leaves contextWindow undefined on %s when not declared", (_, schema) => {
    const result = schema.safeParse({ ...base, modelIds: [{ id: "qwen" }] });
    expect(result.success).toBe(true);
    if (result.success) {
      // Asserted, not optional-chained: a schema that dropped `modelIds`
      // entirely would satisfy an `undefined` expectation vacuously.
      expect(result.data.modelIds).toHaveLength(1);
      expect(result.data.modelIds[0].contextWindow).toBeUndefined();
    }
  });

  it("rejects a contextWindow that is zero, negative, fractional or out of bounds", () => {
    // 128 is the case the floor exists for: an Org Admin typing the number of
    // thousands. Silently accepting it would cripple every reading taken
    // against it rather than fail where the mistake was made.
    for (const value of [0, -1, 1.5, 128, 999, 10_000_001]) {
      expect(
        providerCreateSchema.safeParse({
          ...base,
          modelIds: [{ id: "qwen", contextWindow: value }],
        }).success,
        `contextWindow ${value} should be rejected`,
      ).toBe(false);
    }
  });

  it("accepts the exact bounds", () => {
    for (const value of [CONTEXT_WINDOW_MIN, CONTEXT_WINDOW_MAX]) {
      expect(
        providerCreateSchema.safeParse({
          ...base,
          modelIds: [{ id: "qwen", contextWindow: value }],
        }).success,
        `contextWindow ${value} should be accepted`,
      ).toBe(true);
    }
  });

  it("keeps the alias namespace rule unaffected by a declared contextWindow", () => {
    // The window rides on the same entry as the alias (ADR-0017), so a repoint
    // moves it — but it is not part of what makes two entries clash.
    const aliased = providerCreateSchema.safeParse({
      ...base,
      modelIds: [{ id: "qwen", alias: "flagship", contextWindow: 200000 }],
    });
    expect(aliased.success).toBe(true);
    if (aliased.success) {
      expect(aliased.data.modelIds[0]).toMatchObject({
        alias: "flagship",
        contextWindow: 200000,
      });
    }

    expect(
      providerCreateSchema.safeParse({
        ...base,
        modelIds: [
          { id: "qwen", alias: "flagship", contextWindow: 200000 },
          { id: "qwen-2", alias: "FLAGSHIP", contextWindow: 8000 },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("Organization identityContext", () => {
  it("accepts an organization when identityContext is omitted or null", () => {
    const base = {
      id: "org-1",
      name: "Acme Org",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(organizationSchema.safeParse(base).success).toBe(true);
    expect(
      organizationSchema.safeParse({ ...base, identityContext: null }).success,
    ).toBe(true);
  });

  it("rejects identityContext beyond 4000 chars on the update schema", () => {
    expect(
      organizationUpdateSchema.safeParse({
        name: "Acme Org",
        identityContext: "a".repeat(4000),
      }).success,
    ).toBe(true);
    expect(
      organizationUpdateSchema.safeParse({
        name: "Acme Org",
        identityContext: "a".repeat(4001),
      }).success,
    ).toBe(false);
  });

  it("requires identityContext on the update schema", () => {
    expect(
      organizationUpdateSchema.safeParse({ name: "Acme Org" }).success,
    ).toBe(false);
    expect(
      organizationUpdateSchema.safeParse({
        name: "Acme Org",
        identityContext: null,
      }).success,
    ).toBe(true);
  });
});

describe("kanbanBoardUpdateSchema", () => {
  const board = {
    name: "Board",
    description: null,
    labels: [{ id: "label-1", name: "Bug", color: "#ef4444" }],
  };

  it("accepts every editable field", () => {
    expect(kanbanBoardUpdateSchema.safeParse(board).success).toBe(true);
  });

  it.each(["name", "description", "labels"])(
    "requires %s, so a partial replacement is rejected",
    (key) => {
      const partial: Record<string, unknown> = { ...board };
      delete partial[key];

      expect(kanbanBoardUpdateSchema.safeParse(partial).success).toBe(false);
    },
  );
});

describe("kanbanCard due date", () => {
  it.each([
    ["an ISO 8601 calendar date", "2026-12-10"],
    ["an ISO 8601 datetime", "2026-12-10T09:00:00.000Z"],
    ["an ISO 8601 datetime with an offset", "2026-12-10T09:00:00+01:00"],
    ["null, which clears it", null],
  ])("accepts %s on create and update", (_, dueDate) => {
    expect(
      kanbanCardCreateSchema.safeParse({ title: "Card", dueDate }).success,
    ).toBe(true);
    expect(kanbanCardUpdateSchema.safeParse({ dueDate }).success).toBe(true);
  });

  it.each([
    ["free text", "next tuesday"],
    ["an empty string", ""],
    ["an impossible date", "2026-02-31"],
    ["a datetime without an offset", "2026-12-10T09:00:00"],
  ])("rejects %s on create and update", (_, dueDate) => {
    expect(
      kanbanCardCreateSchema.safeParse({ title: "Card", dueDate }).success,
    ).toBe(false);
    expect(kanbanCardUpdateSchema.safeParse({ dueDate }).success).toBe(false);
  });

  it("leaves the due date alone when an update omits it", () => {
    expect(kanbanCardUpdateSchema.parse({ title: "Renamed" })).toEqual({
      title: "Renamed",
    });
  });
});

describe("sandboxEnvSchema", () => {
  it("accepts an empty map", () => {
    expect(sandboxEnvSchema.safeParse({}).success).toBe(true);
  });

  it("accepts valid POSIX keys and string values", () => {
    const ok = sandboxEnvSchema.safeParse({
      OPENAI_API_KEY: "sk-x",
      _LEADING_UNDERSCORE: "ok",
      NODE_ENV: "production",
    });
    expect(ok.success).toBe(true);
  });

  it("rejects keys starting with a digit", () => {
    expect(sandboxEnvSchema.safeParse({ "1FOO": "x" }).success).toBe(false);
  });

  it("rejects keys with hyphens or dots", () => {
    expect(sandboxEnvSchema.safeParse({ "FOO-BAR": "x" }).success).toBe(false);
    expect(sandboxEnvSchema.safeParse({ "foo.bar": "x" }).success).toBe(false);
  });

  it("rejects empty keys", () => {
    expect(sandboxEnvSchema.safeParse({ "": "x" }).success).toBe(false);
  });

  it("rejects values larger than the per-value byte cap", () => {
    const oversize = "a".repeat(SANDBOX_ENV_MAX_VALUE_BYTES + 1);
    expect(sandboxEnvSchema.safeParse({ FOO: oversize }).success).toBe(false);
  });

  it("accepts values at the per-value byte cap", () => {
    const atCap = "a".repeat(SANDBOX_ENV_MAX_VALUE_BYTES);
    expect(sandboxEnvSchema.safeParse({ FOO: atCap }).success).toBe(true);
  });

  it("rejects more than the max entry count", () => {
    const tooMany: Record<string, string> = {};
    for (let i = 0; i <= SANDBOX_ENV_MAX_ENTRIES; i++) tooMany[`K${i}`] = "v";
    expect(sandboxEnvSchema.safeParse(tooMany).success).toBe(false);
  });
});

describe("classifyFile", () => {
  const passthroughFileTypes = ["image/*"];

  it("prioritizes native passthrough media types", () => {
    expect(
      classifyFile(
        { mediaType: "image/png", filename: "image.png" },
        passthroughFileTypes,
        true,
      ),
    ).toBe("passthrough");
  });

  it("classifies text-like files when content is not binary", () => {
    expect(
      classifyFile(
        { mediaType: "application/octet-stream", filename: "notes.md" },
        passthroughFileTypes,
      ),
    ).toBe("text");
  });

  it("rejects binary content even when the extension is text-like", () => {
    expect(
      classifyFile(
        { mediaType: "application/octet-stream", filename: "notes.md" },
        passthroughFileTypes,
        true,
      ),
    ).toBe("reject");
  });

  it("marks a non-native PDF for extraction", () => {
    expect(
      classifyFile(
        { mediaType: "application/pdf", filename: "report.pdf" },
        passthroughFileTypes,
      ),
    ).toBe("extract");
  });

  it("marks a non-native DOCX for extraction", () => {
    expect(
      classifyFile(
        {
          mediaType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          filename: "spec.docx",
        },
        passthroughFileTypes,
      ),
    ).toBe("extract");
  });

  it("still rejects binary types nothing can extract", () => {
    expect(
      classifyFile(
        { mediaType: "application/zip", filename: "bundle.zip" },
        passthroughFileTypes,
      ),
    ).toBe("reject");
    expect(
      classifyFile(
        { mediaType: "application/octet-stream", filename: "blob.bin" },
        passthroughFileTypes,
      ),
    ).toBe("reject");
  });

  it("prefers native passthrough over extraction", () => {
    expect(
      classifyFile({ mediaType: "application/pdf", filename: "report.pdf" }, [
        "application/pdf",
      ]),
    ).toBe("passthrough");
  });
});

describe("extractableDocumentFormat", () => {
  it("recognizes PDF and DOCX by extension regardless of case", () => {
    expect(extractableDocumentFormat({ filename: "report.PDF" })).toBe("pdf");
    expect(extractableDocumentFormat({ filename: "spec.docx" })).toBe("docx");
  });

  it("recognizes PDF and DOCX by media type when the filename is missing", () => {
    expect(extractableDocumentFormat({ mediaType: "application/pdf" })).toBe(
      "pdf",
    );
    expect(
      extractableDocumentFormat({
        mediaType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    ).toBe("docx");
  });

  it("prefers the extension over a mismatched media type", () => {
    expect(
      extractableDocumentFormat({
        mediaType: "application/octet-stream",
        filename: "spec.docx",
      }),
    ).toBe("docx");
  });

  it("does not claim formats Phase 2 cannot extract", () => {
    for (const filename of ["sheet.xlsx", "slides.pptx", "legacy.doc"]) {
      expect(extractableDocumentFormat({ filename })).toBeNull();
    }
    expect(extractableDocumentFormat({})).toBeNull();
  });
});

describe("resolveExtractedTextCap", () => {
  it("keeps a positive declared cap", () => {
    expect(resolveExtractedTextCap(8000)).toBe(8000);
  });

  it("falls back to the default for a missing or nonsense cap", () => {
    for (const value of [
      undefined,
      0,
      -5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(resolveExtractedTextCap(value)).toBe(
        DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
      );
    }
  });
});

describe("sliceWhole", () => {
  it("cuts before a surrogate pair the end would split", () => {
    expect(sliceWhole("ab😀", 3)).toBe("ab");
  });

  it("cuts at the end when it falls between characters", () => {
    expect(sliceWhole("ab😀c", 4)).toBe("ab😀");
    expect(sliceWhole("abc", 2)).toBe("ab");
  });
});

describe("Model aliases (modelIds)", () => {
  const base = {
    name: "Test Provider",
    providerType: "OpenAI" as const,
    apiKey: "sk-test",
    apiMode: "responses" as const,
    searchSource: SEARCH_SOURCE_NATIVE,
    memoryExtractionModelId: "gpt-4",
  };

  const parseModels = (modelIds: unknown) =>
    providerCreateSchema.safeParse({ ...base, modelIds });

  it("accepts an alias on an entry and trims surrounding whitespace", () => {
    const result = parseModels([{ id: "gpt-4", alias: "  flagship  " }]);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.modelIds[0].alias).toBe("flagship");
    }
  });

  it("leaves alias undefined when not declared", () => {
    const result = parseModels([{ id: "gpt-4" }]);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.modelIds[0].alias).toBeUndefined();
    }
  });

  it("rejects an empty or whitespace-only alias", () => {
    for (const alias of ["", "   ", "\t"]) {
      expect(parseModels([{ id: "gpt-4", alias }]).success).toBe(false);
    }
  });

  it("rejects an alias that itself begins with the alias prefix", () => {
    for (const alias of ["alias:flagship", "ALIAS:flagship"]) {
      expect(parseModels([{ id: "gpt-4", alias }]).success).toBe(false);
    }
  });

  it("accepts distinct aliases across entries", () => {
    expect(
      parseModels([
        { id: "gpt-4", alias: "flagship" },
        { id: "gpt-4o-mini", alias: "fast" },
      ]).success,
    ).toBe(true);
  });

  it("rejects two aliases differing only in case", () => {
    const result = parseModels([
      { id: "gpt-4", alias: "Fast" },
      { id: "gpt-4o-mini", alias: "fast" },
    ]);
    expect(result.success).toBe(false);
  });

  it("rejects an alias duplicating another entry's concrete id, case-insensitively", () => {
    expect(
      parseModels([{ id: "gpt-4" }, { id: "gpt-4o-mini", alias: "GPT-4" }])
        .success,
    ).toBe(false);
  });

  it("rejects an alias duplicating its own entry's concrete id", () => {
    expect(parseModels([{ id: "gpt-4", alias: "gpt-4" }]).success).toBe(false);
  });
});

describe("Provider pointer-settings reject alias references", () => {
  const base = {
    name: "Test Provider",
    providerType: "OpenAI" as const,
    apiKey: "sk-test",
    apiMode: "responses" as const,
    searchSource: SEARCH_SOURCE_NATIVE,
    modelIds: [{ id: "gpt-4", alias: "flagship" }],
    memoryExtractionModelId: "gpt-4",
  };

  it("accepts concrete ids in all three pointer-settings", () => {
    expect(
      providerCreateSchema.safeParse({ ...base, embeddingModelId: "embed-3" })
        .success,
    ).toBe(true);
  });

  for (const field of [
    "memoryExtractionModelId",
    "embeddingModelId",
  ] as const) {
    it(`rejects an alias reference in ${field} on create`, () => {
      expect(
        providerCreateSchema.safeParse({
          ...base,
          [field]: `${MODEL_ALIAS_PREFIX}flagship`,
        }).success,
      ).toBe(false);
    });

    it(`rejects an alias reference in ${field} on update`, () => {
      expect(
        providerUpdateSchema.safeParse({
          [field]: `${MODEL_ALIAS_PREFIX}flagship`,
        }).success,
      ).toBe(false);
    });
  }

  it("rejects a differently-cased alias prefix too — the guard is not the parser", () => {
    expect(
      providerCreateSchema.safeParse({
        ...base,
        memoryExtractionModelId: "Alias:flagship",
      }).success,
    ).toBe(false);
  });

  it("still accepts a null or absent embeddingModelId", () => {
    expect(
      providerCreateSchema.safeParse({ ...base, embeddingModelId: null })
        .success,
    ).toBe(true);
    expect(providerCreateSchema.safeParse(base).success).toBe(true);
  });
});

describe("Model reference helpers", () => {
  const models = [
    { id: "gpt-4", passthroughFileTypes: [], alias: "flagship" },
    { id: "gpt-4o-mini", passthroughFileTypes: [] },
  ];

  it("marks only alias references", () => {
    expect(isAliasReference("alias:flagship")).toBe(true);
    expect(isAliasReference("gpt-4")).toBe(false);
  });

  it("reads the bare name out of a reference", () => {
    expect(aliasNameFromReference("alias:flagship")).toBe("flagship");
    expect(aliasNameFromReference("gpt-4")).toBeNull();
  });

  it("submits an alias reference for an aliased entry and the id otherwise", () => {
    expect(modelReferenceFor(models[0])).toBe("alias:flagship");
    expect(modelReferenceFor(models[1])).toBe("gpt-4o-mini");
  });

  it("labels an aliased entry with its alias and the id otherwise", () => {
    expect(modelLabelFor(models[0])).toBe("flagship");
    expect(modelLabelFor(models[1])).toBe("gpt-4o-mini");
  });

  it("resolves a bare id to its entry even once that entry is aliased", () => {
    expect(findModelEntry(models, "gpt-4")).toBe(models[0]);
  });

  it("resolves an alias reference to its entry, ignoring case", () => {
    expect(findModelEntry(models, "alias:flagship")).toBe(models[0]);
    expect(findModelEntry(models, "alias:FLAGSHIP")).toBe(models[0]);
  });

  it("matches concrete ids case-sensitively, as vendor strings", () => {
    expect(findModelEntry(models, "GPT-4")).toBeUndefined();
  });

  it("returns undefined for a reference matching no entry", () => {
    expect(findModelEntry(models, "alias:ghost")).toBeUndefined();
    expect(findModelEntry(models, "ghost")).toBeUndefined();
  });

  it("never resolves an alias reference to a like-named concrete id", () => {
    expect(findModelEntry(models, "alias:gpt-4")).toBeUndefined();
  });

  it("resolves a reference to its concrete id, or undefined for none", () => {
    expect(resolveModelReference(models, "alias:flagship")).toBe("gpt-4");
    expect(resolveModelReference(models, "gpt-4o-mini")).toBe("gpt-4o-mini");
    expect(resolveModelReference(models, "alias:ghost")).toBeUndefined();
  });
});

describe("triggerCreateSchema", () => {
  const base = {
    workspaceId: "ws-1",
    agentId: "agent-1",
    type: "cron" as const,
    name: "My Trigger",
    instruction: "Do the thing.",
    config: { cronExpression: "0 * * * *" },
  };

  it("defaults an omitted maxRunsToKeep to 10, matching the trigger table column and the Trigger form (issue #1119)", () => {
    // The trigger table column and the Trigger form both default to 10; this
    // schema is what an HTTP create falls back to when the field is omitted,
    // so it must agree rather than silently persisting a different default.
    const result = triggerCreateSchema.safeParse(base);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.maxRunsToKeep).toBe(10);
  });

  it("keeps an explicit maxRunsToKeep as given", () => {
    const result = triggerCreateSchema.safeParse({
      ...base,
      maxRunsToKeep: 3,
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.maxRunsToKeep).toBe(3);
  });

  it("refuses the removed Trigger Web search field", () => {
    expect(
      triggerCreateSchema.safeParse({ ...base, search: true }).success,
    ).toBe(false);
    expect(triggerUpdateSchema.safeParse({ search: true }).success).toBe(false);
  });
});

describe("triggerRunStatsSchema", () => {
  const base = {
    steps: 3,
    toolCalls: [{ name: "search", count: 2 }],
    inputTokens: 900,
    outputTokens: 120,
  };

  it("accepts a run that recorded Context occupancy, beside the token sums", () => {
    // Occupancy is a separate field precisely so the cross-step sums keep their
    // billing meaning — a reader of the trigger runs page must not find the
    // same name holding a different quantity (ADR-0018).
    const result = triggerRunStatsSchema.safeParse({
      ...base,
      contextOccupancy: 42_000,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toMatchObject({
        contextOccupancy: 42_000,
        inputTokens: 900,
        outputTokens: 120,
      });
    }
  });

  it("leaves occupancy undefined for a Provider that reported no usage", () => {
    const result = triggerRunStatsSchema.safeParse(base);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.contextOccupancy).toBeUndefined();
  });

  it("rejects a negative or fractional occupancy", () => {
    for (const contextOccupancy of [-1, 1.5]) {
      expect(
        triggerRunStatsSchema.safeParse({ ...base, contextOccupancy }).success,
      ).toBe(false);
    }
  });

  it("accepts the cached-input breakdown, and keeps a reported zero", () => {
    const result = triggerRunStatsSchema.safeParse({
      ...base,
      cacheReadTokens: 900,
      cacheWriteTokens: 0,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.cacheReadTokens).toBe(900);
      expect(result.data.cacheWriteTokens).toBe(0);
    }
  });

  it("leaves the cache fields undefined where the Provider reported none", () => {
    const result = triggerRunStatsSchema.safeParse(base);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.cacheReadTokens).toBeUndefined();
      expect(result.data.cacheWriteTokens).toBeUndefined();
    }
  });

  it("rejects a negative or fractional cache count", () => {
    for (const cacheReadTokens of [-1, 1.5]) {
      expect(
        triggerRunStatsSchema.safeParse({ ...base, cacheReadTokens }).success,
      ).toBe(false);
    }
    for (const cacheWriteTokens of [-1, 1.5]) {
      expect(
        triggerRunStatsSchema.safeParse({ ...base, cacheWriteTokens }).success,
      ).toBe(false);
    }
  });
});

describe("triggerRunStatusSchema", () => {
  it("labels every status the schema permits", () => {
    // Keyed by the status TYPE, so a status added to the domain fails here
    // rather than rendering raw on the trigger runs page.
    expect(Object.keys(TRIGGER_RUN_STATUS_LABELS).sort()).toEqual(
      [...triggerRunStatusSchema.options].sort(),
    );
  });
});

describe("clearingPrefixLength", () => {
  const base = { itemCount: 8, keepRecent: 4, batchSize: 4 };

  it("clears the largest whole batch that leaves the keep-recent tail", () => {
    // floor((8 - 4) / 4) * 4 = 4: one batch, with four survivors.
    expect(clearingPrefixLength(base)).toBe(4);
    // One more clearable item is not enough to move the boundary.
    expect(clearingPrefixLength({ ...base, itemCount: 11 })).toBe(4);
    // The next multiple moves it by exactly one whole batch.
    expect(clearingPrefixLength({ ...base, itemCount: 12 })).toBe(8);
    expect(clearingPrefixLength({ ...base, itemCount: 13 })).toBe(8);
  });

  it("waits for a full batch when fewer than keepRecent + batchSize are live", () => {
    // Between keepRecent and keepRecent + batchSize - 1 nothing changes, which
    // is what keeps earlier messages byte-identical between passes.
    for (const itemCount of [0, 1, 4, 5, 6, 7]) {
      expect(clearingPrefixLength({ ...base, itemCount })).toBe(0);
    }
    expect(clearingPrefixLength({ ...base, itemCount: 8 })).toBe(4);
  });

  it("never clears into the keep-recent window", () => {
    expect(clearingPrefixLength({ ...base, keepRecent: 2 })).toBe(4);
    expect(clearingPrefixLength({ ...base, keepRecent: 3 })).toBe(4);
    expect(clearingPrefixLength({ ...base, keepRecent: 4 })).toBe(4);
    expect(clearingPrefixLength({ ...base, keepRecent: 6 })).toBe(0);
    expect(clearingPrefixLength({ ...base, keepRecent: 8 })).toBe(0);
  });

  it("clears everything when nothing is kept, for the summary pass", () => {
    // The summary pass's input has no protected tail: a batch that left up to
    // `batchSize - 1` results live would defeat the pass's bound.
    expect(clearingPrefixLength({ ...base, keepRecent: 0 })).toBe(8);
    expect(clearingPrefixLength({ ...base, itemCount: 7, keepRecent: 0 })).toBe(
      7,
    );
  });

  it("keeps the batch a positive integer", () => {
    // A zero or negative batch would divide by zero or reverse the boundary.
    expect(Number.isInteger(TOOL_CLEARING_BATCH)).toBe(true);
    expect(TOOL_CLEARING_BATCH).toBeGreaterThan(0);
  });
});

describe("clearingEngaged", () => {
  const trigger = { contextWindow: 1_000, thresholdFraction: 0.7 };

  it("engages when the current reading reaches the trigger", () => {
    expect(clearingEngaged({ ...trigger, occupancy: 700 })).toBe(true);
    expect(clearingEngaged({ ...trigger, occupancy: 699 })).toBe(false);
  });

  it("stays engaged when an earlier reading on the path reached it", () => {
    // The flip-flop: the pass cleared a batch, the latest reading (taken with
    // it in place) fell back under the trigger, and an earlier reading still
    // says clearing had engaged on this path.
    expect(
      clearingEngaged({
        ...trigger,
        occupancy: 600,
        priorReadings: [
          { inputTokens: 900, outputTokens: 20 },
          { inputTokens: 580, outputTokens: 20 },
        ],
      }),
    ).toBe(true);
    // A `null` reading is unknown, not a high-water mark.
    expect(
      clearingEngaged({
        ...trigger,
        occupancy: 600,
        priorReadings: [null, { inputTokens: 580, outputTokens: 20 }],
      }),
    ).toBe(false);
  });

  it("disengages when nothing on the path ever reached the trigger", () => {
    expect(
      clearingEngaged({
        ...trigger,
        occupancy: 600,
        priorReadings: [
          { inputTokens: 400, outputTokens: 20 },
          { inputTokens: 580, outputTokens: 20 },
        ],
      }),
    ).toBe(false);
    expect(clearingEngaged({ ...trigger, occupancy: 600 })).toBe(false);
  });

  it("clears nothing without a declared window", () => {
    expect(
      clearingEngaged({
        contextWindow: undefined,
        thresholdFraction: 0.7,
        occupancy: 1_000_000,
        priorReadings: [{ inputTokens: 900, outputTokens: 0 }],
      }),
    ).toBe(false);
  });
});

describe("occupancyReadingsOf", () => {
  it("reads assistant messages that carry a reading, in transcript order", () => {
    expect(
      occupancyReadingsOf([
        { role: "user", metadata: undefined },
        {
          role: "assistant",
          metadata: { contextOccupancy: { inputTokens: 10, outputTokens: 2 } },
        },
        // A user message carrying the key is not a Context reading.
        {
          role: "user",
          metadata: { contextOccupancy: { inputTokens: 99, outputTokens: 1 } },
        },
        // The key is present but null: an erased reading, kept as unknown.
        { role: "assistant", metadata: { contextOccupancy: null } },
      ]),
    ).toEqual([{ inputTokens: 10, outputTokens: 2 }, null]);
  });
});

describe("nextTurnOccupancy", () => {
  it("adds the reply to what the last call was sent", () => {
    // The forward-looking figure the composer's meter shows: 222 input on the
    // last call plus the 118-token reply it produced, because the Transcript is
    // re-sent in full and that reply is now part of it (ADR-0018).
    expect(nextTurnOccupancy({ inputTokens: 222, outputTokens: 118 })).toBe(
      340,
    );
  });

  it("reads low rather than estimating when the output count is unknown", () => {
    // A Provider that reported an input count and no output one leaves the
    // reply's size unknown, not zero. Under-reading is the safe direction and
    // the only alternative is the estimate ADR-0018 rejected.
    expect(nextTurnOccupancy({ inputTokens: 222, outputTokens: null })).toBe(
      222,
    );
  });

  it("is unknown where the reading is", () => {
    // Absent and `null` say the same thing — no reading — and both must stay
    // undefined so the meter hides rather than showing a confident 0.
    expect(nextTurnOccupancy(null)).toBeUndefined();
    expect(nextTurnOccupancy(undefined)).toBeUndefined();
  });
});

describe("webhook URL", () => {
  const full = {
    id: "wh-1",
    workspaceId: "ws-1",
    name: "Hook",
    signingSecret: "s",
    enabled: true,
    events: ["card.created"],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it.each([
    ["full", webhookSchema, full],
    ["create", webhookCreateSchema, { name: "Hook" }],
    ["update", webhookUpdateSchema, {}],
  ] as const)("accepts HTTPS only on the %s schema", (_, schema, body) => {
    expect(
      schema.safeParse({ ...body, url: "https://hooks.example.com/x" }).success,
    ).toBe(true);
    expect(
      schema.safeParse({ ...body, url: "http://hooks.example.com/x" }).success,
    ).toBe(false);
  });

  // Pins what `z.string().url()` accepted before the move to `z.url()`.
  it.each([
    ["full", webhookSchema, full],
    ["create", webhookCreateSchema, { name: "Hook" }],
    ["update", webhookUpdateSchema, {}],
  ] as const)("rejects a malformed URL on the %s schema", (_, schema, body) => {
    for (const url of ["https://", "https://exa mple.com", "not a url", ""]) {
      expect(schema.safeParse({ ...body, url }).success).toBe(false);
    }
    expect(
      schema.safeParse({ ...body, url: "https://localhost:3000/p?q#h" })
        .success,
    ).toBe(true);
  });
});

describe("webhook event payloads", () => {
  const card = {
    id: "c1",
    boardId: "board-1",
    columnId: "col-1",
    title: "Review onboarding flow",
    body: null,
    labelIds: [],
    assignees: [],
    dueDate: null,
    priority: "none" as const,
    position: 1024,
    createdByUserId: "u1",
    createdByAgentId: null,
    lastEditedByUserId: null,
    lastEditedByAgentId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("declares a payload for every event in the enum", () => {
    expect(Object.keys(webhookEventDataSchemas).sort()).toEqual(
      [...webhookEventSchema.options].sort(),
    );
  });

  it("names the entity of a row-spreading event by its id", () => {
    expect(
      webhookEventEntity({
        event: "card.updated",
        data: { ...card, changedFields: ["body"] },
      }),
    ).toEqual({
      kind: "entity",
      id: "c1",
    });
  });

  it("names the entity of an event that carries ids alone", () => {
    // These are the shapes the old probe chain recovered by guessing at keys.
    expect(
      webhookEventEntity({
        event: "card.deleted",
        data: { cardId: "c1", boardId: "board-1", columnId: "col-1" },
      }),
    ).toEqual({ kind: "entity", id: "c1" });
    expect(
      webhookEventEntity({
        event: "notification.dismissed",
        data: { notificationId: "n-1" },
      }),
    ).toEqual({ kind: "entity", id: "n-1" });
  });

  it("tells the two notification.read shapes apart", () => {
    // The bulk form names a set, so it says so rather than failing a probe and
    // falling into the shared debounce bucket by accident (#811).
    expect(
      webhookEventEntity({
        event: "notification.read",
        data: { notificationId: "n-1", userId: "u-1" },
      }),
    ).toEqual({ kind: "entity", id: "n-1" });
    expect(
      webhookEventEntity({
        event: "notification.read",
        data: { notificationIds: ["n-1", "n-2"], userId: "u-1", bulk: true },
      }),
    ).toEqual({ kind: "set" });
  });

  it("reports a changed-fields diff only for the event that declares one", () => {
    expect(
      webhookEventChangedFields({
        event: "card.updated",
        data: { ...card, changedFields: ["body"] },
      }),
    ).toEqual(["body"]);
    expect(
      webhookEventChangedFields({ event: "card.created", data: card }),
    ).toBeUndefined();
  });

  it("reports the board and column only for the events that name one", () => {
    expect(
      webhookEventScope({
        event: "card.deleted",
        data: { cardId: "c1", boardId: "board-1", columnId: "col-1" },
      }),
    ).toEqual({ boardId: "board-1", columnId: "col-1" });
    expect(
      webhookEventScope({
        event: "notification.dismissed",
        data: { notificationId: "n-1" },
      }),
    ).toEqual({});
  });

  it("keeps the card payload parsing when the stored row gains a column", () => {
    // The wire contract is the row spread whole; a new column must not make a
    // delivery invalid.
    const parsed = webhookEventDataSchemas["card.created"].parse({
      ...card,
      somethingNew: "x",
    });
    expect(parsed).toMatchObject({ id: "c1", somethingNew: "x" });
  });
});

describe("trigger_run.* Webhook events", () => {
  const ended = {
    runId: "run-1",
    startedAt: new Date(),
    completedAt: new Date(),
    errorMessage: null,
    triggerId: "t-1",
    triggerName: "Nightly",
    triggerType: "cron" as const,
    agentId: "agent-1",
    eventType: null,
    entityId: null,
    unloadedToolSets: [],
    failedToolCalls: 0,
  };

  it("lets a Webhook subscribe to them", () => {
    const events = ["trigger_run.failed", "card.created"];
    expect(
      webhookCreateSchema.parse({ name: "Hook", url: "https://x.io", events })
        .events,
    ).toEqual(events);
    expect(webhookUpdateSchema.parse({ events }).events).toEqual(events);
  });

  it("keeps them out of what an Event Trigger can subscribe to", () => {
    expect(eventTriggerEventSchema.options).not.toContain("trigger_run.failed");
    expect(
      eventTriggerConfigSchema.safeParse({ events: ["trigger_run.failed"] })
        .success,
    ).toBe(false);
    expect(
      eventTriggerConfigSchema.safeParse({ events: ["card.created"] }).success,
    ).toBe(true);
  });

  it("is a Webhook event alongside every Event Trigger event", () => {
    expect([...webhookEventSchema.options].sort()).toEqual(
      [
        ...eventTriggerEventSchema.options,
        "trigger_run.succeeded",
        "trigger_run.failed",
        "trigger_run.cancelled",
        "trigger_run.suppressed",
      ].sort(),
    );
  });

  it("pins each event to the stored status it reports", () => {
    expect(
      webhookEventDataSchemas["trigger_run.failed"].safeParse({
        ...ended,
        status: "failed",
        errorMessage: "boom",
      }).success,
    ).toBe(true);
    expect(
      webhookEventDataSchemas["trigger_run.succeeded"].safeParse({
        ...ended,
        status: "success",
      }).success,
    ).toBe(true);
    expect(
      webhookEventDataSchemas["trigger_run.succeeded"].safeParse({
        ...ended,
        status: "failed",
      }).success,
    ).toBe(false);
  });

  it("carries no Agent output", () => {
    const parsed = webhookEventDataSchemas["trigger_run.succeeded"].parse({
      ...ended,
      status: "success",
      finalText: "secret",
      stats: { steps: 1 },
    });
    expect(parsed).not.toHaveProperty("finalText");
    expect(parsed).not.toHaveProperty("stats");
  });
  it("says which Tool sets loaded no tools, and why (#1184)", () => {
    const unloaded = {
      toolSetId: "mcp-1",
      name: "Jira",
      reason: "unreachable",
    };
    expect(
      webhookEventDataSchemas["trigger_run.succeeded"].safeParse({
        ...ended,
        status: "success",
        unloadedToolSets: [unloaded],
        failedToolCalls: 2,
      }).success,
    ).toBe(true);
    expect(
      webhookEventDataSchemas["trigger_run.succeeded"].safeParse({
        ...ended,
        status: "success",
        unloadedToolSets: [{ ...unloaded, reason: "flaky" }],
      }).success,
    ).toBe(false);
  });
});

describe("partial update schemas", () => {
  // An update carries only the fields the caller is changing. A default filled
  // in for an absent key would be written over the stored value.
  it("returns only the Trigger fields that were supplied", () => {
    expect(triggerUpdateSchema.parse({ name: "x" })).toEqual({ name: "x" });
    expect(triggerUpdateSchema.parse({ enabled: false })).toEqual({
      enabled: false,
    });
  });

  it("returns only the Kanban Card fields that were supplied", () => {
    expect(kanbanCardUpdateSchema.parse({ title: "x" })).toEqual({
      title: "x",
    });
  });

  it.each([
    ["trigger", triggerUpdateSchema],
    ["kanbanCard", kanbanCardUpdateSchema],
    ["kanbanCardComment", kanbanCardCommentUpdateSchema],
  ])("%s update schema parses {} to {}", (_, schema) => {
    expect(schema.parse({})).toEqual({});
  });

  it("partialWithoutDefaults fills no default for an absent key", () => {
    const schema = partialWithoutDefaults(
      z.object({ a: z.string().min(1), b: z.number().default(5) }),
    );
    expect(schema.parse({ a: "x" })).toEqual({ a: "x" });
    expect(schema.parse({ b: 1 })).toEqual({ b: 1 });
    expect(schema.safeParse({ a: "" }).success).toBe(false);
  });
});

describe("sampling parameter bounds (#1144)", () => {
  // [field, values that pass, values that fail]
  const cases: [string, number[], number[]][] = [
    ["temperature", [0, 0.7, 5], [-0.01]],
    ["topP", [0, 1], [-0.01, 1.01, 1.5]],
    ["topK", [1, 40], [0, 1.5]],
    ["seed", [0, -3, 42], [1.5]],
    ["presencePenalty", [-2, 0, 2], [-2.01, 2.01]],
    ["frequencyPenalty", [-2, 0, 2], [-2.01, 2.01]],
  ];
  const schemas = {
    agentCreateSchema,
    agentUpdateSchema,
  };

  for (const [name, schema] of Object.entries(schemas)) {
    const shape = schema.shape as Record<string, z.ZodType>;
    it.each(cases)(`${name}.%s enforces its bounds`, (field, ok, bad) => {
      for (const v of ok) expect(shape[field].safeParse(v).success).toBe(true);
      for (const v of bad)
        expect(shape[field].safeParse(v).success, `${v}`).toBe(false);
      expect(shape[field].safeParse(undefined).success).toBe(true);
    });
  }

  it.each(cases)("Agent %s still accepts null", (field) => {
    const shape = agentUpdateSchema.shape as Record<string, z.ZodType>;
    expect(shape[field].safeParse(null).success).toBe(true);
  });
});

describe("runEventSchema", () => {
  const event = {
    id: "rev-1",
    runId: "run-1",
    parentEventId: null,
    seq: 0,
    type: "tool-call",
    toolName: "search",
    startedAt: 1_700_000_000_000,
    durationMs: 250,
    status: "completed",
    error: null,
    modelSwitch: null,
    childrenTruncated: false,
  };

  it("accepts an event the recorder wrote", () => {
    expect(runEventSchema.safeParse(event).success).toBe(true);
  });

  // The recorder writes all four on every event, and the sink used to fill in
  // a default for each. v4 requires them, so an older or hand-written payload
  // fails here rather than silently rendering as an open, nameless event.
  it.each(["toolName", "durationMs", "error", "childrenTruncated"] as const)(
    "rejects an event missing %s",
    (field) => {
      const { [field]: _omitted, ...rest } = event;
      expect(runEventSchema.safeParse(rest).success).toBe(false);
    },
  );
});

describe("unchecked payload fields (#1630)", () => {
  // Typed for consumers but not checked: a stored Session or Trigger run event
  // must never fail to parse because its payload's shape moved on.
  const payloads = [undefined, null, [], [{ id: "m1", parts: [] }], {}, "x", 1];

  it.each(payloads)("agentSessionSchema.messages accepts %j", (value) => {
    expect(agentSessionSchema.shape.messages.safeParse(value).success).toBe(
      true,
    );
  });

  it.each(payloads)("triggerRunSchema.eventData accepts %j", (value) => {
    expect(triggerRunSchema.shape.eventData.safeParse(value).success).toBe(
      true,
    );
  });
});

describe("timezoneSchema", () => {
  it("accepts IANA zones and UTC", () => {
    for (const tz of ["Australia/Melbourne", "America/New_York", "UTC"]) {
      expect(timezoneSchema.safeParse(tz).success).toBe(true);
    }
  });

  it("rejects an unknown zone rather than coercing it", () => {
    expect(timezoneSchema.safeParse("Mars/Olympus").success).toBe(false);
    expect(timezoneSchema.safeParse("").success).toBe(false);
  });
});

describe("#2346 write-path format shapes", () => {
  const providerPayload = {
    name: "Test Provider",
    providerType: "OpenAI" as const,
    apiKey: "sk-test",
    apiMode: "responses" as const,
    searchSource: SEARCH_SOURCE_NATIVE,
    modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
    memoryExtractionModelId: "gpt-4",
  };

  it.each([
    "not-a-url",
    "example.com",
    "/v1",
    "//example.com",
    "ftp://files.example.com",
    "custom://provider",
  ])("rejects a baseUrl that is not an absolute http(s) URL: %s", (baseUrl) => {
    const result = providerCreateSchema.safeParse({
      ...providerPayload,
      baseUrl,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toContainEqual([
      "baseUrl",
    ]);
  });

  it.each([
    "http://localhost:11434/v1",
    "http://127.0.0.1:8080",
    "https://proxy.example.com",
  ])("accepts an absolute http(s) baseUrl: %s", (baseUrl) => {
    expect(
      providerCreateSchema.safeParse({ ...providerPayload, baseUrl }).success,
    ).toBe(true);
  });

  it("keeps an empty baseUrl as the unset sentinel the form already sends", () => {
    const result = providerCreateSchema.safeParse({
      ...providerPayload,
      baseUrl: "",
    });
    expect(result.success).toBe(true);
  });

  it("rejects an invalid cron timezone on the shared config schema", () => {
    expect(
      cronTriggerConfigSchema.safeParse({
        cronExpression: "0 * * * *",
        timezone: "Mars/Olympus",
      }).success,
    ).toBe(false);
  });

  it("accepts a valid cron timezone and defaults an omitted one to UTC", () => {
    expect(
      cronTriggerConfigSchema.safeParse({
        cronExpression: "0 * * * *",
        timezone: "America/New_York",
      }).success,
    ).toBe(true);
    expect(
      cronTriggerConfigSchema.parse({ cronExpression: "0 * * * *" }).timezone,
    ).toBe("UTC");
  });
});

describe("paginationQuerySchema", () => {
  it("pages from the start, at the list's own page size, when the query names no page", () => {
    expect(paginationQuerySchema(50).parse({})).toEqual({
      limit: 50,
      offset: 0,
    });
    expect(paginationQuerySchema(100).parse({})).toEqual({
      limit: 100,
      offset: 0,
    });
  });

  it("reads the page from query strings", () => {
    expect(
      paginationQuerySchema(50).parse({ limit: "10", offset: "20" }),
    ).toEqual({ limit: 10, offset: 20 });
  });

  it("accepts the smallest and the largest page size", () => {
    const schema = paginationQuerySchema(50);
    expect(schema.parse({ limit: "1" }).limit).toBe(1);
    expect(schema.parse({ limit: "100" }).limit).toBe(100);
  });

  it("refuses a page size outside 1 to 100, a fraction and a negative offset", () => {
    const schema = paginationQuerySchema(50);
    expect(schema.safeParse({ limit: "0" }).success).toBe(false);
    expect(schema.safeParse({ limit: "101" }).success).toBe(false);
    expect(schema.safeParse({ limit: "1.5" }).success).toBe(false);
    expect(schema.safeParse({ offset: "-1" }).success).toBe(false);
  });

  it("refuses an unknown parameter until a list adds it", () => {
    const schema = paginationQuerySchema(50);
    expect(schema.safeParse({ search: "plan" }).success).toBe(false);
    expect(
      schema.extend({ search: z.string().optional() }).parse({
        search: "plan",
      }),
    ).toEqual({ limit: 50, offset: 0, search: "plan" });
  });
});

describe("agentSessionListQuerySchema", () => {
  it("pages from the start, a hundred at a time, with no filters by default", () => {
    expect(agentSessionListQuerySchema.parse({})).toEqual({
      limit: 100,
      offset: 0,
    });
  });

  it("reads the Agent, kind and running status filters from query strings", () => {
    for (const kind of [
      "interactive",
      "a2a",
      "delegated",
      "trigger_run",
      "automated",
    ]) {
      expect(
        agentSessionListQuerySchema.parse({
          agentId: "a1",
          kind,
          status: "running",
          limit: "20",
        }),
      ).toEqual({
        agentId: "a1",
        kind,
        status: "running",
        limit: 20,
        offset: 0,
      });
    }
  });

  it("refuses an unknown kind, a status other than running and an unknown key", () => {
    expect(
      agentSessionListQuerySchema.safeParse({ kind: "trigger" }).success,
    ).toBe(false);
    expect(
      agentSessionListQuerySchema.safeParse({ status: "succeeded" }).success,
    ).toBe(false);
    expect(
      agentSessionListQuerySchema.safeParse({ search: "plan" }).success,
    ).toBe(false);
  });
});

describe("artifactListQuerySchema", () => {
  it("pages from the start, fifty at a time, when the query names no page", () => {
    expect(artifactListQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
  });

  it("reads the page, the title search and the type from query strings", () => {
    expect(
      artifactListQuerySchema.parse({
        limit: "10",
        offset: "20",
        search: "plan",
        type: "code",
      }),
    ).toEqual({ limit: 10, offset: 20, search: "plan", type: "code" });
  });

  it("refuses a page size outside 1 to 100 and a negative offset", () => {
    expect(artifactListQuerySchema.safeParse({ limit: "0" }).success).toBe(
      false,
    );
    expect(artifactListQuerySchema.safeParse({ limit: "101" }).success).toBe(
      false,
    );
    expect(artifactListQuerySchema.safeParse({ offset: "-1" }).success).toBe(
      false,
    );
  });

  it("refuses an unknown type and an unknown parameter", () => {
    expect(
      artifactListQuerySchema.safeParse({ type: "spreadsheet" }).success,
    ).toBe(false);
    expect(artifactListQuerySchema.safeParse({ sort: "title" }).success).toBe(
      false,
    );
  });
});

describe("A2A endpoint description", () => {
  it("accepts the longest description its Agent can have", () => {
    expect(
      a2aEndpointCreateSchema.safeParse({
        agentId: "agent-1",
        description: "x".repeat(AGENT_DESCRIPTION_MAX_LENGTH),
      }).success,
    ).toBe(true);
  });
});

describe("short name messages", () => {
  const nameOf = (schema: z.ZodType) => {
    const result = schema.safeParse("");
    return result.success ? undefined : result.error.issues[0].message;
  };

  it.each([
    ["Organization", organizationSchema.shape.name],
    ["Workspace", workspaceSchema.shape.name],
    ["Agent", schemas.agentBaseSchema.shape.name],
    ["MCP server", mcpCreateSchema.shape.name],
    ["Blueprint", schemas.blueprintCreateSchema.shape.name],
    ["Provider", schemas.providerCreateSchema.shape.name],
    ["Sandbox", schemas.sandboxCreateSchema.shape.name],
  ])("%s: says how long the name must be", (_form, schema) => {
    expect(nameOf(schema)).toBe("Name must be at least 3 characters");
  });

  it("names the Workspace name on an invitation", () => {
    expect(nameOf(schemas.invitationSchema.shape.workspaceName)).toBe(
      "Workspace name must be at least 3 characters",
    );
  });

  it.each([
    ["Skill", schemas.skillBaseSchema.shape.name],
    ["Trigger", schemas.triggerBaseSchema.shape.name],
    ["Webhook", schemas.webhookSchema.shape.name],
    ["A2A endpoint", schemas.a2aEndpointSchema.shape.name],
    ["A2A token", schemas.a2aTokenSchema.shape.name],
    ["Board", schemas.kanbanBoardSchema.shape.name],
    ["Column", schemas.kanbanColumnSchema.shape.name],
    ["Label", schemas.kanbanLabelSchema.shape.name],
  ])("%s: says the name cannot be empty", (_form, schema) => {
    expect(nameOf(schema)).toBe("Name cannot be empty");
  });
});
