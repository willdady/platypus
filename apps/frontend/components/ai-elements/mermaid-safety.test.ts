import { describe, it, expect, vi } from "vitest";

const { getMermaid, draw } = vi.hoisted(() => {
  const draw = vi.fn(() => Promise.resolve({ svg: "<svg></svg>" }));
  return { draw, getMermaid: vi.fn(() => ({ render: draw })) };
});
vi.mock("@streamdown/mermaid", () => ({ mermaid: { getMermaid } }));

import { darkPlugins, lightPlugins } from "./lazy-streamdown-plugins";
import { loadsRemoteImage, MERMAID_SAFETY } from "./mermaid-safety";

describe("loadsRemoteImage", () => {
  it.each([
    ["an image shape", 'flowchart TD\nA@{ img: "https://x.test/a.png" }'],
    [
      "an image shape over several lines",
      'flowchart TD\nA@{\n  label: "a"\n  img: "https://x.test/a.png"\n}',
    ],
    [
      "an escaped image key",
      'flowchart TD\nA@{ "\\x69mg": "https://x.test/a.png" }',
    ],
    [
      "a background image",
      "classDiagram\nclass A\nstyle A background:url(//x.test/a.png)",
    ],
    [
      "an escaped background image",
      "stateDiagram-v2\nclassDef c background:u\\72l(//x.test/a.png)",
    ],
    [
      "an image-set",
      'stateDiagram-v2\nclassDef c background:image-set("//x.test/a.png" 1x)',
    ],
  ])("finds %s", (_name, source) => {
    expect(loadsRemoteImage(source)).toBe(true);
  });

  it.each([
    ["a plain chart", "flowchart TD\nA-->B"],
    ["another shape", 'flowchart TD\nA@{ shape: diamond, label: "Go?" }'],
    ["colours", "flowchart TD\nA-->B\nstyle A fill:#f9f,stroke:rgb(1,2,3)"],
    ["a link", 'flowchart TD\nA-->B\nclick A href "https://x.test/"'],
    ["a method called url", "classDiagram\nclass A {\n  +url() string\n}"],
  ])("allows %s", (_name, source) => {
    expect(loadsRemoteImage(source)).toBe(false);
  });
});

describe.each([
  ["light", lightPlugins],
  ["dark", darkPlugins],
])("the %s diagram plugin", (_name, { mermaid }) => {
  it("draws with the image settings, whatever config it is given", async () => {
    await mermaid
      .getMermaid({ secure: [], dompurifyConfig: {} })
      .render("m", "flowchart TD\nA-->B");

    expect(getMermaid).toHaveBeenLastCalledWith(
      expect.objectContaining(MERMAID_SAFETY),
    );
  });

  it("refuses to draw a diagram that loads an image", async () => {
    draw.mockClear();

    await expect(
      mermaid
        .getMermaid()
        .render("m", 'flowchart TD\nA@{ img: "https://x.test/a.png" }'),
    ).rejects.toThrow("This diagram loads an image");
    expect(draw).not.toHaveBeenCalled();
  });
});
