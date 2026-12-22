// talk.jsonl: who said what to whom, one JSON line a message. Several programs add to it at the same
// time (tell.mjs from any agent, the panel, the web server), so nobody rewrites it: a writer only
// appends its line, and a full file is renamed to talk.old.jsonl as a whole. A line being added at
// that moment lands in one of the two, never nowhere. Readers take both.
//
//   node talk-log.mjs <data folder> <entry as JSON>     add one line (how the panel does it)
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { joinTalk } from "./logic.js";

const FULL = 96 * 1024; // well over the 100 messages anyone shows
const STALE_LOCK = 10000;

export function appendTalk(directory, entry, full = FULL) {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "talk.jsonl");
  appendFileSync(path, JSON.stringify(entry) + "\n");
  // The line is safe by now; a file that couldn't be put away is put away after the next message.
  try { if (statSync(path).size > full) putAway(directory, path, full); } catch { /* next time */ }
}

// One at a time: a second rename would put the few new lines over the many old ones.
function putAway(directory, path, full) {
  const lock = `${path}.lock`;
  try { mkdirSync(lock); } catch {
    if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK) rmdirSync(lock); // left by a program that was stopped
    return;
  }
  try { if (statSync(path).size > full) renameSync(path, join(directory, "talk.old.jsonl")); } finally { rmdirSync(lock); }
}

// The newer file first: put away in between, its lines then show up twice rather than not at all.
export function readTalk(directory) {
  const read = (name) => { try { return readFileSync(join(directory, name), "utf8"); } catch { return ""; } };
  const now = read("talk.jsonl");
  return joinTalk(read("talk.old.jsonl"), now);
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  appendTalk(process.argv[2], JSON.parse(process.argv[3]));
}
