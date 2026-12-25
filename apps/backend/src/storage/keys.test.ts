import { describe, it, expect } from "vitest";
import {
  agentAvatarStorageKey,
  agentIdOfAvatarKey,
  isValidStorageKey,
  assertValidStorageKey,
  assertValidStoragePrefix,
  agentSessionStorageKeyPrefix,
  workspaceStorageKeyPrefix,
  organizationStorageKeyPrefix,
  isSkillStorageKey,
  reducedImageStorageKey,
} from "./keys.ts";
import { ValidationError } from "../errors.ts";

describe("storage keys", () => {
  describe("isValidStorageKey", () => {
    it("accepts the File part key shape", () => {
      expect(isValidStorageKey("org-1/ws-1/chat-1/msg-1/0-abc12345.png")).toBe(
        true,
      );
    });

    it("accepts the Agent avatar key shape", () => {
      expect(isValidStorageKey("agents/agent-1/avatar-V1StGX_R7.webp")).toBe(
        true,
      );
    });

    it("accepts a single-segment key", () => {
      expect(isValidStorageKey("file.png")).toBe(true);
    });

    it.each([
      ["empty", ""],
      ["parent segment", "../secret/creds.txt"],
      ["nested parent segment", "org-1/ws-1/../../../etc/passwd"],
      ["trailing parent segment", "org-1/ws-1/.."],
      ["current-dir segment", "org-1/./ws-1"],
      ["absolute", "/etc/passwd"],
      ["empty segment", "org-1//ws-1"],
      ["trailing slash", "org-1/ws-1/"],
      ["percent-encoded separator", "..%2f..%2fetc%2fpasswd"],
      ["percent-encoded dot", "%2e%2e/secret"],
      ["backslash separator", "..\\..\\windows\\win.ini"],
      ["NUL byte", "org-1/ws-1\0.png"],
      ["newline", "org-1/ws-1\n.png"],
      ["space", "org 1/ws-1.png"],
      ["tilde", "~/.ssh/id_rsa"],
    ])("rejects %s", (_label, key) => {
      expect(isValidStorageKey(key)).toBe(false);
    });

    it("rejects a key longer than the cap", () => {
      expect(isValidStorageKey("a".repeat(1025))).toBe(false);
    });
  });

  describe("assertValidStorageKey", () => {
    it("passes a valid key", () => {
      expect(() =>
        assertValidStorageKey("org-1/ws-1/chat-1/msg-1/0-abc12345.png"),
      ).not.toThrow();
    });

    it("throws ValidationError so the seam answers 400", () => {
      expect(() => assertValidStorageKey("../secret")).toThrow(ValidationError);
    });
  });

  describe("isSkillStorageKey", () => {
    it.each(["o/skills/s/u/f", "o/SKILLS/s/u/f"])("matches %s", (key) => {
      expect(isSkillStorageKey(key)).toBe(true);
    });

    it("does not match a File part key", () => {
      expect(isSkillStorageKey("o/ws-1/c/m/0-a.png")).toBe(false);
    });
  });

  describe("scope prefixes", () => {
    const scope = {
      orgId: "org-1",
      workspaceId: "ws-1",
      agentSessionId: "chat-1",
    };

    it("nests Session under Workspace under Organization", () => {
      expect(organizationStorageKeyPrefix(scope)).toBe("org-1/");
      expect(workspaceStorageKeyPrefix(scope)).toBe("org-1/ws-1/");
      expect(agentSessionStorageKeyPrefix(scope)).toBe("org-1/ws-1/chat-1/");
    });
  });

  describe("assertValidStoragePrefix", () => {
    it.each(["o/", "o/w/", "org-1/ws-1/chat-1/"])("passes %s", (prefix) => {
      expect(() => assertValidStoragePrefix(prefix)).not.toThrow();
    });

    it.each([
      ["empty", ""],
      ["root", "/"],
      ["no trailing slash", "o/w"],
      ["parent segment", "o/../x/"],
      ["absolute", "/o/"],
      ["empty segment", "o//"],
    ])("throws for %s", (_label, prefix) => {
      expect(() => assertValidStoragePrefix(prefix)).toThrow(ValidationError);
    });
  });

  describe("Agent avatar keys", () => {
    it("round-trips the Agent id", () => {
      const key = agentAvatarStorageKey("agent-1", "abc");
      expect(key).toBe("agents/agent-1/avatar-abc.webp");
      expect(agentIdOfAvatarKey(key)).toBe("agent-1");
    });

    it.each([
      ["another file", "agents/agent-1/notes.txt"],
      ["a nested file", "agents/agent-1/avatar-x/y.webp"],
      ["no file", "agents/agent-1"],
      ["another prefix", "org-1/agent-1/avatar-abc.webp"],
    ])("rejects %s", (_label, key) => {
      expect(agentIdOfAvatarKey(key)).toBeNull();
    });
  });

  describe("reduced image keys", () => {
    it("keeps the original's directory and sits beside it", () => {
      expect(
        reducedImageStorageKey("org-1/ws-1/chat-1/msg-1/1-abc12345.png"),
      ).toBe("org-1/ws-1/chat-1/msg-1/1-abc12345.model-v1");
    });

    it("replaces only the final extension", () => {
      expect(reducedImageStorageKey("o/w/c/m/a.b.jpg")).toBe(
        "o/w/c/m/a.b.model-v1",
      );
    });
  });
});
