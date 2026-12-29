import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.unmock("./auth.ts"); // why: these tests exercise the real better-auth configuration
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

vi.mock("./index.ts", () => ({ db: {} }));

const originalEnv = { ...process.env };

type AdvancedOptions = {
  advanced?: { crossSubDomainCookies?: unknown };
};
type EmailAndPasswordOptions = {
  emailAndPassword?: { disableSignUp?: boolean };
};

const loadAuth = async () => {
  vi.resetModules();
  const { auth } = await import("./auth.ts");
  return auth;
};

const loadAdvancedOptions = async (): Promise<AdvancedOptions> =>
  (await loadAuth()).options as AdvancedOptions;

const runnableAuth = async ({ rateLimited = false } = {}) => {
  const { options } = await loadAuth();
  return betterAuth({
    ...options,
    ...(rateLimited
      ? {
          rateLimit: {
            ...options.rateLimit,
            enabled: true,
            storage: "memory" as const,
          },
        }
      : {}),
    emailAndPassword: {
      ...options.emailAndPassword,
      password: {
        hash: (password) => Promise.resolve(`hashed:${password}`),
        verify: ({ hash, password }) =>
          Promise.resolve(hash === `hashed:${password}`),
      },
    },
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
  });
};

const sessionCookie = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

const INVITEE = {
  email: "invitee@example.com",
  password: "at-least-8-chars",
  name: "Robin",
};

describe("better-auth cookie configuration", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("omits the advanced cookie block when no domain is configured", async () => {
    process.env.BETTER_AUTH_URL = "http://localhost:4001";
    process.env.FRONTEND_URL = "http://localhost:3001";
    delete process.env.AUTH_COOKIE_DOMAIN;

    const options = await loadAdvancedOptions();

    expect(options.advanced?.crossSubDomainCookies).toBeUndefined();
  });

  it("scopes session cookies to the configured parent domain", async () => {
    process.env.BETTER_AUTH_URL = "https://api.example.com";
    process.env.FRONTEND_URL = "https://app.example.com";
    process.env.AUTH_COOKIE_DOMAIN = "example.com";

    const options = await loadAdvancedOptions();

    expect(options.advanced?.crossSubDomainCookies).toEqual({
      enabled: true,
      domain: "example.com",
    });
  });
});

describe("REQUIRE_INVITATION_TO_SIGN_UP", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.BETTER_AUTH_URL = "http://localhost:4001";
    process.env.FRONTEND_URL = "http://localhost:3001";
    process.env.BETTER_AUTH_SECRET = "a-test-secret-that-is-at-least-32-chars";
    delete process.env.AUTH_COOKIE_DOMAIN;
    delete process.env.REQUIRE_INVITATION_TO_SIGN_UP;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  const disableSignUp = async () =>
    ((await loadAuth()).options as EmailAndPasswordOptions).emailAndPassword
      ?.disableSignUp;

  it("closes public sign-up when unset", async () => {
    expect(await disableSignUp()).toBe(true);
  });

  it("opens public sign-up only when explicitly disabled", async () => {
    process.env.REQUIRE_INVITATION_TO_SIGN_UP = "false";
    expect(await disableSignUp()).toBe(false);
  });

  describe("with sign-up closed", () => {
    beforeEach(() => {
      process.env.REQUIRE_INVITATION_TO_SIGN_UP = "true";
    });

    it("refuses the public sign-up endpoint", async () => {
      const auth = await runnableAuth();

      await expect(
        auth.api.signUpEmail({ body: INVITEE }),
      ).rejects.toMatchObject({
        statusCode: 400,
        body: { code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" },
      });
    });

    it("still creates an account through the administrative API, signs it in, and lets it change its password", async () => {
      const auth = await runnableAuth();

      const created = await auth.api.createUser({ body: INVITEE });
      expect(created.user.email).toBe(INVITEE.email);

      const signedIn = await auth.api.signInEmail({
        body: { email: INVITEE.email, password: INVITEE.password },
        asResponse: true,
      });
      expect(signedIn.status).toBe(200);

      await auth.api.changePassword({
        body: {
          currentPassword: INVITEE.password,
          newPassword: "a-new-password",
        },
        headers: new Headers({ cookie: sessionCookie(signedIn) }),
      });

      const withNewPassword = await auth.api.signInEmail({
        body: { email: INVITEE.email, password: "a-new-password" },
        asResponse: true,
      });
      expect(withNewPassword.status).toBe(200);
    });

    describe("when an administrator resets another user's password", () => {
      const resetAs = async (newPassword: string) => {
        const auth = await runnableAuth();
        const { user } = await auth.api.createUser({ body: INVITEE });
        const admin = {
          email: "admin@example.com",
          password: "admin-password",
          name: "Admin",
          role: "admin" as const,
        };
        await auth.api.createUser({ body: admin });
        const signIn = async (email: string, password: string) =>
          new Headers({
            cookie: sessionCookie(
              await auth.api.signInEmail({
                body: { email, password },
                asResponse: true,
              }),
            ),
          });
        const userHeaders = await signIn(INVITEE.email, INVITEE.password);
        const adminHeaders = await signIn(admin.email, admin.password);
        const isSignedIn = async (headers: Headers) =>
          (await auth.api.getSession({
            headers,
            query: { disableCookieCache: true },
          })) !== null;
        expect(await isSignedIn(userHeaders)).toBe(true);

        const reset = await auth.api.setUserPassword({
          body: { userId: user.id, newPassword },
          headers: adminHeaders,
          asResponse: true,
        });

        return {
          auth,
          status: reset.status,
          userSignedIn: await isSignedIn(userHeaders),
          adminSignedIn: await isSignedIn(adminHeaders),
        };
      };

      it("signs that user out, and lets them in with the new password", async () => {
        const { auth, status, userSignedIn, adminSignedIn } =
          await resetAs("reset-by-admin");

        expect(status).toBe(200);
        expect(userSignedIn).toBe(false);
        expect(adminSignedIn).toBe(true);

        const signedIn = await auth.api.signInEmail({
          body: { email: INVITEE.email, password: "reset-by-admin" },
          asResponse: true,
        });
        expect(signedIn.status).toBe(200);
      });

      it("leaves them signed in when the reset is refused", async () => {
        const { status, userSignedIn } = await resetAs("short");

        expect(status).toBe(400);
        expect(userSignedIn).toBe(true);
      });
    });
  });

  it("leaves the public sign-up endpoint working when explicitly opened", async () => {
    process.env.REQUIRE_INVITATION_TO_SIGN_UP = "false";
    const auth = await runnableAuth();

    const result = await auth.api.signUpEmail({ body: INVITEE });

    expect(result.user.email).toBe(INVITEE.email);
  });
});

describe("/get-session rate limit", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.BETTER_AUTH_URL = "http://localhost:4001";
    process.env.FRONTEND_URL = "http://localhost:3001";
    process.env.BETTER_AUTH_SECRET = "a-test-secret-that-is-at-least-32-chars";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  const readSession = async (auth: Awaited<ReturnType<typeof runnableAuth>>) =>
    (await auth.handler(new Request("http://localhost:4001/auth/get-session")))
      .status;

  it("gives the path a stated limit instead of a blanket exemption", async () => {
    const { options } = await loadAuth();

    expect(options.rateLimit.customRules["/get-session"]).toEqual({
      window: 60,
      max: 300,
    });
  });

  it("never rate-limits a normal round of page reloads", async () => {
    const auth = await runnableAuth({ rateLimited: true });

    for (let i = 0; i < 120; i++) {
      expect(await readSession(auth)).toBe(200);
    }
  });

  it("cuts off a client that keeps reading past the bound", async () => {
    const auth = await runnableAuth({ rateLimited: true });

    for (let i = 0; i < 300; i++) await readSession(auth);

    expect(await readSession(auth)).toBe(429);
  });
});

describe("User timezone", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.BETTER_AUTH_URL = "http://localhost:4001";
    process.env.FRONTEND_URL = "http://localhost:3001";
    process.env.BETTER_AUTH_SECRET = "a-test-secret-that-is-at-least-32-chars";
    delete process.env.AUTH_COOKIE_DOMAIN;
    process.env.REQUIRE_INVITATION_TO_SIGN_UP = "false";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  const signedInUser = async () => {
    const auth = await runnableAuth();
    await auth.api.signUpEmail({ body: INVITEE });
    const signedIn = await auth.api.signInEmail({
      body: { email: INVITEE.email, password: INVITEE.password },
      asResponse: true,
    });
    const headers = new Headers({ cookie: sessionCookie(signedIn) });
    const sessionTimezone = async () =>
      (
        await auth.api.getSession({
          headers,
          query: { disableCookieCache: true },
        })
      )?.user.timezone;
    return { auth, headers, sessionTimezone };
  };

  it("sets, changes and clears the timezone, and puts it on the session user", async () => {
    const { auth, headers, sessionTimezone } = await signedInUser();
    expect(await sessionTimezone()).toBeFalsy();

    await auth.api.updateUser({
      body: { timezone: "Australia/Melbourne" },
      headers,
    });
    expect(await sessionTimezone()).toBe("Australia/Melbourne");

    await auth.api.updateUser({ body: { timezone: "UTC" }, headers });
    expect(await sessionTimezone()).toBe("UTC");

    await auth.api.updateUser({ body: { timezone: null }, headers });
    expect(await sessionTimezone()).toBeNull();
  });

  it("refuses an invalid zone with a 400 and stores nothing", async () => {
    const { auth, headers, sessionTimezone } = await signedInUser();
    await auth.api.updateUser({ body: { timezone: "Europe/London" }, headers });

    await expect(
      auth.api.updateUser({ body: { timezone: "Mars/Olympus" }, headers }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(await sessionTimezone()).toBe("Europe/London");
  });
});

describe("when ALLOWED_ORIGINS is unset", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.BETTER_AUTH_URL = "https://chat.example.com/api";
    process.env.FRONTEND_URL = "https://chat.example.com/platypus";
    delete process.env.ALLOWED_ORIGINS;
    process.env.BETTER_AUTH_SECRET = "a-test-secret-that-is-at-least-32-chars";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("signs in from the origin of FRONTEND_URL, ignoring its path", async () => {
    const auth = await runnableAuth();
    await auth.api.createUser({ body: INVITEE });

    const signIn = await auth.handler(
      new Request("https://chat.example.com/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://chat.example.com",
        },
        body: JSON.stringify(INVITEE),
      }),
    );
    expect(signIn.status).toBe(200);

    const session = await auth.handler(
      new Request("https://chat.example.com/api/auth/get-session", {
        headers: { cookie: sessionCookie(signIn) },
      }),
    );
    expect(await session.json()).toMatchObject({
      user: { email: INVITEE.email },
    });
  });
});

describe("a path-prefixed BACKEND_URL", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.BETTER_AUTH_URL = "https://chat.example.com/api";
    process.env.FRONTEND_URL = "https://chat.example.com";
    process.env.BETTER_AUTH_SECRET = "a-test-secret-that-is-at-least-32-chars";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("routes auth under the prefix", async () => {
    const auth = await runnableAuth();
    const status = async (path: string) =>
      (await auth.handler(new Request(`https://chat.example.com${path}`)))
        .status;

    expect(await status("/api/auth/ok")).toBe(200);
    expect(await status("/auth/ok")).toBe(404);
  });

  it("signs in and reads the session back under the prefix", async () => {
    const auth = await runnableAuth();
    await auth.api.createUser({ body: INVITEE });

    const signIn = await auth.handler(
      new Request("https://chat.example.com/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://chat.example.com",
        },
        body: JSON.stringify(INVITEE),
      }),
    );
    expect(signIn.status).toBe(200);

    const session = await auth.handler(
      new Request("https://chat.example.com/api/auth/get-session", {
        headers: { cookie: sessionCookie(signIn) },
      }),
    );
    expect(await session.json()).toMatchObject({
      user: { email: INVITEE.email },
    });
  });
});
