import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { browserCandidates, screenshotArgs, previewFixture, preparePreview, previewEnv, validPreviewPng } from '../scripts/preview.mjs';

const run = promisify(execFile);

test('headless browser discovery covers standard Windows, macOS and Linux installations', () => {
  const win = browserCandidates('win32', { ProgramFiles: 'C:/Program Files', 'ProgramFiles(x86)': 'C:/Program Files (x86)' }).map((p) => p.replaceAll('\\', '/'));
  for (const root of ['C:/Program Files', 'C:/Program Files (x86)']) {
    assert.ok(win.includes(`${root}/Microsoft/Edge/Application/msedge.exe`));
    assert.ok(win.includes(`${root}/Google/Chrome/Application/chrome.exe`));
  }
  assert.ok(browserCandidates('darwin', {}).includes('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'));
  assert.ok(browserCandidates('darwin', {}).includes('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'));
  assert.ok(browserCandidates('linux', {}).includes(join('/usr/bin', 'chromium')));
});

test('screenshot arguments isolate a browser profile and preserve paths with spaces', () => {
  const args = screenshotArgs({ url: 'http://127.0.0.1:12345/', profile: '/tmp/Demo Profile', screenshot: '/tmp/Demo Image.png' });
  for (const expected of ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1280,820', '--virtual-time-budget=6000', '--user-data-dir=/tmp/Demo Profile', '--screenshot=/tmp/Demo Image.png']) assert.ok(args.includes(expected));
  assert.equal(args.at(-1), 'http://127.0.0.1:12345/');
  assert.ok(args.includes('--force-device-scale-factor=1'));
  assert.ok(!args.includes('--no-sandbox'));
  assert.throws(() => screenshotArgs({ url: 'https://example.com/' }), /local HTTP/);
});

test('preview fixture uses only synthetic isolated files, quotas, colleagues and icons', async () => {
  const base = await mkdtemp(join(tmpdir(), 'office-preview-test-'));
  const now = new Date(2026, 10, 30, 14).getTime();
  try {
    const config = previewFixture(base, now), prepared = await preparePreview(base, now);
    assert.equal(prepared.home, join(base, 'home'));
    assert.ok(config.files.every(([path]) => resolve(path).startsWith(resolve(base) + (process.platform === 'win32' ? '\\' : '/'))));
    assert.equal(await readFile(join(config.data, 'demo'), 'utf8'), 'agents=9\nhour=14\nfloor=1\n');
    const talk = (await readFile(join(config.data, 'talk.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(talk.length, 2); assert.deepEqual(talk.map((row) => row.from), ['demo0', 'you']);
    assert.ok(talk.every((row) => row.to.startsWith('demo')));
    const usage = JSON.parse(await readFile(join(config.data, 'claude-usage.json'), 'utf8'));
    assert.deepEqual(usage.windows.map((w) => w.used), [28, 36]);
    for (const name of ['claude', 'codex', 'antigravity']) assert.match(await readFile(join(config.app, 'icons', name + '.svg'), 'utf8'), /^<svg/);
    assert.equal(JSON.parse(await readFile(join(config.app, 'shared.json'), 'utf8'))['office.style'], 'modern');
  } finally { await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('a demo server shows made-up quotas and never starts agy or codex, whose sign-in page would open in the real browser', async () => {
  const base = await mkdtemp(join(tmpdir(), 'office-preview-test-'));
  try {
    const fixture = await preparePreview(base);
    const env = previewEnv(fixture, 12345, { ...process.env, PATH: 'kept', AGY_USAGE_FILE: 'C:/real/usage.json', AGY_BIN: 'never-run' });
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', `const { readAgyQuota } = await import(${JSON.stringify(new URL('../mods/office/usage-providers.mjs', import.meta.url).href)});
      console.log(JSON.stringify(await readAgyQuota({ home: process.env.HOME, dataDir: process.env.HERDR_APP_HOME + '/data/office' })));`], { env });
    assert.deepEqual(JSON.parse(stdout).windows.map((w) => [w.label, w.used]), [['Gem 5h', 19], ['Gem 週', 43], ['3P 5h', 7], ['3P 週', 32]]);
    assert.equal(env.OFFICE_SKIP_CODEX_CLI, '1');
    await assert.rejects(readFile(join(fixture.data, 'agy-usage-cli.log')), 'agy was not run');
    assert.equal(env.PATH, 'kept');
    for (const key of ['HOME', 'USERPROFILE', 'HERDR_APP_HOME', 'AGY_USAGE_FILE', 'CODEX_HOME', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP', 'TMPDIR'])
      assert.ok(resolve(env[key]).startsWith(resolve(base)), key);
    for (const script of ['preview.mjs', 'record-demo.mjs'])
      assert.match(await readFile(new URL(`../scripts/${script}`, import.meta.url), 'utf8'), /env: previewEnv\(fixture, port\)/);
  } finally { await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('preview PNG validation requires the full magic signature and more than 5KB', () => {
  const good = Buffer.alloc(5121); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(good);
  assert.equal(validPreviewPng(good), true);
  assert.equal(validPreviewPng(good.subarray(0, 5120)), false);
  good[7] = 0; assert.equal(validPreviewPng(good), false);
  assert.equal(validPreviewPng(Buffer.from('not a PNG')), false);
});
