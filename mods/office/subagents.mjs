// File-only discovery, shared by the panel's Node helper and desktop server.
import { readdir, readFile, stat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { toolOf } from './logic.js';
const norm = (s) => String(s ?? '').replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
export const encodeClaudeCwd = (cwd) => String(cwd).replace(/[^A-Za-z0-9]/g, '-');
export function jsonRows(text) {
  return text.split('\n').flatMap((s) => { try { return [JSON.parse(s)]; } catch { return []; } });
}
export function agyPending(rows) {
  const pending = new Map();
  const unlinked = [];
  for (const row of rows) {
    // Native Antigravity logs use tool_calls without call ids, followed by a
    // GENERIC creation result and SYSTEM_MESSAGE reports from the child's id.
    for (const [index, call] of (row.tool_calls ?? []).entries()) if (call.name === 'invoke_subagent' && !call.id) {
      const decode = (value) => { try { return JSON.parse(value); } catch { return value ?? ''; } };
      const id = `pending-${row.step_index ?? rows.indexOf(row)}-${index}`;
      const child = { id, kind: 'agy', type: decode(call.args?.Role ?? call.args?.TypeName) || 'subagent', text: decode(call.args?.Prompt), status: 'working' };
      pending.set(id, child); unlinked.push(id);
    }
    if (row.type === 'GENERIC' && typeof row.content === 'string' && row.content.includes('Created the following subagent:')) {
      const id = row.content.match(/"conversationId"\s*:\s*"([^"]+)"/)?.[1], old = unlinked.shift();
      if (id && old && pending.has(old)) { const child = pending.get(old); pending.delete(old); pending.set(id, { ...child, id }); }
    }
    if (row.type === 'SYSTEM_MESSAGE' && typeof row.content === 'string') {
      const sender = row.content.match(/\[Message\][^\n]*?sender=([^\s]+)/)?.[1];
      if (sender) pending.delete(sender);
      if (/All your subagents.*stopped/i.test(row.content)) { pending.clear(); unlinked.length = 0; }
    }
    const visit = (v) => {
      if (!v || typeof v !== 'object') return;
      const call = v.functionCall ?? (v.name === 'invoke_subagent' ? v : null);
      if (call?.name === 'invoke_subagent') {
        let args = call.args ?? call.arguments ?? {};
        try { if (typeof args === 'string') args = JSON.parse(args); } catch { args = {}; }
        const id = call.id ?? v.id ?? args.subagent_id ?? args.task_id;
        if (id) pending.set(id, { id, kind: 'agy', type: args.name ?? args.subagent_type ?? 'subagent', text: args.task ?? args.prompt ?? args.description ?? '', status: 'working' });
      }
      const response = v.functionResponse;
      if (response && !response.response?.conversationId) pending.delete(response.id ?? v.id ?? response.response?.subagent_id);
      if (['tool_result', 'function_call_output'].includes(v.type)) pending.delete(v.tool_use_id ?? v.call_id);
      if (/subagent.*(?:completed|finished|ended)/i.test(v.type ?? '')) pending.delete(v.subagent_id ?? v.id);
      for (const [key, child] of Object.entries(v)) if (!['functionCall', 'functionResponse'].includes(key)) {
        if (Array.isArray(child)) child.forEach(visit); else if (child && typeof child === 'object') visit(child);
      }
    };
    visit(row);
  }
  return [...pending.values()];
}
export function codexChild(rows) {
  const meta = rows.find((r) => r.type === 'session_meta')?.payload;
  if (!meta || !(meta.source?.subagent || meta.source === 'subagent')) return null;
  if (rows.some((r) => ['session_end', 'session_completed'].includes(r.type)
    || r.type === 'event_msg' && ['task_complete', 'turn_aborted', 'shutdown', 'session_end'].includes(r.payload?.type))) return null;
  return { cwd: meta.cwd, id: meta.id, parent: meta.source?.subagent?.thread_spawn?.parent_thread_id,
    kind: 'codex', type: meta.agent_role ?? 'subagent', text: meta.agent_nickname ?? '', status: 'working' };
}
async function files(dir) { try { return await readdir(dir); } catch { return []; } }
async function json(path, fallback) { try { return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')); } catch { return fallback; } }
// Read the head for metadata, tail for lifecycle events, and cap I/O on long conversations.
async function rows(path) {
  const f = await open(path, 'r');
  try {
    const { size } = await f.stat(), cap = 1000000;
    if (size <= cap) return jsonRows(await f.readFile('utf8'));
    const head = Buffer.alloc(16384), tail = Buffer.alloc(cap);
    await f.read(head, 0, head.length, 0); await f.read(tail, 0, cap, size - cap);
    return [...jsonRows(head.toString().split('\n').slice(0, -1).join('\n')), ...jsonRows(tail.toString().split('\n').slice(1).join('\n'))];
  } finally { await f.close(); }
}
export async function discoverSubagents({ agents, home = homedir(), sessionMap = {}, now = Date.now(), activeMs = 20 * 60000 }) {
  const out = {}, active = agents.filter((a) => ['working', 'blocked'].includes(a.status));
  const recent = async (path) => { try { return now - (await stat(path)).mtimeMs < activeMs; } catch { return false; } };
  const add = (a, child) => { if (a) (out[a.address] ??= []).push(child); };
  // Ambiguous cwd matches are intentionally left unassigned.
  const match = (tool, cwd) => { const xs = active.filter((a) => toolOf(a) === tool && norm(a.cwd) === norm(cwd) && cwd); return xs.length === 1 ? xs[0] : null; };
  for (const a of active.filter((a) => toolOf(a) === 'Claude Code')) {
    let transcript = sessionMap[a.address]?.transcript;
    if (!transcript && a.cwd) {
      const dir = join(home, '.claude', 'projects', encodeClaudeCwd(a.cwd));
      const candidates = [];
      for (const f of await files(dir)) if (f.endsWith('.jsonl') && await recent(join(dir, f))) candidates.push({ path: join(dir, f), at: (await stat(join(dir, f))).mtimeMs });
      if (match('Claude Code', a.cwd)?.address === a.address) transcript = candidates.sort((x, y) => y.at - x.at)[0]?.path;
    }
    if (!transcript) continue;
    const dir = transcript.replace(/\.jsonl$/, '') + '/subagents';
    for (const f of await files(dir)) if (f.endsWith('.meta.json')) {
      const meta = await json(join(dir, f), null);
      if (meta && !meta.finished && await recent(join(dir, f))) add(a, { id: `${a.address}:${f.replace(/\.meta\.json$/, '')}`, kind: 'claude', type: meta.agentType ?? 'subagent', text: meta.description ?? '', status: 'working' });
    }
  }
  const brain = join(home, '.gemini', 'antigravity-cli', 'brain');
  for (const dir of active.some((a) => toolOf(a) === 'agy') ? await files(brain) : []) {
    const path = join(brain, dir, '.system_generated', 'logs', 'transcript.jsonl');
    if (!await recent(path)) continue;
    try {
      const records = await rows(path);
      const meta = records.find((r) => r.cwd || r.payload?.cwd);
      const workspace = records.filter((r) => r.type === 'GENERIC' && r.content?.includes('Created the following subagent:'))
        .map((r) => r.content.match(/"workspaceUris"\s*:\s*\[\s*"([^"]+)"/)?.[1]).find(Boolean);
      const cwd = meta?.cwd ?? meta?.payload?.cwd ?? (workspace ? fileURLToPath(workspace) : null);
      let parent = match('agy', cwd);
      if (!parent) { const xs = active.filter((a) => toolOf(a) === 'agy'); if (xs.length === 1 && !cwd) parent = xs[0]; }
      for (const child of agyPending(records)) add(parent, { ...child, id: `${dir}:${child.id}` });
    } catch { /* partial file */ }
  }
  const days = new Set([now, now - 86400000].map((at) => {
    const d = new Date(at); return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
  }));
  for (const day of active.some((a) => toolOf(a) === 'Codex') ? days : []) {
    const dir = join(home, '.codex', 'sessions', day);
    for (const file of await files(dir)) if (file.endsWith('.jsonl') && await recent(join(dir, file))) {
      try { const child = codexChild(await rows(join(dir, file))); if (child) add(match('Codex', child.cwd), child); } catch { /* partial file */ }
    }
  }
  return out;
}
if (process.argv.includes('--scan')) {
  const input = JSON.parse(process.argv[process.argv.indexOf('--scan') + 1]);
  console.log(JSON.stringify(await discoverSubagents(input)));
}
