import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/font/google", () => ({
  Geist: () => ({ variable: "font-sans" }),
  Geist_Mono: () => ({ variable: "font-mono" }),
}));

import GlobalError from "./global-error";

describe("global-error", () => {
  it("renders a whole document of its own, with full height, theme and fonts", () => {
    const html = renderToStaticMarkup(
      <GlobalError error={new Error("layout threw")} retry={vi.fn()} />,
    );

    expect(html).toMatch(/^<html lang="en"/);
    expect(html).toContain("<body");
    expect(html).toContain("font-sans font-mono antialiased");
    expect(html).toContain("h-dvh overflow-y-auto");
    expect(html).toContain("min-h-full items-center justify-center");
    expect(html).toContain("Couldn&#x27;t load this page");
    expect(html).toContain("Try again");
    expect(html).not.toContain("skip-link");
  });
});
