/**
 * Frontend speed benchmark against a running production build:
 *
 *     node scripts/bench-frontend.ts > result.json
 *
 * Seeds one Workspace through the API and SQL (12 Agents, 60 Sessions, one of
 * them 200 messages long), then times what a User waits for in Chromium. Point
 * it at a throwaway database: it leaves its Organization behind so that the
 * next run measures the same data.
 *
 * Environment:
 *   FRONTEND_URL  http://localhost:3001
 *   BACKEND_URL   http://localhost:4001
 *   DATABASE_URL  required
 *   SAMPLES       3
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { chromium, type Browser, type Page } from "playwright";

const FRONTEND_URL = process.env.FRONTEND_URL ?? "http://localhost:3001";
const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:4001";
const SAMPLES = Number(process.env.SAMPLES ?? 3);
const STUB_PORT = 4016;
const ORG = "bench-org";
const WS = "bench-ws";
const LONG = "bench-session-000";
const SHORT = "bench-session-001";
const LAST_LONG = "END-OF-LONG-SESSION";
const LAST_SHORT = "END-OF-SHORT-SESSION";
const STREAM_END = "END-OF-STREAM";

const PROFILES = {
  local: { cpu: 1, latency: 0, mbps: 0 },
  // A mid-range laptop on ordinary broadband.
  typical: { cpu: 4, latency: 40, mbps: 20 },
};

const reply = (n: number, end = "") =>
  [
    `## Answer ${n}`,
    `Here is what **matters** for request ${n}, with \`inline code\` and a [link](https://example.com/${n}).`,
    `- First point about item ${n}\n- Second point with *emphasis*\n- Third point, a little longer than the others so that it wraps`,
    n % 3 === 0 &&
      "```ts\n" +
        Array.from(
          { length: 14 },
          (_, i) => `export const value${i} = compute(${i}, "step ${n}");`,
        ).join("\n") +
        "\n```",
    n % 4 === 0 &&
      "| Name | Value | Notes |\n| --- | --- | --- |\n" +
        Array.from(
          { length: 6 },
          (_, i) => `| row ${i} | ${i * n} | note ${i} |`,
        ).join("\n"),
    "A closing paragraph that says what to do next, and why the other options were not chosen this time.",
    end,
  ]
    .filter(Boolean)
    .join("\n\n");

async function seed(cookie: string) {
  const { Client } = createRequire(
    new URL("../apps/backend/package.json", import.meta.url),
  )("pg");
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const q = (sql: string, args: unknown[] = []) => db.query(sql, args);
  try {
    if ((await q("select 1 from workspace where id = $1", [WS])).rowCount) {
      return;
    }
    const me = await fetch(`${BACKEND_URL}/auth/get-session`, {
      headers: { cookie },
    }).then((r) => r.json());
    await q("begin");
    await q("insert into organization (id, name) values ($1, 'Bench')", [ORG]);
    await q(
      "insert into organization_member (id, organization_id, user_id, role) values ('bench-m', $1, $2, 'admin')",
      [ORG, me.user.id],
    );
    await q(
      "insert into workspace (id, organization_id, owner_id, name) values ($1, $2, $3, 'Bench workspace')",
      [WS, ORG, me.user.id],
    );
    await q(
      `insert into provider (id, workspace_id, name, provider_type, api_key, base_url, api_mode, "modelIds", memory_extraction_model_id)
       values ('bench-p', $1, 'Stub', 'OpenAI', 'x', $2, 'chat', $3, 'stub')`,
      [
        WS,
        `http://127.0.0.1:${STUB_PORT}/v1`,
        JSON.stringify([{ id: "stub", contextWindow: 200000 }]),
      ],
    );
    for (let i = 0; i < 12; i++) {
      await q(
        "insert into agent (id, workspace_id, provider_id, name, description, model_id) values ($1, $2, 'bench-p', $3, $4, 'stub')",
        [`bench-agent-${i}`, WS, `Agent ${i}`, `Does the work of agent ${i}`],
      );
    }
    for (let s = 0; s < 60; s++) {
      const id = `bench-session-${String(s).padStart(3, "0")}`;
      const turns = s === 0 ? 100 : 2;
      await q(
        `insert into agent_session (id, workspace_id, agent_id, last_turn_at, created_at)
         values ($1, $2, $3, now() - make_interval(mins => $4), now() - make_interval(mins => $4))`,
        [id, WS, s < 20 ? "bench-agent-0" : `bench-agent-${s % 12}`, s],
      );
      let parent: string | null = null;
      for (let t = 0; t < turns; t++) {
        const last = t === turns - 1;
        const end = last ? (s === 0 ? LAST_LONG : LAST_SHORT) : "";
        for (const role of ["user", "assistant"]) {
          const mid = `m${t}-${role}`;
          const text =
            role === "user"
              ? `Question ${t} in session ${s}: what should I do?`
              : reply(t, end);
          await q(
            "insert into agent_session_message (agent_session_id, id, parent_id, role, parts) values ($1, $2, $3, $4, $5)",
            [id, mid, parent, role, JSON.stringify([{ type: "text", text }])],
          );
          parent = mid;
        }
      }
      await q("update agent_session set active_leaf_id = $2 where id = $1", [
        id,
        parent,
      ]);
    }
    await q("commit");
  } finally {
    await db.end();
  }
}

// One long reply in 200 deltas, 5 ms apart.
const stub = createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
  req.on("end", () => {
    const base = { id: "bench", created: 0, model: "stub" };
    const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
    if (!(JSON.parse(raw || "{}") as { stream?: boolean }).stream) {
      res.writeHead(200, { "content-type": "application/json" });
      const message = { role: "assistant", content: "ok" };
      res.end(
        JSON.stringify({
          ...base,
          object: "chat.completion",
          choices: [{ index: 0, message, finish_reason: "stop" }],
          usage,
        }),
      );
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (delta: object, finish_reason: string | null = null) =>
      res.write(
        `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
      );
    const text = Array.from({ length: 12 }, (_, i) => reply(i)).join("\n\n");
    const size = Math.ceil(text.length / 200);
    send({ role: "assistant", content: "" });
    let at = 0;
    const timer = setInterval(() => {
      if (at < text.length) {
        send({ content: text.slice(at, at + size) });
        at += size;
        return;
      }
      clearInterval(timer);
      send({ content: `\n\n${STREAM_END}` });
      send({}, "stop");
      res.end("data: [DONE]\n\n");
    }, 5);
  });
});

// Records, per animation frame, when `text` is first on screen and when the
// composer first answers to React.
async function installProbe(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __watch: (text: string) => void;
      __t: Record<string, number>;
    };
    w.__watch = (text) => {
      const t: Record<string, number> = { start: performance.now() };
      w.__t = t;
      const tick = () => {
        const main = document.querySelector("main") ?? document.body;
        if (main && !t.visible && main.textContent?.includes(text)) {
          const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode;
            const el = node.parentElement;
            if (!node.nodeValue?.includes(text) || !el) continue;
            if (["SCRIPT", "STYLE"].includes(el.tagName)) continue;
            const r = el.getBoundingClientRect();
            if (
              r.height > 0 &&
              r.top < innerHeight &&
              r.bottom > 0 &&
              el.checkVisibility({ opacityProperty: true })
            ) {
              t.visible = performance.now();
            }
          }
        }
        const box = document.querySelector("main textarea");
        if (
          !t.usable &&
          box &&
          Object.keys(box).some((k) => k.startsWith("__reactProps"))
        ) {
          t.usable = performance.now();
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    const pending = sessionStorage.getItem("bench-text");
    if (pending) {
      w.__watch(pending);
      w.__t.start = 0;
    }
  });
}

const median = (xs: number[]) =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const round = (x: number) => Math.round(x * 10) / 10;

const at = (path: string) =>
  `${FRONTEND_URL}/${ORG}/workspace/${WS}${path && `/${path}`}`;

async function newPage(
  browser: Browser,
  state: Awaited<ReturnType<typeof signIn>>,
  profile: keyof typeof PROFILES,
) {
  const context = await browser.newContext({
    storageState: state,
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  await installProbe(page);
  const cdp = await context.newCDPSession(page);
  const { cpu, latency, mbps } = PROFILES[profile];
  await cdp.send("Network.enable");
  if (latency) {
    const throughput = (mbps * 1e6) / 8;
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency,
      downloadThroughput: throughput,
      uploadThroughput: throughput,
    });
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  await cdp.send("Performance.enable");
  return { context, page, cdp };
}

async function signIn(browser: Browser) {
  const context = await browser.newContext();
  const response = await context.request.post(
    `${BACKEND_URL}/auth/sign-in/email`,
    {
      data: { email: "admin@example.com", password: "admin123" },
      headers: { origin: FRONTEND_URL },
    },
  );
  if (!response.ok()) throw new Error(`Sign-in: ${response.status()}`);
  const state = await context.storageState();
  await context.close();
  return state;
}

const readProbe = async (page: Page, keys: string[]) => {
  await page.waitForFunction(
    (wanted) => {
      const t = (window as unknown as { __t?: Record<string, number> }).__t;
      return wanted.every((key) => t?.[key]);
    },
    keys,
    { timeout: 60_000 },
  );
  return page.evaluate((wanted) => {
    const t = (window as unknown as { __t: Record<string, number> }).__t;
    return Object.fromEntries(wanted.map((key) => [key, t[key] - t.start]));
  }, keys);
};

// `goto` measured from navigation start, seen from inside the page.
async function load(page: Page, url: string, text: string, keys: string[]) {
  await page.addInitScript(
    (value) => sessionStorage.setItem("bench-text", value),
    text,
  );
  // why: init scripts run in order, so the watcher is armed here on first load
  await page.addInitScript((value) => {
    const w = window as unknown as {
      __watch: (text: string) => void;
      __t: Record<string, number>;
    };
    w.__watch(value);
    w.__t.start = 0;
  }, text);
  await page.goto(url, { waitUntil: "commit" });
  return readProbe(page, keys);
}

async function click(page: Page, selector: string, text: string) {
  const link = page.locator(selector).first();
  await link.waitFor({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => sessionStorage.removeItem("bench-text"));
  await link.evaluate((el, value) => {
    (window as unknown as { __watch: (t: string) => void }).__watch(value);
    (el as HTMLElement).click();
  }, text);
  return (await readProbe(page, ["visible"])).visible;
}

const browser = await chromium.launch();
await new Promise<void>((done) => stub.listen(STUB_PORT, "127.0.0.1", done));
const results: Record<string, number[]> = {};
const add = (name: string, value: number) =>
  (results[name] ??= []).push(round(value));

try {
  let state = await signIn(browser);
  await seed(state.cookies.map((c) => `${c.name}=${c.value}`).join("; "));

  for (const profile of Object.keys(PROFILES) as (keyof typeof PROFILES)[]) {
    // why: one unrecorded round, in the first profile, warms the servers
    for (let i = profile === "local" ? 0 : 1; i <= SAMPLES; i++) {
      state = await signIn(browser);
      const record = (name: string, value: number) => {
        if (i > 0) add(`${profile}/${name}`, value);
      };

      // 1. Open the long Session with an empty cache, then again with a full one.
      const { context, page } = await newPage(browser, state, profile);
      const cold = await load(page, at(`sessions/${LONG}`), LAST_LONG, [
        "visible",
        "usable",
      ]);
      record("open long Session, first visit: visible", cold.visible);
      record("open long Session, first visit: usable", cold.usable);
      await page.waitForLoadState("networkidle");
      const warm = await load(page, at(`sessions/${LONG}`), LAST_LONG, [
        "visible",
        "usable",
      ]);
      record("open long Session, repeat visit: visible", warm.visible);
      record("open long Session, repeat visit: usable", warm.usable);

      // 2. Type into the composer under the long transcript.
      await page.waitForLoadState("networkidle");
      const box = page.locator("main textarea").first();
      await box.focus();
      await page.evaluate(() => {
        const w = window as unknown as { __keys: number[] };
        w.__keys = [];
        addEventListener(
          "keydown",
          (event) => {
            const from = event.timeStamp;
            requestAnimationFrame(() =>
              setTimeout(() => w.__keys.push(performance.now() - from)),
            );
          },
          true,
        );
      });
      await page.keyboard.type("hello there", { delay: 40 });
      await page.waitForTimeout(200);
      const keys = await page.evaluate(
        () => (window as unknown as { __keys: number[] }).__keys,
      );
      record("type one key in long Session", median(keys));
      await context.close();

      // 3. Move around inside the app.
      const nav = await newPage(browser, state, profile);
      await load(nav.page, at(`sessions/${SHORT}`), LAST_SHORT, ["visible"]);
      record(
        "click: Session to Workspace home",
        await click(nav.page, `a[href$="/workspace/${WS}"]`, "Agent 11"),
      );
      record(
        "click: Workspace home to Agent's latest Session",
        await click(
          nav.page,
          `main a[href*="/agents/bench-agent-0/sessions"]`,
          LAST_LONG,
        ),
      );
      await nav.context.close();

      // 4. Main-thread work for one streamed reply, in a fresh Session.
      const chat = await newPage(browser, state, profile);
      await chat.page.goto(
        at(`sessions/bench-new-${Date.now()}?agentId=bench-agent-11`),
      );
      const composer = chat.page.locator("main textarea").first();
      await composer.fill("Go");
      await chat.page.waitForLoadState("networkidle");
      const task = async () =>
        (await chat.cdp.send("Performance.getMetrics")).metrics.find(
          (m) => m.name === "TaskDuration",
        )!.value * 1000;
      const before = await task();
      await composer.press("Enter");
      await chat.page
        .getByText(STREAM_END)
        .waitFor({ state: "attached", timeout: 120_000 });
      record("stream one reply: main-thread work", (await task()) - before);
      await chat.context.close();
    }
  }
} finally {
  await browser.close();
  stub.close();
}

console.log(
  JSON.stringify(
    Object.fromEntries(
      Object.entries(results).map(([name, xs]) => [
        name,
        { median: median(xs), min: Math.min(...xs), max: Math.max(...xs) },
      ]),
    ),
    null,
    2,
  ),
);
