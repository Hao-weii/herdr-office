import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, rmSync, renameSync, copyFileSync } from 'node:fs';
import { join, resolve, delimiter } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
export const speechExcerpt = (text) => [...String(text).replace(/[`*_>#\[\]]/g, '').replace(/\s+/g, ' ').trim()].slice(0, 44).join('');
// People write a speech in several goes, so a file that isn't empty may still be half a speech. They
// are asked to close it with this line; without it, the speech counts once it has stopped growing.
export const SPEECH_END = '<!-- done -->';
const STILL_POLLS = 40; // 20 s
export function speechOf(raw) {
  const text = String(raw ?? '').trim(), ended = /<!--\s*done\s*-->$/i.test(text);
  return { text: ended ? text.replace(/<!--\s*done\s*-->$/i, '').trim() : text, ended };
}
export function validActions(value, participants) {
  return Array.isArray(value) ? value.filter((a) => a && participants.includes(a.address) && /^[A-Za-z0-9_-]{1,32}$/.test(a.address)
    && typeof a.task === 'string' && a.task.trim() && a.task.length <= 3000).map((a) => ({ address: a.address, task: a.task.trim() })) : [];
}
function resolveHc() {
  if (process.env.HC_BIN) return process.env.HC_BIN;
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const name of process.platform === 'win32' ? ['hc.exe', 'hc.cmd', 'hc'] : ['hc']) {
      if (existsSync(join(dir, name))) return join(dir, name);
    }
  }
  return process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'herdr-core', 'hc.exe') : 'hc';
}
export async function runMeeting(req, options = {}) {
  if (!/^[\w-]+$/.test(req.id) || !req.participants?.length || !Number.isInteger(req.rounds) || req.rounds < 1
    || req.participants.some((p) => !/^[\w-]{1,32}$/.test(p.address))
    || new Set(req.participants.map((p) => p.address)).size !== req.participants.length) throw new Error('Invalid meeting request');
  const call = promisify(execFile);
  const binary = resolveHc();
  const hc = options.hc ?? (async (args) => (await call(binary, args, { encoding: 'utf8', windowsHide: true, timeout: 30000 })).stdout);
  const sleep = options.sleep ?? ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  const DATA = join(options.home ?? process.env.HERDR_APP_HOME ?? join(homedir(), '.config', 'herdr-app'), 'data', 'office');
  const WORK = join(options.tmp ?? tmpdir(), 'herdr-office', 'meetings', req.id), KEEP = join(DATA, 'meetings', req.id);
  const transcript = join(WORK, 'transcript.md'), stateFile = join(DATA, 'meeting.json');
  mkdirSync(WORK, { recursive: true }); mkdirSync(KEEP, { recursive: true });
  const who = (p) => p.name ? `${p.name}（${p.tool}）` : `${p.tool} ${p.address}`;
  const state = { id: req.id, topic: req.topic, rounds: req.rounds, participants: req.participants.map((p) => p.address),
    runner: process.env.HC_TERMINAL_ID ?? null, round: 0, speaker: null, speakers: [], actions: [], summary: '', status: 'running', started_at: Date.now(), dir: KEEP };
  const save = (extra = {}) => {
    Object.assign(state, extra, { updated_at: Date.now() });
    writeFileSync(`${stateFile}.tmp`, JSON.stringify(state)); renameSync(`${stateFile}.tmp`, stateFile);
  };
  const cancelled = () => existsSync(join(DATA, `cancel-${req.id}`));
  const info = async (address) => { try { return JSON.parse(await hc(['get', address, '--json'])); } catch { return null; } };
  const status = (t) => t?.state === 'live' ? (t.status?.state ?? t.status ?? 'unknown') : 'gone';
  async function ask(p, file, message) {
    rmSync(file, { force: true });
    const before = await info(p.address), st = status(before);
    if (cancelled() || ['gone', 'blocked', 'error', 'tired'].includes(st)) {
      save({ speakers: state.speakers.filter((a) => a !== p.address) }); return { why: '無法發言，跳過' };
    }
    try { await hc(['send', p.address, message]); }
    catch { save({ speakers: state.speakers.filter((a) => a !== p.address) }); return { why: '訊息發送失敗' }; }
    if (['idle', 'done'].includes(st)) {
      for (let k = 0; k < 4; k++) {
        await sleep(400);
        const after = await info(p.address);
        const cur = status(after);
        if (cur === 'working' || cur === 'blocked') break;
        let pasted = false;
        try { pasted = /\[Pasted (?:Content|text)\b/i.test(String(await hc(['read', p.address])).split('\n').slice(-15).join('\n')); } catch { /* optional */ }
        if (!pasted && (after?.turn ?? 0) > (before?.turn ?? 0)) break;
        if (pasted || k === 0) {
          try { await hc(['keys', p.address, 'enter']); } catch { /* still check for speech */ }
          if (!pasted) break;
        }
      }
    }
    const read = () => { try { return speechOf(readFileSync(file, 'utf8')); } catch { return speechOf(''); } };
    const heard = (text) => {
      save({ last_speech: { speaker: p.address, text: speechExcerpt(text), at: Date.now() }, speakers: state.speakers.filter((a) => a !== p.address) });
      return { text };
    };
    let draft = '', since = 0;
    for (let i = 0; i < (options.maxPolls ?? 2400) && !cancelled(); i++) {
      const { text, ended } = read();
      if (text !== draft) { draft = text; since = i; }
      if (text && (ended || i - since >= STILL_POLLS)) return heard(text);
      const st = status(await info(p.address));
      if (['gone', 'blocked', 'error', 'tired'].includes(st) || (i > 3 && st !== 'working')) break;
      await sleep(500);
    }
    // They have stopped: whatever stands there now is the speech.
    const { text } = read();
    if (text && !cancelled()) return heard(text);
    save({ speakers: state.speakers.filter((a) => a !== p.address) });
    return { why: cancelled() ? '會議已停止' : '沒有寫出發言' };
  }
  writeFileSync(transcript, `# 會議：${req.topic}\n\n參加者：${req.participants.map(who).join('、')}\n\n`); save();
  try {
    for (let r = 1; r <= req.rounds && !cancelled(); r++) {
      const active = [];
      for (const p of req.participants) if (!['gone', 'blocked', 'error', 'tired'].includes(status(await info(p.address)))) active.push(p);
      const speak = async (p) => {
        if (r !== 1) save({ round: r, speaker: p.address, speakers: [] });
        const file = join(WORK, `r${r}-${p.address}.md`);
        return ask(p, file, `[會議] 題目：${req.topic}，參加者：${req.participants.map(who).join('、')}，第 ${r}/${req.rounds} 輪。`
          + (r === 1 ? '請獨立思考，不要讀其他人的發言。' : `先讀完整紀錄 ${transcript}，針對其他人的意見交叉回應。`)
          + ` 用繁體中文寫下 150 字以內看法到：${file}。寫完後在最後另起一行寫 ${SPEECH_END}，代表發言完整，然後停下來：不要改任何程式碼、不要做其他事，也不用回覆訊息。`)
          .catch(() => { save({ speakers: state.speakers.filter((a) => a !== p.address) }); return { why: '發言讀取失敗' }; });
      };
      const append = (p, out) => appendFileSync(transcript, `## ${who(p)} · 第 ${r} 輪\n\n${out.text ?? `（${out.why}）`}\n\n`);
      if (r === 1) {
        save({ round: 1, speaker: null, speakers: active.map((p) => p.address) });
        const results = await Promise.all(active.map(speak));
        active.forEach((p, i) => append(p, results[i]));
      } else for (const p of active) { if (cancelled()) break; append(p, await speak(p)); }
    }
    if (!cancelled()) {
      const active = [];
      for (const p of req.participants) if (!['gone', 'blocked', 'error', 'tired'].includes(status(await info(p.address)))) active.push(p);
      const lead = active.find((p) => p.tool === 'Claude Code') ?? active[0];
      if (lead) {
        save({ status: 'summarizing', speaker: lead.address, speakers: [] });
        const file = join(WORK, 'summary.md'), actionsFile = join(WORK, 'actions.json');
        rmSync(actionsFile, { force: true });
        const out = await ask(lead, file, `[會議] 請讀完整紀錄 ${transcript}，整理結論、共識、分歧及下一步，繁體中文 300 字內。`
          + `先將具體待辦寫入 ${actionsFile}，JSON 陣列 [{"address":"參加者 address","task":"具體任務"}]，合法 address：${state.participants.join('、')}，沒有待辦就寫 []。再將結論寫入：${file}，並在最後另起一行寫 ${SPEECH_END}，代表寫完。然後停下來，不要改程式碼或做其他事。`);
        let actions = [];
        try { actions = validActions(JSON.parse(readFileSync(actionsFile, 'utf8')), state.participants); } catch { /* malformed or absent actions */ }
        writeFileSync(join(KEEP, 'actions.json'), JSON.stringify(actions));
        if (out.text) writeFileSync(join(KEEP, 'summary.md'), out.text);
        save({ actions, summary: out.text ?? '' });
        appendFileSync(transcript, `# 結論\n\n${out.text ?? out.why}\n`);
      }
    }
    copyFileSync(transcript, join(KEEP, 'transcript.md'));
    save({ status: cancelled() ? 'cancelled' : 'done', speaker: null, speakers: [], finished_at: Date.now() });
  } catch (e) {
    copyFileSync(transcript, join(KEEP, 'transcript.md'));
    save({ status: 'error', speaker: null, speakers: [], error: String(e.message ?? e).slice(0, 300), finished_at: Date.now() });
  }
  return state;
}
if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  await runMeeting(JSON.parse(readFileSync(process.argv[2], 'utf8')));
}
