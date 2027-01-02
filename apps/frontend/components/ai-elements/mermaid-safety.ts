import type { MermaidConfig } from "@streamdown/mermaid";

// why: a diagram comes from an Agent, and a remote image in it sends its URL out as soon as it renders
export const MERMAID_SAFETY: MermaidConfig = {
  // why: Mermaid's own list, plus the settings a diagram could load or re-allow an image with
  secure: [
    "secure",
    "securityLevel",
    "startOnLoad",
    "maxTextSize",
    "suppressErrorRendering",
    "maxEdges",
    "themeCSS",
    "fontFamily",
    "altFontFamily",
    "dompurifyConfig",
  ],
  dompurifyConfig: {
    FORBID_TAGS: [
      "style",
      "img",
      "image",
      "picture",
      "source",
      "video",
      "audio",
      "svg",
      "use",
    ],
    FORBID_ATTR: ["style", "srcset", "poster", "background"],
  },
};

function fromHex(hex: string) {
  const code = parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : "";
}

function decodeYaml(source: string) {
  return source
    .replace(/\\\r?\n\s*/g, "")
    .replace(/\\(?:x[\da-f]{2}|u[\da-f]{4}|U[\da-f]{8})/gi, (escape) =>
      fromHex(escape.slice(2)),
    );
}

function decodeCss(source: string) {
  return source
    .replace(/\\([\da-f]{1,6})[ \t]?/gi, (_escape, hex: string) => fromHex(hex))
    .replace(/\\([^\n])/g, "$1");
}

const IMAGE_SHAPE = /@\{[^]*\bimg\b/i;
const IMAGE_STYLE =
  /(?:style|classDef)\b[^\n]*(?:url|src|image|image-set|cross-fade)\s*\(/i;

// why: Mermaid loads these while it draws, and has no setting that stops it
export function loadsRemoteImage(source: string): boolean {
  return (
    IMAGE_SHAPE.test(source) ||
    IMAGE_SHAPE.test(decodeYaml(source)) ||
    IMAGE_STYLE.test(source) ||
    IMAGE_STYLE.test(decodeCss(source))
  );
}
