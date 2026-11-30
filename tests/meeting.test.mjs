import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMeeting, speechExcerpt, validActions } from '../mods/office/meeting.mjs';

test('first round sends independently in parallel, later rounds see preceding speech, actions are filtered', async () => {
  const home = mkdtempSync(join(tmpdir(), 'office-meeting-'));
  const work = join(home, 'herdr-office/meetings/test'), sent = [], pending = [];
  let peak = 0, inFlight = 0;
  try {
    const hc = async ([verb, address, message]) => {
      if (verb === 'get') return JSON.stringify({ state: 'live', status: { state: 'working' } });
      if (verb !== 'send') return '';
      sent.push(message);
      const first = message.includes('第 1/2 輪');
      if (first) {
        assert.ok(!message.includes('transcript.md'));
        peak = Math.max(peak, ++inFlight);
        await new Promise((resolve) => { pending.push(resolve); if (pending.length === 2) pending.forEach((ok) => ok()); });
        // Finish t2 first, while the transcript order must remain t1, t2.
        if (address === 't1') await new Promise((ok) => setTimeout(ok, 10));
        inFlight--;
        writeFileSync(join(work, `r1-${address}.md`), `**${address}**\n獨立意見`);
      } else if (message.includes('第 2/2 輪')) {
        const transcript = readFileSync(join(work, 'transcript.md'), 'utf8');
        assert.match(transcript, /t1.*第 1 輪/s); assert.match(transcript, /t2.*第 1 輪/s);
        if (address === 't2') assert.match(transcript, /t1.*第 2 輪/s);
        writeFileSync(join(work, `r2-${address}.md`), '交叉回應');
      } else {
        writeFileSync(join(work, 'actions.json'), JSON.stringify([{ address: 't2', task: ' 完成驗證 ' }, { address: 'stranger', task: '禁止' }, { address: 't1', task: '' }]));
        writeFileSync(join(work, 'summary.md'), '會議結論');
      }
      return '';
    };
    const state = await runMeeting({ id: 'test', topic: '題目', rounds: 2, participants: [{ address: 't1', tool: 'Claude Code' }, { address: 't2', tool: 'Codex' }] }, { hc, home, tmp: home });
    assert.equal(peak, 2); assert.equal(sent.length, 5); assert.equal(state.status, 'done');
    assert.equal(state.summary, '會議結論'); assert.deepEqual(state.actions, [{ address: 't2', task: '完成驗證' }]);
    assert.deepEqual(JSON.parse(readFileSync(join(state.dir, 'actions.json'), 'utf8')), state.actions);
    assert.deepEqual(state.speakers, []); assert.equal(state.last_speech.text, '會議結論');
    const transcript = readFileSync(join(state.dir, 'transcript.md'), 'utf8');
    assert.ok(transcript.indexOf('t1 · 第 1 輪') < transcript.indexOf('t2 · 第 1 輪'));
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('cancelled meetings keep the transcript and never summarize or dispatch', async () => {
  const home = mkdtempSync(join(tmpdir(), 'office-meeting-')); let sends = 0;
  try {
    const hc = async ([verb]) => {
      if (verb === 'get') return JSON.stringify({ state: 'live', status: 'working' });
      if (verb === 'send') { sends++; writeFileSync(join(home, 'data/office/cancel-stop'), 'stop'); }
      return '';
    };
    const state = await runMeeting({ id: 'stop', topic: '取消', rounds: 2, participants: [{ address: 't1', tool: 'Codex' }] }, { home, tmp: home, hc });
    assert.equal(state.status, 'cancelled'); assert.equal(sends, 1); assert.equal(state.summary, '');
    assert.match(readFileSync(join(state.dir, 'transcript.md'), 'utf8'), /會議已停止/);
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('missing speech and malformed actions finish cleanly, idle sends get an Enter nudge', async () => {
  const home = mkdtempSync(join(tmpdir(), 'office-meeting-')); const commands = [];
  try {
    const hc = async (args) => { commands.push(args); return args[0] === 'get' ? JSON.stringify({ state: 'live', status: 'idle', turn: 2 }) : ''; };
    const state = await runMeeting({ id: 'empty', topic: '題目', rounds: 1, participants: [{ address: 't1', tool: 'Codex' }] }, { home, tmp: home, hc, sleep: async () => {}, maxPolls: 1 });
    assert.equal(state.status, 'done'); assert.deepEqual(state.actions, []);
    assert.equal(commands.filter((a) => a[0] === 'keys').length, 2);
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('excerpt is clean, single line and 44 Unicode characters; invalid actions are excluded', () => {
  assert.equal(speechExcerpt('# **結論**\n   下一步'), '結論 下一步');
  assert.equal([...speechExcerpt('😀'.repeat(60))].length, 44);
  assert.deepEqual(validActions({}, ['t1']), []);
  assert.deepEqual(validActions([{ address: 't1', task: 'x'.repeat(3001) }, { address: '../x', task: 'x' }], ['t1']), []);
});
