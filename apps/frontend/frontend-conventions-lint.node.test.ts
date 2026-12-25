import { beforeAll, describe, expect, it } from "vitest";
import { ESLint, type Linter } from "eslint";
import tseslint from "typescript-eslint";
import path from "node:path";
import { readFileSync } from "node:fs";

type LintResult = ESLint.LintResult;
type PackageManifest = { scripts: Record<string, string> };

const APP_ROOT = import.meta.dirname;

const PROBE_FILE = path.join(APP_ROOT, "components", "plugins-list.tsx");

const RAW_WRITE_MESSAGE =
  "Writes go through writeEntity()/writeAt() in lib/api-write.ts, not a raw fetch() — see ADR-0010 and #563.";

const PROBES = [
  {
    name: "a hand-drawn Disabled badge",
    source: `
import { Badge } from "@/components/ui/badge";

export function DisabledBadgeProbe() {
  return <Badge variant="secondary">Disabled</Badge>;
}
`,
    message:
      "Render a disabled item's badge with DisabledBadge from components/disabled-badge, not a hand-built Badge.",
  },
  {
    name: 'a skeleton labelled "Loading …" by hand',
    source: `
import { Skeleton } from "@/components/ui/skeleton";

export function LoadingRegionProbe() {
  return (
    <div aria-label="Loading agents">
      <Skeleton className="h-4 w-10" />
    </div>
  );
}
`,
    message:
      'Wrap a skeleton in LoadingRegion from components/list-skeletons (label="Loading …"), not an aria-label of your own.',
  },
  {
    name: "a hand-built row ⋮ menu",
    source: `
import { EllipsisVertical } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function RowActionsMenuProbe() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Actions"
          className="focus-visible:outline-none"
        >
          <EllipsisVertical />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Edit</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
`,
    message:
      "Build a list row's ⋮ menu with RowActionsMenu from components/row-actions-menu, not DropdownMenu primitives.",
  },
  {
    name: "an inline by-name sort",
    source: `
export function NameSortProbe({ rows }: { rows: { name: string }[] }) {
  return [...rows].sort((a, b) => a.name.localeCompare(b.name));
}
`,
    message:
      "Sort by name with sortByName() from lib/utils, not an inline comparator.",
  },
  {
    name: "a raw write fetch",
    source: `
export async function RawWriteProbe() {
  await fetch("/organizations/org1/agents", { method: "POST" });
}
`,
    message: RAW_WRITE_MESSAGE,
  },
  {
    name: "a raw window.location.href navigation",
    source: `
export function HardNavigateProbe() {
  window.location.href = "/sign-in";
}
`,
    message:
      "Load a full document with hardNavigate() from components/unsaved-changes-guard, not window.location.href, so the unsaved-changes prompt doesn't fire over it.",
  },
  {
    name: "a hand-called success toast in onSuccess",
    source: `
import { toast } from "sonner";
import { useEntityForm } from "@/hooks/use-entity-form";

export function SuccessToastProbe() {
  return useEntityForm({
    onSuccess: () => {
      toast.success("Agent updated");
    },
  });
}
`,
    message:
      "Pass successMessage to useEntityForm/useEntityDelete instead of calling toast.success in onSuccess.",
  },
  {
    name: "a ghost Cancel button in a dialog",
    source: `
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";

export function GhostCancelProbe() {
  return (
    <Dialog>
      <DialogFooter>
        <Button type="button" variant="ghost">
          Cancel
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
`,
    message: 'A dialog\'s Cancel Button is variant="outline", never ghost.',
  },
  {
    name: "a form without noValidate",
    source: `
import { Button } from "@/components/ui/button";

export function NoValidateProbe() {
  return (
    <form onSubmit={(event) => event.preventDefault()}>
      <Button type="submit">Save</Button>
    </form>
  );
}
`,
    message:
      "Set noValidate on a <form>: the shared schemas own validation, so browser bubbles must not block a save.",
  },
  {
    name: "an untyped Button inside a form",
    source: `
import { Button } from "@/components/ui/button";

export function UntypedButtonProbe() {
  return (
    <form noValidate onSubmit={(event) => event.preventDefault()}>
      <Button variant="outline">Advanced settings</Button>
    </form>
  );
}
`,
    message:
      'Give a Button inside a <form> an explicit type ("submit" for the save, "button" otherwise); an untyped Button submits the form.',
  },
  {
    name: "a Unicode ellipsis in a pending label",
    source: `
import { Button } from "@/components/ui/button";

export function PendingEllipsisProbe() {
  return <Button type="button">Saving…</Button>;
}
`,
    message:
      'A pending button label uses the ASCII ellipsis: "Saving...", not "Saving…".',
  },
  {
    name: "a readForLabel call",
    source: `
import { backendPath, readForLabel } from "@/lib/server-read";

export async function ReadForLabelProbe() {
  return readForLabel(backendPath\`/organizations/org1/agents/a1\`);
}
`,
    message:
      'readForLabel is not for edit pages: give an edit page a fixed metadata title ("Edit Agent") instead.',
  },
  {
    name: "a sized EmptyCard icon",
    source: `
import { Blocks } from "lucide-react";
import { EmptyCard } from "@/components/empty-card";

export function EmptyCardIconProbe() {
  return <EmptyCard icon={<Blocks className="size-6" />} title="No plugins yet" />;
}
`,
    message:
      "Pass EmptyCard the bare Lucide icon with no size class; the frame sizes it.",
  },
  {
    name: "an EmptyCard title with a trailing period",
    source: `
import { Blocks } from "lucide-react";
import { EmptyCard } from "@/components/empty-card";

export function EmptyCardTitleProbe() {
  return <EmptyCard icon={<Blocks />} title="No plugins yet." />;
}
`,
    message: "An EmptyCard title takes no trailing period.",
  },
] as const;

const EXEMPT_PRIMITIVES = [
  {
    file: "components/disabled-badge.tsx",
    message: PROBES[0].message,
  },
  {
    file: "components/list-skeletons.tsx",
    message: PROBES[1].message,
  },
  {
    file: "components/row-actions-menu.tsx",
    message: PROBES[2].message,
  },
  {
    file: "lib/utils.ts",
    message: PROBES[3].message,
  },
  {
    file: "components/unsaved-changes-guard.tsx",
    message: PROBES[5].message,
  },
] as const;

const EXEMPT_LEGITIMATE_USES = [
  {
    reason: "the Session sidebar row, not a card",
    file: "components/app-sidebar.tsx",
    message: PROBES[2].message,
  },
  {
    reason: "the account menu",
    file: "components/user-menu.tsx",
    message: PROBES[2].message,
  },
  {
    reason: "the notification bell",
    file: "components/notifications-dropdown.tsx",
    message: PROBES[2].message,
  },
  {
    reason: "the theme picker",
    file: "components/mode-toggle.tsx",
    message: PROBES[2].message,
  },
  {
    reason: "the header's settings links",
    file: "components/header.tsx",
    message: PROBES[2].message,
  },
  {
    reason: "the board switcher",
    file: "components/kanban-board.tsx",
    message: PROBES[2].message,
  },
  {
    reason: "the assignee picker",
    file: "components/kanban-card-dialog.tsx",
    message: PROBES[2].message,
  },
  {
    reason: "the vendored prompt-input pickers",
    file: "components/ai-elements/prompt-input.tsx",
    message: PROBES[2].message,
  },
  {
    reason: "the slash-command tier sort",
    file: "lib/slash-commands.ts",
    message: PROBES[3].message,
  },
  {
    reason: "the account trigger's placeholder",
    file: "components/user-menu.tsx",
    message: PROBES[1].message,
  },
  {
    reason: "the model trigger's placeholder",
    file: "components/model-selector-dialog.tsx",
    message: PROBES[1].message,
  },
  {
    reason: "the attached-workspaces count placeholder",
    file: "components/manage-sharing.tsx",
    message: PROBES[1].message,
  },
  {
    reason: "a summary stat's value placeholder",
    file: "app/[orgId]/workspace/[workspaceId]/(sidebar)/page.tsx",
    message: PROBES[1].message,
  },
  {
    reason: "the settings layout's Organization name",
    file: "app/[orgId]/settings/layout.tsx",
    message: PROBES[11].message,
  },
  {
    reason: "the Organization home's name",
    file: "app/[orgId]/(home)/page.tsx",
    message: PROBES[11].message,
  },
  {
    reason: "sign-in, validated by the browser, not a shared schema",
    file: "app/sign-in/sign-in-form.tsx",
    message: PROBES[8].message,
  },
  {
    reason: "sign-up, validated by the browser, not a shared schema",
    file: "app/sign-up/sign-up-form.tsx",
    message: PROBES[8].message,
  },
  {
    reason: "invitation sign-in/register, validated by the browser",
    file: "app/invite/[token]/invitation.tsx",
    message: PROBES[8].message,
  },
  {
    reason: "change password, validated by the browser, not a shared schema",
    file: "components/change-password-form.tsx",
    message: PROBES[8].message,
  },
] as const;

const FORMERLY_RAW_WRITE_EXEMPT = [
  "components/agent-form.tsx",
  "hooks/use-shared-resource-actions.ts",
] as const;

function conventionMessages(result: LintResult) {
  return result.messages.filter(
    (message) => message.ruleId === "no-restricted-syntax",
  );
}

describe("frontend convention lint rules", () => {
  let eslint: ESLint;
  let probeEslint: ESLint;
  let fileResults: LintResult[];

  beforeAll(async () => {
    eslint = new ESLint({ cwd: APP_ROOT });
    probeEslint = new ESLint({
      cwd: APP_ROOT,
      overrideConfig: {
        files: ["**/*.tsx"],
        ...tseslint.configs.disableTypeChecked,
      },
    });
    const realFiles = [
      ...EXEMPT_PRIMITIVES.map(({ file }) => path.join(APP_ROOT, file)),
      ...EXEMPT_LEGITIMATE_USES.map(({ file }) => path.join(APP_ROOT, file)),
    ];
    fileResults = await eslint.lintFiles(realFiles);
  }, 120_000);

  async function configuredRules(file: string): Promise<string> {
    const config = (await eslint.calculateConfigForFile(
      path.join(APP_ROOT, file),
    )) as unknown as { rules?: Record<string, unknown> };
    return JSON.stringify(config.rules?.["no-restricted-syntax"] ?? "");
  }

  it.each(PROBES)(
    "fails $name with the primitive's message",
    async ({ source, message }) => {
      const [result] = await probeEslint.lintText(source, {
        filePath: PROBE_FILE,
      });
      expect(conventionMessages(result).map(({ message }) => message)).toEqual([
        message,
      ]);
    },
  );

  it.each(FORMERLY_RAW_WRITE_EXEMPT)(
    "no longer exempts %s from the raw-write rule",
    async (file) => {
      const rules = await configuredRules(file);
      expect(rules).toContain(RAW_WRITE_MESSAGE);
    },
  );

  it("keeps the write helper itself exempt from the raw-write rule", async () => {
    const rules = await configuredRules("lib/api-write.ts");
    expect(rules).not.toContain(RAW_WRITE_MESSAGE);
  });

  it.each(EXEMPT_PRIMITIVES)(
    "leaves $file exempt from its own rule",
    ({ file, message }) => {
      const result = fileResults.find(
        (candidate) => candidate.filePath === path.join(APP_ROOT, file),
      );
      expect(result, `ESLint did not lint ${file}`).toBeDefined();
      expect(
        conventionMessages(result!).filter(
          (candidate) => candidate.message === message,
        ),
      ).toEqual([]);
    },
  );

  it.each(EXEMPT_LEGITIMATE_USES)(
    "leaves $file ($reason) exempt",
    ({ file, message }) => {
      const result = fileResults.find(
        (candidate) => candidate.filePath === path.join(APP_ROOT, file),
      );
      expect(result, `ESLint did not lint ${file}`).toBeDefined();
      expect(
        conventionMessages(result!).filter(
          (candidate) => candidate.message === message,
        ),
      ).toEqual([]);
    },
  );
});

const RATCHETED_TEST_RULES = [
  "vitest/no-disabled-tests",
  "testing-library/no-node-access",
  "testing-library/no-container",
  "testing-library/no-unnecessary-act",
  "@typescript-eslint/no-unsafe-member-access",
  "@typescript-eslint/no-unnecessary-type-assertion",
  "@typescript-eslint/no-unsafe-assignment",
  "@typescript-eslint/unbound-method",
  "@typescript-eslint/no-unsafe-return",
  "@typescript-eslint/no-base-to-string",
  "@typescript-eslint/no-unsafe-call",
  "@typescript-eslint/no-unsafe-argument",
  "@typescript-eslint/prefer-promise-reject-errors",
] as const;

function ruleSeverity(rules: Record<string, unknown>, rule: string) {
  const entry = rules[rule];
  const level = Array.isArray(entry) ? (entry as unknown[])[0] : entry;
  if (typeof level === "string") return level === "error" ? 2 : 1;
  return typeof level === "number" ? level : undefined;
}

describe("frontend test-file lint ratchet", () => {
  let severities: Record<string, number | undefined>;

  beforeAll(async () => {
    const config = (await new ESLint({ cwd: APP_ROOT }).calculateConfigForFile(
      path.join(APP_ROOT, "components", "list-state.test.tsx"),
    )) as Linter.Config | undefined;
    const rules: Record<string, unknown> = config?.rules ?? {};
    severities = Object.fromEntries(
      RATCHETED_TEST_RULES.map((rule) => [rule, ruleSeverity(rules, rule)]),
    );
  }, 120_000);

  it.each(RATCHETED_TEST_RULES)("keeps %s an error in test files", (rule) => {
    expect(severities[rule]).toBe(2);
  });

  it("gives the lint script no warnings allowance", () => {
    const manifest = JSON.parse(
      readFileSync(path.join(APP_ROOT, "package.json"), "utf8"),
    ) as PackageManifest;
    const allowance = /--max-warnings[= ](\d+)/.exec(manifest.scripts.lint);
    expect(allowance ? Number(allowance[1]) : 0).toBe(0);
  });
});
