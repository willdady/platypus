import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import type { Skill } from "@platypus/schemas";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
} from "@/test/list-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { SkillBundleCard } from "./skill-bundle";
import type { Serialized } from "@/lib/api-write";

function file(path: string, isText: boolean) {
  return {
    id: path,
    path,
    size: 10,
    sha256: "x",
    isText,
  };
}

function skill(overrides: Partial<Serialized<Skill>>): Serialized<Skill> {
  return {
    id: "s1",
    name: "pdf",
    description: "d",
    body: "b",
    frontmatter: {},
    needsSandbox: false,
    files: [],
    ...overrides,
  } as Serialized<Skill>;
}

const WARNING =
  "Some files in this Skill can't be copied to this Workspace's Sandbox.";

function renderCard(
  value: Serialized<Skill>,
  workspaceId: string | undefined = "ws1",
) {
  return render(
    <SkillBundleCard
      scope={workspaceId ? { orgId: "org1", workspaceId } : { orgId: "org1" }}
      skill={value}
      onReplaced={() => {}}
    />,
  );
}

function mockReads(
  reads: Record<string, { data: unknown }> = {},
  gate = { skillImportGate: "all", skillImportAllowed: false },
) {
  // why: mock URLs match by substring, first wins, so the Workspace comes first
  mockScopedSWR(
    {
      "/sandbox": { data: null },
      "/workspaces/ws1": {
        data: { id: "ws1", skillImportAllowed: gate.skillImportAllowed },
      },
      "/organizations/org1": {
        data: { id: "org1", skillImportGate: gate.skillImportGate },
      },
      ...reads,
    },
    { strict: true },
  );
}

beforeEach(() => {
  resetListHarness();
  mockReads();
});

describe("SkillBundleCard", () => {
  it("badges a Skill that needs a Sandbox", () => {
    renderCard(skill({ needsSandbox: true }));
    const badge = screen.getByText("Needs Sandbox");
    expect(badge).toBeInTheDocument();
    // why: the icon is decorative, so no accessible query sees it
    // eslint-disable-next-line testing-library/no-node-access
    expect(badge.querySelector("svg")).toHaveClass("lucide-box");
  });

  it("does not badge one that doesn't", () => {
    renderCard(skill({ files: [file("references/a.md", true)] }));
    expect(screen.queryByText("Needs Sandbox")).not.toBeInTheDocument();
  });

  it("keeps the file path out of the download tooltip", () => {
    renderCard(skill({ files: [file("references/a.md", true)] }));
    act(() =>
      screen.getByRole("link", { name: "Download references/a.md" }).focus(),
    );
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Download$/);
  });

  it("badges a Modified Skill and offers its update check behind the gate", () => {
    const github = skill({
      sourceType: "github",
      source: "acme/skills",
      commitSha: "a".repeat(40),
      modified: true,
    });
    renderCard(github);
    expect(screen.getByText("Modified")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Check for updates/ }),
    ).toBeInTheDocument();

    mockReads({}, { skillImportGate: "off", skillImportAllowed: false });
    renderCard({ ...github, modified: false });
    expect(screen.getAllByText("Modified")).toHaveLength(1);
    expect(
      screen.getAllByRole("button", { name: /Check for updates/ }),
    ).toHaveLength(1);
  });

  it("offers no update check on a Skill not installed from GitHub", () => {
    renderCard(skill({}));
    expect(
      screen.queryByRole("button", { name: /Check for updates/ }),
    ).not.toBeInTheDocument();
  });

  it("warns when the Sandbox can't take this Skill's binary files", () => {
    mockReads({ "/sandbox": { data: { transfer: { upload: false } } } });
    renderCard(skill({ needsSandbox: true, files: [file("logo.png", false)] }));
    const warning = screen.getByText(WARNING);
    expect(warning).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveAttribute(
      "data-variant",
      "warning",
    );
  });

  it.each([
    ["the Sandbox takes binary files", { upload: true }, false],
    ["the Skill has only text files", { upload: false }, true],
  ])("doesn't warn when %s", (_label, transfer, textOnly) => {
    mockReads({ "/sandbox": { data: { transfer } } });
    renderCard(skill({ files: [file("logo.png", textOnly)] }));
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  });

  it("doesn't warn when the Workspace has no Sandbox", () => {
    renderCard(skill({ files: [file("logo.png", false)] }));
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  });

  it.each([
    ["all", false, true],
    ["selected", true, true],
    ["selected", false, false],
    ["off", true, false],
  ])(
    "under the %s gate, with the Workspace allowed %s, offers Replace bundle: %s",
    (skillImportGate, skillImportAllowed, offered) => {
      mockReads({}, { skillImportGate, skillImportAllowed });
      renderCard(skill({}));
      expect(
        screen.queryByRole("button", { name: /Replace bundle/ }) !== null,
      ).toBe(offered);
    },
  );

  it("always offers Replace bundle at Organization scope", () => {
    mockReads({}, { skillImportGate: "off", skillImportAllowed: false });
    render(
      <SkillBundleCard
        scope={{ orgId: "org1" }}
        skill={skill({})}
        onReplaced={() => {}}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Replace bundle/ }),
    ).toBeInTheDocument();
  });

  it("offers only Export when read-only, hiding Replace bundle and update checks", () => {
    mockReads({}, { skillImportGate: "all", skillImportAllowed: true });
    render(
      <SkillBundleCard
        scope={{ orgId: "org1", workspaceId: "ws1" }}
        skill={skill({
          sourceType: "github",
          source: "acme/skills",
          commitSha: "a".repeat(40),
          modified: true,
        })}
        onReplaced={() => {}}
        readOnly
      />,
    );

    expect(screen.getByRole("link", { name: /Export/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Replace bundle/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Check for updates/ }),
    ).not.toBeInTheDocument();
  });

  it("says where a Skill installed from GitHub came from", () => {
    renderCard(
      skill({
        sourceType: "github",
        source: "anthropics/skills",
        skillPath: "skills/pdf",
        commitSha: "0123456789abcdef0123456789abcdef01234567",
      }),
    );
    expect(
      screen.getByRole("link", {
        name: "anthropics/skills/skills/pdf @ 0123456",
      }),
    ).toHaveAttribute(
      "href",
      "https://github.com/anthropics/skills/tree/0123456789abcdef0123456789abcdef01234567/skills/pdf",
    );
  });
});
