import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { appendTalk, readTalk } from "../mods/office/talk-log.mjs";
import { joinTalk, parseTalkHistory } from "../mods/office/logic.js";
import { log } from "../skills/herdr-team/scripts/tell.mjs";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const SCRIPT = join(ROOT, "mods/office/talk-log.mjs");
const run = promisify(execFile);
const entry = (at, text = `message ${at}`) => ({ at, from: "you", to: "t1", text });
const rows = (directory) => readTalk(directory).trim().split("\n").map(JSON.parse);
async function inFolder(work) {
  const directory = mkdtempSync(join(tmpdir(), "office-talk-"));
  try { await work(directory); } finally { rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
}

test("programs writing at the same time lose no message, not even while the log is put away", () => inFolder(async (directory) => {
  const writers = 6, each = 150;
  // Room for every message in the two files together, yet small enough to be put away on the way.
  const code = `const { appendTalk } = await import(${JSON.stringify(pathToFileURL(SCRIPT).href)});
    const [who] = process.argv.slice(1);
    for (let i = 0; i < ${each}; i++) appendTalk(${JSON.stringify(directory)}, { at: Date.now(), from: who, to: "t1", text: who + ":" + i }, 45000);`;
  await Promise.all(Array.from({ length: writers }, (_, k) => run(process.execPath, ["--input-type=module", "-e", code, `w${k}`])));
  assert.ok(existsSync(join(directory, "talk.old.jsonl")), "the log was put away once");
  const said = rows(directory).map((row) => row.text);
  assert.equal(said.length, writers * each);
  assert.equal(new Set(said).size, writers * each);
  for (let k = 0; k < writers; k++) assert.deepEqual(said.filter((x) => x.startsWith(`w${k}:`)), Array.from({ length: each }, (_, i) => `w${k}:${i}`));
  assert.deepEqual(readdirSync(directory).sort(), ["talk.jsonl", "talk.old.jsonl"].filter((name) => existsSync(join(directory, name))));
}));

test("the log stays small and its latest hundred messages stay readable", () => inFolder((directory) => {
  for (let at = 0; at < 3000; at++) appendTalk(directory, entry(at, "很".repeat(120)));
  for (const name of readdirSync(directory)) assert.ok(readFileSync(join(directory, name)).length < 100 * 1024, name);
  assert.deepEqual(parseTalkHistory(readTalk(directory), 100).map((row) => row.at), Array.from({ length: 100 }, (_, i) => 2999 - i));
}));

test("a lock left behind only delays putting the log away", () => inFolder((directory) => {
  const lock = join(directory, "talk.jsonl.lock");
  mkdirSync(lock);
  appendTalk(directory, entry(1), 10);
  assert.ok(existsSync(lock) && !existsSync(join(directory, "talk.old.jsonl")));
  utimesSync(lock, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  appendTalk(directory, entry(2), 10); // clears the lock
  appendTalk(directory, entry(3), 10);
  assert.ok(!existsSync(lock) && existsSync(join(directory, "talk.old.jsonl")));
  assert.deepEqual(rows(directory).map((row) => row.at), [1, 2, 3]);
}));

test("the two files read as one, also when the log is put away between reading them", () => {
  assert.equal(joinTalk("a\n", "b\n"), "a\nb\n");
  assert.equal(joinTalk("a\nb\n", "b\n"), "a\nb\n");
  assert.equal(joinTalk("", "b\n"), "b\n");
  assert.equal(joinTalk("a\n", ""), "a\n");
  assert.equal(joinTalk(null, null), "");
});

test("the panel's way in: one line from the command line", () => inFolder(async (directory) => {
  const data = join(directory, "資料 夾", "office");
  await run(process.execPath, [SCRIPT, data, JSON.stringify(entry(5, "請檢查「測試」\n第二行"))]);
  assert.deepEqual(rows(data), [entry(5, "請檢查「測試」\n第二行")]);
}));

test("tell.mjs writes through the office's log, and only appends where there is no office", () => inFolder(async (home) => {
  const data = join(home, "data", "office");
  await log(entry(1), home);
  assert.deepEqual(rows(data).map((row) => row.at), [1]);
  const mod = join(home, "mods", "office");
  mkdirSync(mod, { recursive: true });
  writeFileSync(join(mod, "talk-log.mjs"), `import { writeFileSync } from "node:fs"; export const appendTalk = (directory, x) => writeFileSync(directory + "/through-the-office", String(x.at));`);
  await log(entry(2), home);
  assert.equal(readFileSync(join(data, "through-the-office"), "utf8"), "2");
  assert.deepEqual(rows(data).map((row) => row.at), [1]);
}));
