import { afterEach, describe, expect, it } from "vitest";
import { mockLogger } from "../test-setup.ts";
import {
  a2aSettings,
  acquireA2aFollowerSlot,
  validateA2aSettings,
} from "./a2a-call.ts";

describe("a2a settings", () => {
  it("reads A2A_MAX_CONCURRENT_RUNS and fixes the body and follower caps", () => {
    expect(
      a2aSettings({
        A2A_MAX_CONCURRENT_RUNS: "3",
        A2A_MAX_BODY_BYTES: "64",
        A2A_MAX_CONCURRENT_STREAMS: "1",
      }),
    ).toEqual({
      maxConcurrentRuns: 3,
      maxConcurrentStreams: 100,
      maxBodyBytes: 1048576,
    });
  });

  it("ignores malformed values of the removed caps", () => {
    expect(
      a2aSettings({
        A2A_MAX_BODY_BYTES: "banana",
        A2A_MAX_CONCURRENT_STREAMS: "0",
      }),
    ).toEqual({
      maxConcurrentRuns: 10,
      maxConcurrentStreams: 100,
      maxBodyBytes: 1048576,
    });
  });

  it("reports the fixed caps at boot", () => {
    validateA2aSettings();

    expect(mockLogger.info).toHaveBeenCalledWith(
      {
        maxConcurrentRuns: 10,
        maxConcurrentStreams: 100,
        maxBodyBytes: 1048576,
      },
      "A2A configured",
    );
  });
});

describe("A2A follower slots", () => {
  const acquired: (() => void)[] = [];

  afterEach(() => {
    for (const release of acquired.splice(0)) release();
  });

  const take = (tokenId: string): (() => void) | null => {
    const release = acquireA2aFollowerSlot(tokenId);
    if (release) acquired.push(release);
    return release;
  };

  it("gives one token at most 10 follower slots", () => {
    for (let i = 0; i < 10; i++) expect(take("token-a")).not.toBeNull();

    expect(take("token-a")).toBeNull();
    expect(take("token-b")).not.toBeNull();
  });

  it("caps all tokens together at 100 followers and frees a released slot", () => {
    for (let token = 0; token < 10; token++) {
      for (let i = 0; i < 10; i++) {
        expect(take(`token-${token}`)).not.toBeNull();
      }
    }

    expect(take("token-overflow")).toBeNull();

    acquired.pop()?.();
    expect(take("token-overflow")).not.toBeNull();
  });
});
