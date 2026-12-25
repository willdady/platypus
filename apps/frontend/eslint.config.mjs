import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import vitest from "@vitest/eslint-plugin";
import testingLibrary from "eslint-plugin-testing-library";
import jestDom from "eslint-plugin-jest-dom";
import betterTailwindcss from "eslint-plugin-better-tailwindcss";
import tseslint from "typescript-eslint";

const DIRECTIVE = /^\s*(eslint-|@ts-|prettier-ignore|global\s)|^\/\s*</;

const noComments = {
  meta: { type: "suggestion", schema: [] },
  create(context) {
    return {
      Program() {
        for (const c of context.sourceCode.getAllComments()) {
          if (DIRECTIVE.test(c.value)) continue;
          if (c.type === "Line" && /^ why: \S/.test(c.value)) continue;
          context.report({
            loc: c.loc,
            message:
              'Comments are banned in apps/frontend except directives and a one-line "// why: …".',
          });
        }
      },
    };
  },
};

const TS_FILES = ["**/*.ts", "**/*.tsx"];
const TEST_FILES = ["**/*.test.ts", "**/*.test.tsx"];

const RAW_WRITE_FETCH = {
  selector:
    "CallExpression[callee.name='fetch']:has(Property[key.name='method'][value.value!='GET'])",
  message:
    "Writes go through writeEntity()/writeAt() in lib/api-write.ts, not a raw fetch() — see ADR-0010 and #563.",
};

const HAND_BUILT_ORG_PATH = {
  selector:
    "TemplateLiteral[quasis.0.value.raw=/^\\/organizations\\//]:not(TaggedTemplateExpression > .quasi)",
  message:
    "Build backend paths with scopedUrl()/scopedPath() from lib/api-write.ts (or backendPath on the server), not a template literal.",
};

const TOP_LEVEL_FUNCTION_DECLARATIONS = {
  selector:
    ":matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression)",
  message:
    "Declare top-level functions and components with `function`, not a const arrow.",
};

const DISABLED_BADGE = {
  selector:
    ":matches(JSXElement[openingElement.name.name='Badge']:has(JSXText[value=/^\\s*Disabled\\s*$/]), JSXElement[openingElement.name.name='Badge']:has(JSXExpressionContainer > Literal[value='Disabled']))",
  message:
    "Render a disabled item's badge with DisabledBadge from components/disabled-badge, not a hand-built Badge.",
};

const HAND_BUILT_LOADING_REGION = {
  selector:
    ":matches(JSXOpeningElement:has(JSXAttribute[name.name='aria-label'][value.value=/^Loading /]), JSXOpeningElement:has(JSXAttribute[name.name='aria-label'][value.expression.quasis.0.value.raw=/^Loading /]))",
  message:
    'Wrap a skeleton in LoadingRegion from components/list-skeletons (label="Loading …"), not an aria-label of your own.',
};

const HAND_BUILT_ROW_ACTIONS_MENU = {
  selector: "JSXOpeningElement[name.name='DropdownMenu']",
  message:
    "Build a list row's ⋮ menu with RowActionsMenu from components/row-actions-menu, not DropdownMenu primitives.",
};

const INLINE_NAME_SORT = {
  selector:
    "CallExpression[callee.property.name=/^(sort|toSorted)$/]:has(CallExpression[callee.property.name='localeCompare'][callee.object.property.name='name'])",
  message:
    "Sort by name with sortByName() from lib/utils, not an inline comparator.",
};

const RAW_HARD_NAVIGATE = {
  selector:
    "AssignmentExpression[left.object.object.name='window'][left.object.property.name='location'][left.property.name='href']",
  message:
    "Load a full document with hardNavigate() from components/unsaved-changes-guard, not window.location.href, so the unsaved-changes prompt doesn't fire over it.",
};

const HAND_CALLED_SUCCESS_TOAST = {
  selector:
    "CallExpression[callee.name=/^use(EntityForm|EntityDelete)$/] Property[key.name='onSuccess'] CallExpression[callee.object.name='toast'][callee.property.name='success']",
  message:
    "Pass successMessage to useEntityForm/useEntityDelete instead of calling toast.success in onSuccess.",
};

const GHOST_CANCEL = {
  selector:
    "JSXElement[openingElement.name.name=/Dialog/] JSXElement[openingElement.name.name='Button']:has(JSXAttribute[name.name='variant'][value.value='ghost']):has(JSXText[value=/^\\s*Cancel\\s*$/])",
  message: 'A dialog\'s Cancel Button is variant="outline", never ghost.',
};

const VALIDATING_FORM = {
  selector:
    "JSXOpeningElement[name.name='form']:not(:has(JSXAttribute[name.name='noValidate']))",
  message:
    "Set noValidate on a <form>: the shared schemas own validation, so browser bubbles must not block a save.",
};

const UNTYPED_BUTTON_IN_FORM = {
  selector:
    "JSXElement[openingElement.name.name='form'] JSXOpeningElement[name.name='Button']:not(:has(JSXAttribute[name.name=/^(type|asChild)$/]))",
  message:
    'Give a Button inside a <form> an explicit type ("submit" for the save, "button" otherwise); an untyped Button submits the form.',
};

const UNICODE_PENDING_ELLIPSIS = {
  selector:
    ":matches(Literal[value=/^(Saving|Updating|Deleting|Creating|Adding)…$/], JSXText[value=/^\\s*(Saving|Updating|Deleting|Creating|Adding)…\\s*$/])",
  message:
    'A pending button label uses the ASCII ellipsis: "Saving...", not "Saving…".',
};

const READ_FOR_LABEL = {
  selector: "CallExpression[callee.name='readForLabel']",
  message:
    'readForLabel is not for edit pages: give an edit page a fixed metadata title ("Edit Agent") instead.',
};

const EMPTY_CARD_ICON_SIZE = {
  selector:
    "JSXOpeningElement[name.name='EmptyCard'] > JSXAttribute[name.name='icon'] JSXAttribute[name.name='className'][value.value=/(^|\\s)(size|h|w)-/]",
  message:
    "Pass EmptyCard the bare Lucide icon with no size class; the frame sizes it.",
};

const EMPTY_CARD_TITLE_PERIOD = {
  selector:
    "JSXOpeningElement[name.name='EmptyCard'] > JSXAttribute[name.name='title'][value.value=/\\.$/]",
  message: "An EmptyCard title takes no trailing period.",
};

const SYNTAX_RULES = {
  topLevelFunctions: TOP_LEVEL_FUNCTION_DECLARATIONS,
  rawWriteFetch: RAW_WRITE_FETCH,
  handBuiltOrgPath: HAND_BUILT_ORG_PATH,
  disabledBadge: DISABLED_BADGE,
  loadingRegion: HAND_BUILT_LOADING_REGION,
  rowActionsMenu: HAND_BUILT_ROW_ACTIONS_MENU,
  sortByName: INLINE_NAME_SORT,
  hardNavigate: RAW_HARD_NAVIGATE,
  successToast: HAND_CALLED_SUCCESS_TOAST,
  ghostCancel: GHOST_CANCEL,
  formNoValidate: VALIDATING_FORM,
  untypedFormButton: UNTYPED_BUTTON_IN_FORM,
  pendingEllipsis: UNICODE_PENDING_ELLIPSIS,
  readForLabel: READ_FOR_LABEL,
  emptyCardIconSize: EMPTY_CARD_ICON_SIZE,
  emptyCardTitlePeriod: EMPTY_CARD_TITLE_PERIOD,
};

function syntaxRules(...exempt) {
  return [
    "error",
    ...Object.entries(SYNTAX_RULES)
      .filter(([name]) => !exempt.includes(name))
      .map(([, rule]) => rule),
  ];
}

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...tseslint.configs.recommendedTypeChecked.map((config) => ({
    ...config,
    files: TS_FILES,
  })),
  {
    settings: {
      react: {
        // why: "detect" calls context.getFilename(), gone in ESLint 10; unpin once eslint-plugin-react supports it
        version: "19.2",
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { ignoreRestSiblings: true },
      ],
      "jsx-a11y/click-events-have-key-events": "error",
      "jsx-a11y/no-static-element-interactions": "error",
      "jsx-a11y/label-has-associated-control": [
        "error",
        {
          labelComponents: ["Label", "FieldLabel"],
          assert: "htmlFor",
        },
      ],
      "jsx-a11y/no-autofocus": "warn",
    },
  },
  {
    plugins: { local: { rules: { "no-comments": noComments } } },
    rules: { "local/no-comments": "error" },
  },
  {
    files: TS_FILES,
    languageOptions: {
      parserOptions: {
        // why: projectService only finds the nearest tsconfig.json, which excludes the test files
        project: ["./tsconfig.json", "./tsconfig.test.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { disallowTypeAnnotations: false },
      ],
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: { attributes: false } },
      ],
    },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    ignores: ["lib/api-write.ts"],
    rules: {
      "no-restricted-syntax": syntaxRules(),
    },
  },
  {
    files: ["lib/api-write.ts"],
    rules: {
      "no-restricted-syntax": syntaxRules("rawWriteFetch", "handBuiltOrgPath"),
    },
  },
  {
    files: ["components/disabled-badge.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("disabledBadge") },
  },
  {
    files: ["components/list-skeletons.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("loadingRegion") },
  },
  {
    files: ["components/row-actions-menu.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: ["components/app-sidebar.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: ["components/notifications-dropdown.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: ["components/mode-toggle.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: ["components/header.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: ["components/workspace-switcher.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: ["components/agent-session-switcher.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: ["components/kanban-board.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: ["components/kanban-card-dialog.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: ["components/ai-elements/**"],
    rules: { "no-restricted-syntax": syntaxRules("rowActionsMenu") },
  },
  {
    files: TEST_FILES,
    rules: {
      "no-restricted-syntax": syntaxRules("rowActionsMenu", "formNoValidate"),
    },
  },
  {
    files: ["components/unsaved-changes-guard.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("hardNavigate") },
  },
  {
    files: [
      "app/\\[orgId\\]/settings/layout.tsx",
      "app/\\[orgId\\]/(home)/page.tsx",
    ],
    rules: { "no-restricted-syntax": syntaxRules("readForLabel") },
  },
  {
    files: [
      "app/sign-in/sign-in-form.tsx",
      "app/sign-up/sign-up-form.tsx",
      "app/invite/\\[token\\]/invitation.tsx",
      "components/change-password-form.tsx",
    ],
    rules: { "no-restricted-syntax": syntaxRules("formNoValidate") },
  },
  {
    files: ["lib/utils.ts"],
    rules: { "no-restricted-syntax": syntaxRules("sortByName") },
  },
  {
    files: ["lib/slash-commands.ts"],
    rules: { "no-restricted-syntax": syntaxRules("sortByName") },
  },
  {
    files: ["components/user-menu.tsx"],
    rules: {
      "no-restricted-syntax": syntaxRules("rowActionsMenu", "loadingRegion"),
    },
  },
  {
    files: ["components/model-selector-dialog.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("loadingRegion") },
  },
  {
    files: ["components/manage-sharing.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("loadingRegion") },
  },
  {
    files: ["app/\\[orgId\\]/workspace/\\[workspaceId\\]/(sidebar)/page.tsx"],
    rules: { "no-restricted-syntax": syntaxRules("loadingRegion") },
  },
  {
    plugins: { "better-tailwindcss": betterTailwindcss },
    settings: {
      "better-tailwindcss": { entryPoint: "app/globals.css" },
    },
    rules: {
      "better-tailwindcss/enforce-shorthand-classes": "error",
      "better-tailwindcss/no-restricted-classes": [
        "error",
        {
          restrict: [
            {
              pattern: "^(.*:)?space-y-.*$",
              message: "Use `flex flex-col gap-*` instead of `space-y-*`.",
            },
          ],
        },
      ],
    },
  },
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@platypus/backend", "@platypus/backend/*"],
              message:
                "The frontend must not import backend source; shared types live in @platypus/schemas.",
            },
            {
              regex: "^(\\.\\./)+(apps/)?backend(/|$)",
              message:
                "The frontend must not import backend source; shared types live in @platypus/schemas.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["components/**/*.ts", "components/**/*.tsx"],
    ignores: [
      ...TEST_FILES,
      "components/auth-provider.tsx",
      "components/unsaved-changes-guard.tsx",
      "components/ui/**",
      "components/ai-elements/**",
    ],
    rules: {
      "no-restricted-exports": [
        "error",
        { restrictedNamedExportsPattern: "^use[A-Z]" },
      ],
    },
  },
  {
    files: ["lib/**/*.ts", "lib/**/*.tsx"],
    ignores: TEST_FILES,
    rules: {
      "no-restricted-exports": [
        "error",
        { restrictedNamedExportsPattern: "^[A-Z][a-z]" },
      ],
    },
  },
  {
    files: TEST_FILES,
    plugins: { vitest },
    rules: {
      ...vitest.configs.recommended.rules,
      "vitest/expect-expect": [
        "error",
        { assertFunctionNames: ["expect", "expect*"] },
      ],
      "vitest/no-focused-tests": "error",
      "vitest/no-disabled-tests": "error",
    },
  },
  {
    files: TEST_FILES,
    ...testingLibrary.configs["flat/react"],
  },
  {
    files: TEST_FILES,
    rules: {
      "testing-library/prefer-screen-queries": "error",
      "testing-library/no-node-access": "error",
      "testing-library/no-container": "error",
      "testing-library/no-unnecessary-act": "error",
      "testing-library/render-result-naming-convention": "off",
    },
  },
  {
    files: TEST_FILES,
    ...jestDom.configs["flat/recommended"],
  },
  {
    files: TEST_FILES,
    rules: {
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/unbound-method": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "@typescript-eslint/no-base-to-string": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/prefer-promise-reject-errors": "error",
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
  ]),
]);

export default eslintConfig;
