import { describe, it, expect } from "vitest";
import { parseArtifactTab, parseArtifactVersion } from "./artifact-params";

describe("parseArtifactTab", () => {
  it("accepts preview and code", () => {
    expect(parseArtifactTab("preview")).toBe("preview");
    expect(parseArtifactTab("code")).toBe("code");
  });

  it("ignores missing and unparseable values", () => {
    expect(parseArtifactTab(null)).toBeUndefined();
    expect(parseArtifactTab("")).toBeUndefined();
    expect(parseArtifactTab("bogus")).toBeUndefined();
  });
});

describe("parseArtifactVersion", () => {
  it("accepts a positive decimal integer", () => {
    expect(parseArtifactVersion("1")).toBe(1);
    expect(parseArtifactVersion("12")).toBe(12);
  });

  it("ignores missing and non-positive-integer values", () => {
    expect(parseArtifactVersion(null)).toBeUndefined();
    expect(parseArtifactVersion("")).toBeUndefined();
    expect(parseArtifactVersion("0")).toBeUndefined();
    expect(parseArtifactVersion("-1")).toBeUndefined();
    expect(parseArtifactVersion("1.5")).toBeUndefined();
    expect(parseArtifactVersion("1e2")).toBeUndefined();
    expect(parseArtifactVersion("1x")).toBeUndefined();
    expect(parseArtifactVersion("bogus")).toBeUndefined();
  });
});
