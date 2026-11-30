import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { discoverSubagents, encodeClaudeCwd, agyPending, codexChild, jsonRows } from '../mods/office/subagents.mjs';

test('agy native invocation/creation/report lifecycle and structured tool results', () => {
  const invoke = { step_index: 1, tool_calls: [{ name: 'invoke_subagent', args: { Role: '"reviewer"', Prompt: '"check"' } }] };
  const created = { type: 'GENERIC', content: 'Created the following subagent:\n{"conversationId":"child-1"}' };
  const rows = [invoke, created];
  assert.deepEqual(agyPending(rows).map((x) => [x.id, x.type, x.text]), [['child-1', 'reviewer', 'check']]);
  assert.deepEqual(agyPending([...rows, { type: 'SYSTEM_MESSAGE', content: '[Message] sender=child-1 priority=HIGH content=done' }]), []);
  assert.deepEqual(agyPending([...rows, { type: 'SYSTEM_MESSAGE', content: 'All your subagents and background tasks have been stopped' }]), []);
  const structured = [{ parts: [{ functionCall: { id: 'c1', name: 'invoke_subagent', args: { task: 'work' } } }] }];
  assert.equal(agyPending(structured).length, 1);
  assert.deepEqual(agyPending([...structured, { parts: [{ functionResponse: { id: 'c1', name: 'invoke_subagent', response: { done: true } } }] }]), []);
});

test('Codex requires subagent source and ignores completed or aborted sessions', () => {
  const meta = { type: 'session_meta', payload: { id: 'child', cwd: '/repo', source: { subagent: { thread_spawn: { parent_thread_id: 'parent' } } } } };
  assert.equal(codexChild([meta]).parent, 'parent');
  assert.equal(codexChild([meta, { type: 'event_msg', payload: { type: 'task_complete' } }]), null);
  assert.equal(codexChild([meta, { type: 'event_msg', payload: { type: 'turn_aborted' } }]), null);
  assert.equal(codexChild([{ type: 'session_meta', payload: { source: 'cli' } }]), null);
  assert.equal(jsonRows('{}\n{partial').length, 1);
});

test('shared discovery finds Claude fallback, agy and Codex; excludes stale, finished and ambiguous cwd', async () => {
  const home = mkdtempSync(join(tmpdir(), 'office-subs-')), now = Date.now(), cwd = 'C:\\Work\\Repo';
  const put = (rel, value) => { const p = join(home, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, value); return p; };
  const lines = (rs) => rs.map((r) => JSON.stringify(r)).join('\n');
  try {
    const claude = `.claude/projects/${encodeClaudeCwd(cwd)}/session`;
    put(claude + '.jsonl', '{}');
    put(claude + '/subagents/one.meta.json', JSON.stringify({ agentType: 'Explore', description: 'read files' }));
    put(claude + '/subagents/done.meta.json', '{"finished":true}');
    const stale = put(claude + '/subagents/stale.meta.json', '{}'); utimesSync(stale, new Date(now - 3600000), new Date(now - 3600000));
    put('.gemini/antigravity-cli/brain/session/.system_generated/logs/transcript.jsonl', lines([{ cwd }, { tool_calls: [{ id: 'agy-child', name: 'invoke_subagent', args: { task: 'review' } }] }]));
    const d = new Date(now), day = `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
    put(`.codex/sessions/${day}/child.jsonl`, lines([{ type: 'session_meta', payload: { id: 'cx-child', cwd, source: { subagent: 'review' } } }]));
    const agents = ['claude-code', 'antigravity', 'codex'].map((app, i) => ({ address: `t${i}`, cwd, app, status: 'working' }));
    const subs = await discoverSubagents({ agents, home, now });
    assert.deepEqual(Object.values(subs).map((xs) => xs.length), [1, 1, 1]);
    assert.equal(subs.t0[0].type, 'Explore'); assert.equal(subs.t1[0].id, 'session:agy-child'); assert.equal(subs.t2[0].id, 'cx-child');
    const ambiguous = await discoverSubagents({ agents: [...agents, { ...agents[2], address: 'duplicate' }], home, now });
    assert.equal(ambiguous.t2, undefined);
    assert.deepEqual(await discoverSubagents({ agents: agents.map((a) => ({ ...a, status: 'idle' })), home, now }), {});
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('Claude session map takes priority even with an ambiguous cwd, malformed files are ignored', async () => {
  const home = mkdtempSync(join(tmpdir(), 'office-subs-'));
  try {
    const transcript = join(home, 'session.jsonl'), dir = join(home, 'session/subagents'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'live.meta.json'), '{}'); writeFileSync(join(dir, 'bad.meta.json'), '{');
    const agents = ['t1', 't2'].map((address) => ({ address, app: 'claude-code', status: 'working', cwd: '/same' }));
    const out = await discoverSubagents({ agents, home, sessionMap: { t1: { transcript } } });
    assert.equal(out.t1.length, 1); assert.equal(out.t2, undefined);
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});
