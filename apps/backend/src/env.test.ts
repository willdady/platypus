import { describe, expect, it } from "vitest";
import { databaseUrl, parseEnv, stillSetRemovedEnvVars } from "./env.ts";

const valid = {
  DATABASE_URL: "postgres://u:p@db:5432/platypus",
  BETTER_AUTH_URL: "http://localhost:4001",
  FRONTEND_URL: "http://localhost:3001",
};

describe("parseEnv", () => {
  it("applies the defaults to a minimal environment", () => {
    const env = parseEnv(valid);
    expect(env.PORT).toBe(4001);
    expect(env.SCHEDULE_MAX_CONCURRENT).toBe(5);
    expect(env.STORAGE_BACKEND).toBe("disk");
    expect(env.EGRESS_ALLOW_PRIVATE_NETWORKS).toBe(true);
    expect(env.BEDROCK_ALLOW_AMBIENT_CREDENTIALS).toBe(false);
  });

  it("enables Bedrock ambient credentials only when explicitly opted in", () => {
    expect(
      parseEnv({
        ...valid,
        BEDROCK_ALLOW_AMBIENT_CREDENTIALS: "true",
      }).BEDROCK_ALLOW_AMBIENT_CREDENTIALS,
    ).toBe(true);
    expect(() =>
      parseEnv({ ...valid, BEDROCK_ALLOW_AMBIENT_CREDENTIALS: "yes" }),
    ).toThrow(/BEDROCK_ALLOW_AMBIENT_CREDENTIALS/);
  });

  it("refuses a missing required variable", () => {
    expect(() => parseEnv({})).toThrow(
      /DATABASE_URL.*BETTER_AUTH_URL.*FRONTEND_URL/,
    );
  });

  it("defaults ALLOWED_ORIGINS to the origin of FRONTEND_URL, dropping any path", () => {
    expect(parseEnv(valid).ALLOWED_ORIGINS).toEqual(["http://localhost:3001"]);
    expect(
      parseEnv({
        ...valid,
        FRONTEND_URL: "https://chat.example.com/platypus/app?tab=1",
      }).ALLOWED_ORIGINS,
    ).toEqual(["https://chat.example.com"]);
  });

  it.each(["DATABASE_URL", "BETTER_AUTH_URL", "FRONTEND_URL"])(
    "refuses to boot without %s rather than falling back to a default",
    (name) => {
      const source = { ...valid };
      delete source[name as keyof typeof source];

      expect(() => parseEnv(source)).toThrow(
        new RegExp(`${name}: is required`),
      );
    },
  );

  it("refuses a malformed deployment URL, naming the variable", () => {
    expect(() =>
      parseEnv({ ...valid, BETTER_AUTH_URL: "api.example.com" }),
    ).toThrow(/BETTER_AUTH_URL/);
    expect(() => parseEnv({ ...valid, FRONTEND_URL: "not a url" })).toThrow(
      /FRONTEND_URL/,
    );
  });

  it("refuses a DATABASE_URL that is not a Postgres connection string", () => {
    expect(() =>
      parseEnv({ ...valid, DATABASE_URL: "mysql://u@db/x" }),
    ).toThrow(/DATABASE_URL/);
    expect(() =>
      parseEnv({ ...valid, DATABASE_URL: "db:5432/platypus" }),
    ).toThrow(/DATABASE_URL/);
  });

  it("defaults sign-up to invitation-only", () => {
    expect(parseEnv(valid).REQUIRE_INVITATION_TO_SIGN_UP).toBe(true);
    expect(
      parseEnv({ ...valid, REQUIRE_INVITATION_TO_SIGN_UP: "false" })
        .REQUIRE_INVITATION_TO_SIGN_UP,
    ).toBe(false);
  });

  it("refuses a non-numeric interval instead of becoming NaN", () => {
    expect(() =>
      parseEnv({ ...valid, CHAT_PER_STEP_TIMEOUT_MS: "1m" }),
    ).toThrow(/CHAT_PER_STEP_TIMEOUT_MS/);
  });

  it("refuses zero where a positive number is required", () => {
    expect(() => parseEnv({ ...valid, INVITATION_EXPIRY_DAYS: "0" })).toThrow(
      /INVITATION_EXPIRY_DAYS/,
    );
  });

  it("accepts SCHEDULE_MAX_CONCURRENT=0, which pauses Cron Triggers", () => {
    expect(
      parseEnv({ ...valid, SCHEDULE_MAX_CONCURRENT: "0" })
        .SCHEDULE_MAX_CONCURRENT,
    ).toBe(0);
  });

  it("defaults MAX_AUTOMATIC_TURNS to 10 and accepts 0 to turn it off", () => {
    expect(parseEnv(valid).MAX_AUTOMATIC_TURNS).toBe(10);
    expect(
      parseEnv({ ...valid, MAX_AUTOMATIC_TURNS: "   " }).MAX_AUTOMATIC_TURNS,
    ).toBe(10);
    expect(
      parseEnv({ ...valid, MAX_AUTOMATIC_TURNS: "0" }).MAX_AUTOMATIC_TURNS,
    ).toBe(0);
    for (const invalid of ["abc", "-1", "1.5"]) {
      expect(() =>
        parseEnv({ ...valid, MAX_AUTOMATIC_TURNS: invalid }),
      ).toThrow(/MAX_AUTOMATIC_TURNS/);
    }
  });

  it("names every invalid variable at once", () => {
    expect(() =>
      parseEnv({
        ...valid,
        PORT: "abc",
        STORAGE_BACKEND: "nfs",
        TIMEZONE: "Mars/Base",
      }),
    ).toThrow(/PORT.*TIMEZONE.*STORAGE_BACKEND/);
  });

  it("trims comma-list entries and refuses an empty one", () => {
    expect(
      parseEnv({ ...valid, ALLOWED_ORIGINS: " http://a.test , http://b.test " })
        .ALLOWED_ORIGINS,
    ).toEqual(["http://a.test", "http://b.test"]);
    expect(() =>
      parseEnv({ ...valid, ALLOWED_ORIGINS: "http://a.test,," }),
    ).toThrow(/ALLOWED_ORIGINS/);
  });

  it("treats an empty value as unset", () => {
    expect(parseEnv({ ...valid, PORT: " " }).PORT).toBe(4001);
  });

  it("refuses an unrecognised boolean", () => {
    expect(() =>
      parseEnv({ ...valid, EGRESS_ALLOW_PRIVATE_NETWORKS: "yes" }),
    ).toThrow(/EGRESS_ALLOW_PRIVATE_NETWORKS/);
  });

  it("requires the S3 bucket only when STORAGE_BACKEND=s3", () => {
    expect(() => parseEnv({ ...valid, STORAGE_BACKEND: "s3" })).toThrow(
      /STORAGE_S3_BUCKET/,
    );
    expect(() =>
      parseEnv({ ...valid, STORAGE_BACKEND: "s3", STORAGE_S3_BUCKET: "b" }),
    ).not.toThrow();
  });

  it.each([
    ["STORAGE_S3_ACCESS_KEY_ID", "STORAGE_S3_SECRET_ACCESS_KEY"],
    ["STORAGE_S3_SECRET_ACCESS_KEY", "STORAGE_S3_ACCESS_KEY_ID"],
  ])("refuses %s without %s, naming both", (set, missing) => {
    expect(() =>
      parseEnv({
        ...valid,
        STORAGE_BACKEND: "s3",
        STORAGE_S3_BUCKET: "b",
        [set]: "x",
      }),
    ).toThrow(new RegExp(`${missing}: is required when ${set} is set`));
  });
});

describe("ARTIFACT_SCRIPT_ORIGINS", () => {
  it("approves cdnjs when the Operator sets nothing", () => {
    expect(parseEnv(valid).ARTIFACT_SCRIPT_ORIGINS).toEqual([
      "https://cdnjs.cloudflare.com",
    ]);
  });

  it("splits the approved origins on spaces", () => {
    expect(
      parseEnv({
        ...valid,
        ARTIFACT_SCRIPT_ORIGINS:
          " https://cdnjs.cloudflare.com   https://cdn.jsdelivr.net ",
      }).ARTIFACT_SCRIPT_ORIGINS,
    ).toEqual(["https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net"]);
  });

  it("approves nothing when the list is empty", () => {
    expect(
      parseEnv({ ...valid, ARTIFACT_SCRIPT_ORIGINS: "" })
        .ARTIFACT_SCRIPT_ORIGINS,
    ).toEqual([]);
  });

  it("canonicalises host case, a trailing slash and an explicit default port", () => {
    expect(
      parseEnv({
        ...valid,
        ARTIFACT_SCRIPT_ORIGINS: "https://CDNJS.Cloudflare.com:443/",
      }).ARTIFACT_SCRIPT_ORIGINS,
    ).toEqual(["https://cdnjs.cloudflare.com"]);
  });

  it("keeps a non-default port, which is still a bare origin", () => {
    expect(
      parseEnv({
        ...valid,
        ARTIFACT_SCRIPT_ORIGINS: "https://cdn.jsdelivr.net:8443",
      }).ARTIFACT_SCRIPT_ORIGINS,
    ).toEqual(["https://cdn.jsdelivr.net:8443"]);
  });

  it.each([
    "http://cdnjs.cloudflare.com",
    "cdnjs.cloudflare.com",
    "https://cdnjs.cloudflare.com/ajax/libs",
    "https://cdnjs.cloudflare.com?x=1",
    "https://user:pass@cdnjs.cloudflare.com",
    "https://*.cloudflare.com",
    "https://a.com;",
    "https://'unsafe-eval'",
    "https://a.com.",
    "https://a..com",
    "https://-a.com",
    "https://a_b.com",
  ])("stops the backend at boot naming %s", (entry) => {
    expect(() =>
      parseEnv({ ...valid, ARTIFACT_SCRIPT_ORIGINS: entry }),
    ).toThrow(entry);
  });

  it("refuses a comma-separated list, naming the whole entry", () => {
    expect(() =>
      parseEnv({
        ...valid,
        ARTIFACT_SCRIPT_ORIGINS: "https://a.com,https://b.com",
      }),
    ).toThrow(/https:\/\/a\.com,https:\/\/b\.com/);
  });

  it("names the offending entry out of a longer list", () => {
    expect(() =>
      parseEnv({
        ...valid,
        ARTIFACT_SCRIPT_ORIGINS:
          "https://cdnjs.cloudflare.com http://cdn.jsdelivr.net",
      }),
    ).toThrow(/ARTIFACT_SCRIPT_ORIGINS.*http:\/\/cdn\.jsdelivr\.net/);
  });
});

describe("removed tuning variables", () => {
  const removed = [
    "MEMORY_EXTRACTION_INTERVAL_MS",
    "SCHEDULE_SCHEDULER_INTERVAL_MS",
    "TRIGGER_BREAKER_WINDOW_SECONDS",
    "TRIGGER_BREAKER_SUPPRESSED_RUNS_TO_KEEP",
    "INBOUND_TRIGGER_MAX_BODY_BYTES",
    "A2A_MAX_BODY_BYTES",
    "A2A_MAX_CONCURRENT_STREAMS",
  ];

  it.each(removed)(
    "%s is ignored even when malformed, and is reported once for the boot warning",
    (name) => {
      const parsed = parseEnv({ ...valid, [name]: "not-a-number" });

      expect(parsed).not.toHaveProperty(name);
      expect(stillSetRemovedEnvVars({})).not.toContain(name);
      expect(stillSetRemovedEnvVars({ [name]: "   " })).not.toContain(name);
      expect(stillSetRemovedEnvVars({ [name]: "anything" })).toContain(name);
    },
  );
});

describe("databaseUrl", () => {
  it("validates only DATABASE_URL, so the migration runner needs no other setting", () => {
    expect(
      databaseUrl({ DATABASE_URL: "postgres://u:p@db:5432/platypus" }),
    ).toBe("postgres://u:p@db:5432/platypus");
  });

  it("refuses an unset or malformed value, naming the variable", () => {
    expect(() => databaseUrl({})).toThrow(/DATABASE_URL: is required/);
    expect(() => databaseUrl({ DATABASE_URL: "mysql://u@db/x" })).toThrow(
      /DATABASE_URL/,
    );
  });
});
