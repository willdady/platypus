import type { CodeHighlighterPlugin, ThemeInput } from "@streamdown/code";
import type { DiagramPlugin, MermaidConfig } from "@streamdown/mermaid";
import { loadsRemoteImage, MERMAID_SAFETY } from "./mermaid-safety";
import {
  DARK_ROOT_STYLE,
  darkMermaidTheme,
  lightMermaidTheme,
  namesStockTheme,
} from "./mermaid-theme";

// why: @streamdown/code's own default; each highlight call carries the real themes
const codeThemes: [ThemeInput, ThemeInput] = ["github-light", "github-dark"];

// why: Streamdown calls both from effects, so the server build can leave them out
function browserOnly() {
  return Promise.reject(new Error("Browser only"));
}

let code: CodeHighlighterPlugin | undefined;
let codeLoad: Promise<CodeHighlighterPlugin> | undefined;
function loadCode() {
  return (codeLoad ??=
    typeof window === "undefined"
      ? browserOnly()
      : import("@streamdown/code").then((m) => (code = m.code)));
}

// why: proxies keep shiki and mermaid off every page that renders a message
export const lazyCode: CodeHighlighterPlugin = {
  name: "shiki",
  type: "code-highlighter",
  getThemes: () => codeThemes,
  // why: Streamdown reads neither; answer as the real plugin will once loaded
  supportsLanguage: (language) => code?.supportsLanguage(language) ?? true,
  getSupportedLanguages: () => code?.getSupportedLanguages() ?? [],
  highlight(options, callback) {
    if (code) return code.highlight(options, callback);
    loadCode()
      .then((loaded) => {
        const result = loaded.highlight(options, callback);
        if (result) callback?.(result);
      })
      // why: a failed load leaves the block plain text, as it is while loading
      .catch((error) => console.error("Failed to load the highlighter", error));
    return null;
  },
};

// why: the themes are tuned to these; Mermaid 12 defaults to "elk" and "neo"
const MERMAID_STYLE: MermaidConfig = { layout: "dagre", look: "classic" };

let mermaidLoad: Promise<DiagramPlugin> | undefined;
function loadMermaid() {
  return (mermaidLoad ??=
    typeof window === "undefined"
      ? browserOnly()
      : import("@streamdown/mermaid").then((m) => m.mermaid));
}

function lazyMermaid(
  theme: MermaidConfig,
  stockTheme: MermaidConfig,
  rootStyle?: string,
): DiagramPlugin {
  return {
    name: "mermaid",
    type: "diagram",
    language: "mermaid",
    getMermaid: (config) => ({
      initialize: (next) => {
        void loadMermaid().then((plugin) =>
          plugin.getMermaid().initialize({
            ...MERMAID_STYLE,
            ...theme,
            ...next,
            ...MERMAID_SAFETY,
          }),
        );
      },
      render: async (id, source) => {
        if (loadsRemoteImage(source)) {
          throw new Error(
            "This diagram loads an image, which Platypus blocks. Remove the image to show the diagram.",
          );
        }
        const plugin = await loadMermaid();
        const { svg } = await plugin
          .getMermaid({
            ...MERMAID_STYLE,
            ...(namesStockTheme(source) ? stockTheme : theme),
            ...config,
            ...MERMAID_SAFETY,
          })
          .render(id, source);
        if (!rootStyle) return { svg };
        // why: Mermaid's own themeCSS cannot style the root element
        const style = `<style>#${id}{${rootStyle}}</style>`;
        return { svg: svg.replace(/<\/svg>\s*$/, `${style}</svg>`) };
      },
    }),
  };
}

// why: the theme lives in the plugin because Streamdown's memo ignores its mermaid prop
export const lightPlugins = {
  code: lazyCode,
  mermaid: lazyMermaid(lightMermaidTheme, { theme: "default" }),
};
export const darkPlugins = {
  code: lazyCode,
  mermaid: lazyMermaid(darkMermaidTheme, { theme: "dark" }, DARK_ROOT_STYLE),
};
