// usage.mjs against a fake home folder: Codex quota, Claude Code token counts and plan quota,
// agy prompt counts, and which tools count as in use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const USAGE = join(dirname(fileURLToPath(import.meta.url)), "..", "mods", "office", "usage.mjs");

function fakeHome() {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-test-"));
  const now = Date.now();
  const d = new Date();
  const ymd = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")];

  const codexDir = join(home, ".codex", "sessions", ...ymd);
  mkdirSync(codexDir, { recursive: true });
  writeFileSync(join(codexDir, "rollout-test.jsonl"), [
    JSON.stringify({ timestamp: new Date(now).toISOString(), type: "event_msg", payload: { type: "other" } }),
    JSON.stringify({ timestamp: new Date(now).toISOString(), payload: { type: "token_count", rate_limits: {
      plan_type: "team", primary: { used_percent: 72, window_minutes: 10080, resets_at: Math.floor(now / 1000) + 86400 }, secondary: null } } }),
  ].join("\n") + "\n");

  const claudeDir = join(home, ".claude", "projects", "C--repo");
  mkdirSync(claudeDir, { recursive: true });
  const reply = (id, out, inp, cached) => JSON.stringify({ type: "assistant", timestamp: new Date(now - 60000).toISOString(),
    message: { id, usage: { output_tokens: out, input_tokens: inp, cache_creation_input_tokens: 0, cache_read_input_tokens: cached } } });
  // msg_1 streams twice: only its last line counts.
  writeFileSync(join(claudeDir, "session.jsonl"), [reply("msg_1", 10, 100, 1000), reply("msg_1", 20, 100, 1000), reply("msg_2", 5, 50, 500)].join("\n") + "\n");

  const data = join(home, ".config", "herdr-app", "data", "office");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "claude-usage.json"), JSON.stringify({ windows: [
    { label: "5 小時額度", used: 21, resets_at: Math.floor(now / 1000) + 3600 },
    { label: "每週額度", used: 40, resets_at: Math.floor(now / 1000) + 86400 }], at: now }));

  const agyDir = join(home, ".gemini", "antigravity-cli");
  mkdirSync(agyDir, { recursive: true });
  writeFileSync(join(agyDir, "history.jsonl"), [
    JSON.stringify({ display: "a", timestamp: now - 1000, conversationId: "c1" }),
    JSON.stringify({ display: "b", timestamp: now - 2000, conversationId: "c1" }),
    JSON.stringify({ display: "old", timestamp: now - 3 * 86400000, conversationId: "c0" }),
  ].join("\n") + "\n");
  return home;
}

function run(home, appHome = join(home, ".config", "herdr-app"), extraEnv = {}) {
  const out = execFileSync(process.execPath, [USAGE], {
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      APPDATA: join(home, "AppData", "Roaming"),
      LOCALAPPDATA: join(home, "AppData", "Local"),
      XDG_CONFIG_HOME: join(home, ".config"),
      CODEX_HOME: "",
      CODEX_USAGE_FILE: "",
      AGY_USAGE_FILE: "",
      HERDR_APP_HOME: appHome,
      OFFICE_SKIP_AGY_CLI: "1",
      OFFICE_SKIP_CODEX_CLI: "1",
      ...extraEnv,
    },
  });
  return JSON.parse(out);
}

function createCodexLogsDb(codexHome, rows) {
  mkdirSync(codexHome, { recursive: true });
  const db = new DatabaseSync(join(codexHome, "logs_2.sqlite"));
  try {
    db.exec(`
      CREATE TABLE logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER,
        ts_nanos INTEGER,
        target TEXT,
        feedback_log_body TEXT
      );
    `);
    const stmt = db.prepare(
      "INSERT INTO logs (ts, ts_nanos, target, feedback_log_body) VALUES (?, ?, ?, ?)"
    );
    for (const r of rows) {
      stmt.run(r.ts, r.ts_nanos ?? 0, r.target ?? "codex_api::endpoint::responses_websocket", r.body);
    }
  } finally {
    db.close();
  }
}

test("HERDR_APP_HOME overrides the default app data directory", () => {
  const home = fakeHome(), appHome = join(home, "custom-app");
  const dir = join(appHome, "data", "office");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "claude-usage.json"), JSON.stringify({ at: Date.now(), windows: [{ label: "5 小時額度", used: 63, resets_at: Math.floor(Date.now() / 1000) + 3600 }] }));
    const claude = run(home, appHome).providers.find((p) => p.id === "claude");
    assert.equal(claude.windows[0].used, 63);
    assert.equal(run(home).providers.find((p) => p.id === "claude").windows[0].used, 21);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("reads every tool in use from a fake home", () => {
  const home = fakeHome();
  try {
    const u = run(home);
    const by = Object.fromEntries(u.providers.map((p) => [p.id, p]));
    assert.deepEqual(Object.keys(by).sort(), ["agy", "claude", "codex"]);

    assert.equal(by.codex.plan, "team");
    assert.deepEqual(by.codex.windows.map((w) => [w.used, w.minutes]), [[72, 10080]]);

    assert.deepEqual(by.claude.windows.map((w) => [w.label, w.used]), [["5 小時", 21], ["每週", 40]]);
    assert.deepEqual(by.claude.windows.map((w) => w.minutes), [300, 10080]);
    assert.equal(u.claude.today.replies, 2);
    assert.equal(u.claude.today.output, 25);

    assert.deepEqual(by.agy.windows, []);
    assert.equal(by.agy.count.value, 2);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("a second run reads only what was added since", () => {
  const home = fakeHome();
  try {
    run(home);
    const again = run(home);
    assert.equal(again.claude.today.replies, 2);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("a home with no tools shows nothing", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-empty-"));
  try { assert.deepEqual(run(home).providers, []); } finally { rmSync(home, { recursive: true, force: true }); }
});

test("codex picks the newest rate_limits by timestamp and resets expired windows", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-reset-"));
  try {
    const now = Date.now();
    const d = new Date();
    const ymd = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")];
    const codexDir = join(home, ".codex", "sessions", ...ymd);
    mkdirSync(codexDir, { recursive: true });

    const olderContent = join(codexDir, "rollout-newer-mtime.jsonl");
    const newerContent = join(codexDir, "rollout-older-mtime.jsonl");
    writeFileSync(olderContent, JSON.stringify({
      timestamp: new Date(now - 3600_000).toISOString(),
      payload: { type: "token_count", rate_limits: {
        plan_type: "team",
        primary: { used_percent: 18, window_minutes: 300, resets_at: Math.floor(now / 1000) - 600 },
        secondary: { used_percent: 52, window_minutes: 10080, resets_at: Math.floor(now / 1000) + 3600 },
      } },
    }) + "\n");
    writeFileSync(newerContent, JSON.stringify({
      timestamp: new Date(now - 60_000).toISOString(),
      payload: { type: "token_count", rate_limits: {
        plan_type: "team",
        primary: { used_percent: 76, window_minutes: 300, resets_at: Math.floor(now / 1000) - 600 },
        secondary: { used_percent: 61, window_minutes: 10080, resets_at: Math.floor(now / 1000) + 3600 },
      } },
    }) + "\n");
    // Give the older-timestamp file a newer mtime to mirror NTFS mtime skew.
    utimesSync(newerContent, new Date(now - 7200_000), new Date(now - 7200_000));
    utimesSync(olderContent, new Date(now), new Date(now));

    const data = join(home, ".config", "herdr-app", "data", "office");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "claude-usage.json"), JSON.stringify({ windows: [
      { label: "5 小時額度", used: 45, resets_at: Math.floor(now / 1000) - 60 },
      { label: "每週額度", used: 84, resets_at: Math.floor(now / 1000) + 86400 },
    ], at: now }));

    const by = Object.fromEntries(run(home).providers.map((p) => [p.id, p]));
    assert.deepEqual(by.codex.windows.map((w) => [w.minutes, w.used]), [[300, 0], [10080, 61]]);
    assert.deepEqual(by.claude.windows.map((w) => [w.label, w.used]), [["5 小時", 0], ["每週", 84]]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("empty codex rate_limits and fresh claude sessions do not erase saved quota", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-empty-rl-"));
  try {
    const now = Date.now();
    const d = new Date();
    const ymd = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")];
    const codexDir = join(home, ".codex", "sessions", ...ymd);
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(join(codexDir, "rollout-valid.jsonl"), JSON.stringify({
      timestamp: new Date(now - 60_000).toISOString(),
      payload: { rate_limits: { plan_type: "team", primary: { used_percent: 40, window_minutes: 300, resets_at: Math.floor(now / 1000) + 3600 } } },
    }) + "\n");
    writeFileSync(join(codexDir, "rollout-empty-premium.jsonl"), JSON.stringify({
      timestamp: new Date(now).toISOString(),
      payload: { rate_limits: { limit_id: "premium", primary: null, secondary: null, plan_type: null } },
    }) + "\n");

    const data = join(home, ".config", "herdr-app", "data", "office");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "claude-usage.json"), JSON.stringify({ windows: [{ label: "5 小時額度", used: 22, resets_at: Math.floor(now / 1000) + 3600 }], at: now }));
    // Fresh Claude session without rate_limits must keep existing claude-usage.json intact.
    execFileSync(process.execPath, [join(process.cwd(), "mods/office/statusline.mjs")], {
      input: JSON.stringify({ model: { display_name: "Claude" } }),
      env: { ...process.env, HOME: home, USERPROFILE: home, HERDR_APP_HOME: join(home, ".config", "herdr-app") },
      encoding: "utf8",
    });

    const by = Object.fromEntries(run(home).providers.map((p) => [p.id, p]));
    assert.equal(by.codex.plan, "team");
    assert.deepEqual(by.codex.windows.map((w) => [w.minutes, w.used]), [[300, 40]]);
    assert.deepEqual(by.claude.windows.map((w) => [w.label, w.used]), [["5 小時", 22]]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("quota-cache preserves last known good quota and agy sums local brain token usage", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-lkg-agy-"));
  try {
    const now = Date.now();
    const d = new Date();
    const ymd = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")];
    const codexDir = join(home, ".codex", "sessions", ...ymd);
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(join(codexDir, "rollout-1.jsonl"), JSON.stringify({
      timestamp: new Date(now).toISOString(),
      payload: { rate_limits: { plan_type: "plus", primary: { used_percent: 33, window_minutes: 300, resets_at: Math.floor(now / 1000) + 3600 } } },
    }) + "\n");
    const agyBase = join(home, ".gemini", "antigravity-cli");
    const brainLog = join(agyBase, "brain", "conv-1", ".system_generated", "logs");
    mkdirSync(brainLog, { recursive: true });
    writeFileSync(join(agyBase, "history.jsonl"), JSON.stringify({ timestamp: now, conversationId: "conv-1", display: "hi" }) + "\n");
    writeFileSync(join(brainLog, "transcript.jsonl"), JSON.stringify({
      type: "PLANNER_RESPONSE", created_at: new Date(now).toISOString(),
      input_tokens: 150000, output_tokens: 25000, cache_read_tokens: 90000,
    }) + "\n");

    const first = Object.fromEntries(run(home).providers.map((p) => [p.id, p]));
    assert.deepEqual(first.codex.windows.map((w) => w.used), [33]);
    assert.deepEqual(first.agy.counts, [{ value: 1, label: "今天提問" }, { value: "175K", label: "今天消耗" }]);

    // Even if all Codex session logs later contain only empty rate_limits, quota-cache keeps last known good!
    writeFileSync(join(codexDir, "rollout-1.jsonl"), JSON.stringify({
      timestamp: new Date(now + 1000).toISOString(),
      payload: { rate_limits: { primary: null, secondary: null } },
    }) + "\n");
    const second = Object.fromEntries(run(home).providers.map((p) => [p.id, p]));
    assert.equal(second.codex.plan, "plus");
    assert.deepEqual(second.codex.windows.map((w) => w.used), [33]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("agy official /usage JSON parses 5h/weekly windows, caches for 5m and preserves last known good", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-agy-quota-"));
  try {
    const now = Date.now();
    const agyBase = join(home, ".gemini", "antigravity-cli");
    mkdirSync(agyBase, { recursive: true });
    writeFileSync(join(agyBase, "history.jsonl"), JSON.stringify({ timestamp: now, conversationId: "c1", display: "hi" }) + "\n");
    const sampleFile = join(home, "agy-usage.json");
    writeFileSync(sampleFile, JSON.stringify({
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.79, reset_time: new Date(now + 86400_000).toISOString() },
                { id: "gemini-5h", window: "5h", remaining_fraction: 0.99, reset_time: new Date(now + 3600_000).toISOString() },
              ],
            },
            {
              name: "Claude and GPT models",
              buckets: [
                { id: "3p-weekly", window: "weekly", remaining_fraction: 0.45, reset_time: new Date(now + 36000_000).toISOString() },
                { id: "3p-5h", window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
              ],
            },
          ],
        },
      },
    }));

    const first = run(home, undefined, { OFFICE_SKIP_AGY_CLI: "0", AGY_USAGE_FILE: sampleFile });
    const agy = first.providers.find((p) => p.id === "agy");
    assert.deepEqual(agy.windows.map((w) => [w.label, w.minutes, Math.round(w.used)]), [
      ["Gem 5h", 300, 1],
      ["Gem 週", 10080, 21],
      ["3P 5h", 300, 0],
      ["3P 週", 10080, 55],
    ]);
    assert.equal(agy.windows[2].resets_at, null);

    // Subsequent call without CLI reuses cached quota-cache.json seamlessly.
    const cached = run(home, undefined, { OFFICE_SKIP_AGY_CLI: "1" });
    assert.equal(cached.providers.find((p) => p.id === "agy").windows.length, 4);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("codex sqlite reads codex.rate_limits websocket events", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-sqlite-rl-"));
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const reset5h = nowSec + 3600;
    const reset7d = nowSec + 86400;
    createCodexLogsDb(join(home, ".codex"), [
      {
        ts: nowSec - 10,
        body: `websocket event: ${JSON.stringify({
          type: "codex.rate_limits",
          rate_limits: {
            plan_type: "pro",
            limit_id: "codex",
            primary: { used_percent: 37, window_minutes: 300, reset_at: reset5h },
            secondary: { used_percent: 62, window_minutes: 10080, reset_at: reset7d },
          },
        })}`,
      },
    ]);

    const u = run(home);
    const codex = u.providers.find((p) => p.id === "codex");
    assert.ok(codex);
    assert.equal(codex.plan, "pro");
    assert.equal(u.codex.source, "sqlite");
    assert.deepEqual(
      codex.windows.map((w) => [w.minutes, w.used, w.resets_at]),
      [
        [300, 37, reset5h],
        [10080, 62, reset7d],
      ]
    );
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("codex sqlite reads error usage_limit_reached headers with reset-after seconds", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-sqlite-err-"));
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const eventTs = nowSec - 15;
    const reset7d = nowSec + 86400;
    createCodexLogsDb(join(home, ".codex"), [
      {
        ts: eventTs,
        body: `websocket event: ${JSON.stringify({
          type: "error",
          error: { code: "usage_limit_reached", message: "limit reached" },
          headers: {
            "X-Codex-Primary-Used-Percent": "100",
            "X-Codex-Primary-Reset-After-Seconds": "7200",
            "X-Codex-Secondary-Used-Percent": "64",
            "X-Codex-Secondary-Reset-At": String(reset7d),
          },
        })}`,
      },
    ]);

    const u = run(home);
    const codex = u.providers.find((p) => p.id === "codex");
    assert.ok(codex);
    assert.equal(u.codex.source, "sqlite-error");
    assert.deepEqual(
      codex.windows.map((w) => [w.minutes, w.used, w.resets_at]),
      [
        [300, 100, eventTs + 7200],
        [10080, 64, reset7d],
      ]
    );
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("codex sqlite 100% exhausted window is not overwritten by newer same-cycle jsonl reading", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-sqlite-merge-"));
  try {
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const reset5h = nowSec + 3600;
    const reset7d = nowSec + 86400;
    const d = new Date(now);
    const ymd = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")];

    createCodexLogsDb(join(home, ".codex"), [
      {
        ts: nowSec - 60,
        body: `websocket event: ${JSON.stringify({
          type: "codex.rate_limits",
          rate_limits: {
            plan_type: "team",
            limit_id: "codex",
            primary: { used_percent: 100, window_minutes: 300, reset_at: reset5h },
            secondary: { used_percent: 50, window_minutes: 10080, reset_at: reset7d },
          },
        })}`,
      },
    ]);

    const codexDir = join(home, ".codex", "sessions", ...ymd);
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(join(codexDir, "rollout-newer.jsonl"), JSON.stringify({
      timestamp: new Date(now - 10_000).toISOString(),
      payload: {
        type: "token_count",
        rate_limits: {
          plan_type: "team",
          limit_id: "codex",
          primary: { used_percent: 82, window_minutes: 300, resets_at: reset5h },
          secondary: { used_percent: 55, window_minutes: 10080, resets_at: reset7d },
        },
      },
    }) + "\n");

    const codex = run(home).providers.find((p) => p.id === "codex");
    assert.ok(codex);
    assert.deepEqual(
      codex.windows.map((w) => [w.minutes, w.used]),
      [
        [300, 100],
        [10080, 55],
      ]
    );
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("codex jsonl prefers limit_id codex over newer specialized limit_id", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-jsonl-limitid-"));
  try {
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const d = new Date(now);
    const ymd = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")];
    const codexDir = join(home, ".codex", "sessions", ...ymd);
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(join(codexDir, "rollout-limit-id.jsonl"), [
      JSON.stringify({
        timestamp: new Date(now - 60_000).toISOString(),
        payload: {
          type: "token_count",
          rate_limits: {
            plan_type: "plus",
            limit_id: "codex",
            primary: { used_percent: 42, window_minutes: 300, resets_at: nowSec + 3600 },
          },
        },
      }),
      JSON.stringify({
        timestamp: new Date(now - 5_000).toISOString(),
        payload: {
          type: "token_count",
          rate_limits: {
            plan_type: "plus",
            limit_id: "spark",
            primary: { used_percent: 91, window_minutes: 300, resets_at: nowSec + 3600 },
          },
        },
      }),
    ].join("\n") + "\n");

    const codex = run(home).providers.find((p) => p.id === "codex");
    assert.ok(codex);
    assert.deepEqual(codex.windows.map((w) => [w.minutes, w.used]), [[300, 42]]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("codex jsonl scans archived_sessions when sessions dir is absent", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-jsonl-archived-"));
  try {
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const archivedDir = join(home, ".codex", "archived_sessions");
    mkdirSync(archivedDir, { recursive: true });
    writeFileSync(join(archivedDir, "rollout-archived.jsonl"), JSON.stringify({
      timestamp: new Date(now - 30_000).toISOString(),
      payload: {
        type: "token_count",
        rate_limits: {
          plan_type: "plus",
          limit_id: "codex",
          primary: { used_percent: 58, window_minutes: 300, resets_at: nowSec + 3600 },
        },
      },
    }) + "\n");

    const codex = run(home).providers.find((p) => p.id === "codex");
    assert.ok(codex);
    assert.equal(codex.plan, "plus");
    assert.deepEqual(codex.windows.map((w) => [w.minutes, w.used]), [[300, 58]]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("codex jsonl marks highest active window as 100% on newer task_complete usage_limit_exceeded", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-jsonl-reject-"));
  try {
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const d = new Date(now);
    const ymd = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")];
    const codexDir = join(home, ".codex", "sessions", ...ymd);
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(join(codexDir, "rollout-reject.jsonl"), [
      JSON.stringify({
        timestamp: new Date(now - 60_000).toISOString(),
        payload: {
          type: "token_count",
          rate_limits: {
            plan_type: "team",
            limit_id: "codex",
            primary: { used_percent: 88, window_minutes: 300, resets_at: nowSec + 3600 },
            secondary: { used_percent: 30, window_minutes: 10080, resets_at: nowSec + 86400 },
          },
        },
      }),
      JSON.stringify({
        timestamp: new Date(now - 10_000).toISOString(),
        payload: {
          type: "task_complete",
          error: { codex_error_info: "usage_limit_exceeded" },
        },
      }),
    ].join("\n") + "\n");

    const codex = run(home).providers.find((p) => p.id === "codex");
    assert.ok(codex);
    assert.deepEqual(
      codex.windows.map((w) => [w.minutes, w.used]),
      [
        [300, 100],
        [10080, 30],
      ]
    );
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("codex app-server response via CODEX_USAGE_FILE parses rateLimitsByLimitId.codex", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-codex-appserver-"));
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const reset5h = nowSec + 3600;
    const reset7d = nowSec + 86400;
    const sampleFile = join(home, "codex-appserver.json");
    writeFileSync(sampleFile, JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      result: {
        rateLimitsByLimitId: {
          spark: {
            limitId: "spark",
            planType: "pro",
            primary: { usedPercent: 99, windowDurationMins: 300, resetsAt: reset5h },
          },
          codex: {
            limitId: "codex",
            planType: "pro",
            primary: { usedPercent: 54, windowDurationMins: 10080, resetsAt: reset7d },
            secondary: { usedPercent: 19, windowDurationMins: 300, resetsAt: reset5h },
          },
        },
      },
    }));

    const u = run(home, undefined, { CODEX_USAGE_FILE: sampleFile });
    const codex = u.providers.find((p) => p.id === "codex");
    assert.ok(codex);
    assert.equal(codex.plan, "pro");
    assert.equal(u.codex.source, "app-server");
    assert.deepEqual(
      codex.windows.map((w) => [w.minutes, w.used, w.resets_at]),
      [
        [300, 19, reset5h],
        [10080, 54, reset7d],
      ]
    );
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("claude falls back to ~/.claude.json cachedUsageUtilization and ignores mismatched accountUuid", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-claude-json-"));
  const mismatchHome = mkdtempSync(join(tmpdir(), "herdr-office-claude-mismatch-"));
  try {
    const now = Date.now();
    const reset5h = new Date(Math.floor((now + 3600_000) / 1000) * 1000);
    const reset7d = new Date(Math.floor((now + 86400_000) / 1000) * 1000);

    writeFileSync(join(home, ".claude.json"), JSON.stringify({
      oauthAccount: { accountUuid: "acct-1" },
      cachedUsageUtilization: {
        accountUuid: "acct-1",
        fetchedAtMs: now - 5_000,
        utilization: {
          five_hour: { utilization: 34.6, resets_at: reset5h.toISOString() },
          seven_day: { utilization: 61.2, resets_at: reset7d.toISOString() },
        },
      },
    }));

    const matched = run(home);
    const claude = matched.providers.find((p) => p.id === "claude");
    assert.ok(claude);
    assert.equal(matched.claudePlan.source, "claude-json");
    assert.deepEqual(
      claude.windows.map((w) => [w.label, w.used, w.resets_at]),
      [
        ["5 小時", 35, Math.floor(reset5h.getTime() / 1000)],
        ["每週", 61, Math.floor(reset7d.getTime() / 1000)],
      ]
    );

    writeFileSync(join(mismatchHome, ".claude.json"), JSON.stringify({
      oauthAccount: { accountUuid: "acct-current" },
      cachedUsageUtilization: {
        accountUuid: "acct-old",
        fetchedAtMs: now - 5_000,
        utilization: {
          five_hour: { utilization: 80, resets_at: reset5h.toISOString() },
        },
      },
    }));

    const mismatched = run(mismatchHome);
    assert.equal(mismatched.claudePlan, null);
    assert.equal(mismatched.providers.find((p) => p.id === "claude"), undefined);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(mismatchHome, { recursive: true, force: true });
  }
});

test("claude prefers ~/.claude/usage-status.json when newer than claude-usage.json", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-claude-usage-status-"));
  try {
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const data = join(home, ".config", "herdr-app", "data", "office");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "claude-usage.json"), JSON.stringify({
      at: now - 60_000,
      windows: [
        { label: "5 小時額度", used: 15, resets_at: nowSec + 3600 },
        { label: "每週額度", used: 30, resets_at: nowSec + 86400 },
      ],
    }));

    const claudeDir = join(home, ".claude");
    mkdirSync(claudeDir, { recursive: true });
    writeFileSync(join(claudeDir, "usage-status.json"), JSON.stringify({
      _received_at_ts: nowSec - 5,
      rate_limits: {
        five_hour: { used_percentage: 48, resets_at: nowSec + 3600 },
        seven_day: { used_percentage: 77, resets_at: nowSec + 86400 },
      },
    }));

    const u = run(home);
    const claude = u.providers.find((p) => p.id === "claude");
    assert.ok(claude);
    assert.equal(u.claudePlan.source, "usage-status");
    assert.deepEqual(
      claude.windows.map((w) => [w.label, w.used]),
      [
        ["5 小時", 48],
        ["每週", 77],
      ]
    );
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("agy carries forward unexpired cached windows when newer probe returns partial buckets", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-agy-carry-"));
  try {
    const now = Date.now();
    const agyBase = join(home, ".gemini", "antigravity-cli");
    mkdirSync(agyBase, { recursive: true });
    writeFileSync(join(agyBase, "history.jsonl"), JSON.stringify({ timestamp: now, conversationId: "c1", display: "hi" }) + "\n");

    const sampleFile = join(home, "agy-usage.json");
    writeFileSync(sampleFile, JSON.stringify({
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                { id: "gemini-5h", window: "5h", remaining_fraction: 0.88, reset_time: new Date(now + 3600_000).toISOString() },
                { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.75, reset_time: new Date(now + 86400_000).toISOString() },
              ],
            },
            {
              name: "Claude and GPT models",
              buckets: [
                { id: "3p-5h", window: "5h", remaining_fraction: 0.9, reset_time: new Date(now + 3600_000).toISOString() },
                { id: "3p-weekly", window: "weekly", remaining_fraction: 0.45, reset_time: new Date(now + 86400_000).toISOString() },
              ],
            },
          ],
        },
      },
    }));

    const first = run(home, undefined, { OFFICE_SKIP_AGY_CLI: "0", AGY_USAGE_FILE: sampleFile });
    assert.equal(first.providers.find((p) => p.id === "agy").windows.length, 4);

    // Expire the 5m AGY_TTL in quota-cache.json so the second run probes AGY_USAGE_FILE again.
    const cacheFile = join(home, ".config", "herdr-app", "data", "office", "quota-cache.json");
    const cache = JSON.parse(readFileSync(cacheFile, "utf8"));
    cache.agy.fetchedAt = now - 10 * 60_000;
    writeFileSync(cacheFile, JSON.stringify(cache));

    writeFileSync(sampleFile, JSON.stringify({
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Claude and GPT models",
              buckets: [
                { id: "3p-5h", window: "5h", remaining_fraction: 0.6, reset_time: new Date(now + 3600_000).toISOString() },
              ],
            },
          ],
        },
      },
    }));

    const second = run(home, undefined, { OFFICE_SKIP_AGY_CLI: "0", AGY_USAGE_FILE: sampleFile });
    const agy = second.providers.find((p) => p.id === "agy");
    assert.deepEqual(
      agy.windows.map((w) => [w.label, w.minutes, Math.round(w.used)]),
      [
        ["Gem 5h", 300, 12],
        ["Gem 週", 10080, 25],
        ["3P 5h", 300, 40],
        ["3P 週", 10080, 55],
      ]
    );
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("projectUsage aggregates today tokens across Claude Code, Codex, and agy sorted descending", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-office-proj-usage-"));
  try {
    const now = Date.now();
    const d = new Date(now);
    const ymd = [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")];

    // 1. Claude Code: one project resolved from row.cwd, another from encoded project folder name.
    const claudeProj1 = join(home, ".claude", "projects", "C--Users-me-GitHub-herdr-office");
    const claudeProj2 = join(home, ".claude", "projects", "C--Users-me-GitHub-dir-only-app");
    mkdirSync(claudeProj1, { recursive: true });
    mkdirSync(claudeProj2, { recursive: true });
    writeFileSync(join(claudeProj1, "session.jsonl"), JSON.stringify({
      type: "assistant",
      timestamp: new Date(now - 60_000).toISOString(),
      cwd: "C:\\Users\\me\\GitHub\\herdr-office",
      message: {
        id: "cl_1",
        usage: { output_tokens: 1000, input_tokens: 2000, cache_creation_input_tokens: 500, cache_read_input_tokens: 10000 },
      },
    }) + "\n");
    writeFileSync(join(claudeProj2, "session.jsonl"), JSON.stringify({
      type: "assistant",
      timestamp: new Date(now - 50_000).toISOString(),
      message: {
        id: "cl_2",
        usage: { output_tokens: 500, input_tokens: 1500, cache_creation_input_tokens: 0, cache_read_input_tokens: 3000 },
      },
    }) + "\n");

    // 2. Codex: today's sessions/YYYY/MM/DD/*.jsonl with session_meta.cwd + token_count (both last_token_usage and total_token_usage).
    const codexDir = join(home, ".codex", "sessions", ...ymd);
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(join(codexDir, "rollout-shared.jsonl"), [
      JSON.stringify({ type: "session_meta", payload: { cwd: "C:/Users/me/GitHub/herdr-office" } }),
      JSON.stringify({
        timestamp: new Date(now - 30_000).toISOString(),
        payload: {
          type: "token_count",
          info: { last_token_usage: { input_tokens: 4000, cached_input_tokens: 1000, output_tokens: 500 } },
        },
      }),
    ].join("\n") + "\n");
    writeFileSync(join(codexDir, "rollout-big.jsonl"), [
      JSON.stringify({ type: "session_meta", payload: { cwd: "C:/Users/me/GitHub/big-codex-proj" } }),
      JSON.stringify({
        timestamp: new Date(now - 25_000).toISOString(),
        payload: {
          type: "token_count",
          info: { total_token_usage: { input_tokens: 10000, cached_input_tokens: 2000, output_tokens: 1000 } },
        },
      }),
      JSON.stringify({
        timestamp: new Date(now - 20_000).toISOString(),
        payload: {
          type: "token_count",
          info: { total_token_usage: { input_tokens: 25000, cached_input_tokens: 5000, output_tokens: 3000 } },
        },
      }),
    ].join("\n") + "\n");

    // 3. agy: history.jsonl maps conv-agy -> herdr-office; conv-solo falls back to "Antigravity".
    const agyBase = join(home, ".gemini", "antigravity-cli");
    const brainShared = join(agyBase, "brain", "conv-agy", ".system_generated", "logs");
    const brainSolo = join(agyBase, "brain", "conv-solo", ".system_generated", "logs");
    mkdirSync(brainShared, { recursive: true });
    mkdirSync(brainSolo, { recursive: true });
    writeFileSync(join(agyBase, "history.jsonl"), [
      JSON.stringify({ timestamp: now - 10_000, conversationId: "conv-agy", cwd: "C:/Users/me/GitHub/herdr-office", display: "hi" }),
      JSON.stringify({ timestamp: now - 8_000, conversationId: "conv-solo", display: "solo" }),
    ].join("\n") + "\n");
    writeFileSync(join(brainShared, "transcript.jsonl"), JSON.stringify({
      type: "PLANNER_RESPONSE",
      created_at: new Date(now - 5_000).toISOString(),
      input_tokens: 1000,
      output_tokens: 200,
      cache_read_tokens: 800,
    }) + "\n");
    writeFileSync(join(brainSolo, "transcript.jsonl"), JSON.stringify({
      type: "PLANNER_RESPONSE",
      created_at: new Date(now - 4_000).toISOString(),
      input_tokens: 700,
      output_tokens: 300,
      cache_read_tokens: 0,
    }) + "\n");

    const u = run(home);
    assert.ok(u.projectUsage);
    assert.equal(u.projectUsage.totalToday, 54000);
    assert.deepEqual(
      u.projectUsage.today.map((p) => [p.name, p.tokens, p.sources]),
      [
        ["big-codex-proj", 28000, ["codex"]],
        ["herdr-office", 20000, ["claude", "codex", "agy"]],
        ["dir-only-app", 5000, ["claude"]],
        ["Antigravity", 1000, ["agy"]],
      ]
    );
  } finally { rmSync(home, { recursive: true, force: true }); }
});
