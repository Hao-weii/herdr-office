import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { lstatSync, readlinkSync } from "node:fs";
import { setupSidebar, patchTabsSource } from "../scripts/sidebar.mjs";
import { setupStatusLine, statusLineCommand } from "../scripts/setup-statusline.mjs";
import { setupEnv } from "../scripts/setup-env.mjs";
import { createBinResolver, executableCandidates } from "../mods/office/bins.js";

test("executable setup records absolute paths and dry-run leaves no files", () => {
  const base = mkdtempSync(join(tmpdir(), "herdr-office-env-"));
  const appDir = join(base, "app"), local = join(base, "Local"), bin = join(local, "Programs", "herdr-core");
  try {
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "hc.exe"), "fixture");
    const options = { appDir, platform: "win32", home: base, env: { PATH: "", LOCALAPPDATA: local }, log() {} };
    const preview = setupEnv({ ...options, dryRun: true });
    assert.equal(preview.node, process.execPath);
    assert.equal(resolve(preview.hc), join(bin, "hc.exe"));
    assert.equal(existsSync(appDir), false);
    setupEnv(options);
    const file = join(appDir, "data", "office", "env.json");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), preview);
    assert.equal(existsSync(`${file}.tmp`), false);
    const before = readFileSync(file, "utf8");
    setupEnv({ ...options, dryRun: true, env: { PATH: "" } });
    assert.equal(readFileSync(file, "utf8"), before);
    const script = resolve("scripts/setup-env.mjs");
    execFileSync(process.execPath, [script, "--app-dir", join(base, "preview"), "--dry-run"], { stdio: "pipe" });
    assert.equal(existsSync(join(base, "preview")), false);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("runtime executable resolution prefers env.json, caches it and falls back safely", async () => {
  let reads = 0;
  const configured = createBinResolver({
    readConfig: async () => { reads++; return { node: "/custom/node", hc: "/custom/hc" }; },
    exists: (path) => path.startsWith("/custom/"), platform: "macos", execPath: "/other/node",
  });
  assert.equal(await configured("node"), "/custom/node");
  assert.equal(await configured("hc"), "/custom/hc");
  assert.equal(await configured("hc"), "/custom/hc");
  assert.equal(reads, 1);
  const fallback = createBinResolver({ readConfig: () => { throw new Error("missing"); }, exists: (p) => p === "/opt/homebrew/bin/hc", platform: "macos" });
  assert.equal(await fallback("hc"), "/opt/homebrew/bin/hc");
  assert.equal(await fallback("node"), "node");
  assert.ok(executableCandidates("hc", { platform: "windows", localAppData: "C:/Users/test/AppData/Local" }).includes("C:/Users/test/AppData/Local/Programs/herdr-core/hc.exe"));
  assert.ok(executableCandidates("node", { platform: "linux", home: "/home/test" }).includes("/home/test/.local/bin/node"));
  assert.ok(!executableCandidates("hc", { configured: { hc: "relative/hc" } }).includes("relative/hc"));
});

test("tabs patch rejects missing anchors unless already configured", () => {
  assert.throws(() => patchTabsSource("unknown format"), /syncPanel anchor/);
  assert.throws(() => patchTabsSource("this.syncPanel(space, panel, body, enabled);"), /changes anchor/);
  assert.throws(() => patchTabsSource('panelButton("office")'), /syncPanel anchor/);
  assert.throws(() => patchTabsSource('[...enabled, "office"]'), /changes anchor/);
  assert.equal(patchTabsSource('[...enabled, "office"] panelButton("office")').changed, false);
});

test("status line backup, conflict protection, preservation and dry run", () => {
  const base = mkdtempSync(join(tmpdir(), "herdr-office-status-"));
  const home = join(base, "User With Spaces"), dir = join(home, ".claude"), file = join(dir, "settings.json");
  const lines = [];
  const run = (opts = {}) => setupStatusLine({ home, log: (m) => lines.push(m), warn: (m) => lines.push(m), ...opts });
  try {
    assert.equal(run({ dryRun: true }), "dry-run");
    assert.equal(existsSync(dir), false);
    mkdirSync(dir, { recursive: true });
    const original = '{"env":{"HELLO":"world"},"statusLine":{"type":"command","command":"existing"}}';
    writeFileSync(file, original);
    assert.equal(run(), "conflict");
    assert.match(lines.at(-1), /different statusLine/);
    assert.equal(readFileSync(file, "utf8"), original);
    run({ force: true, dryRun: true });
    assert.deepEqual(readdirSync(dir), ["settings.json"]);
    assert.equal(readFileSync(file, "utf8"), original);
    assert.equal(run({ force: true }), "configured");
    const settings = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(settings.env.HELLO, "world");
    assert.equal(settings.statusLine.type, "command");
    assert.equal(settings.statusLine.command, 'node "' + home.replaceAll("\\", "/") + '/.config/herdr-app/mods/office/statusline.mjs"');
    const backups = readdirSync(dir).filter((f) => f.startsWith("settings.json.bak-"));
    assert.equal(backups.length, 1);
    assert.equal(readFileSync(join(dir, backups[0]), "utf8"), original);
    assert.equal(run(), "unchanged");
    assert.equal(readdirSync(dir).length, 2);
    writeFileSync(file, '\uFEFF{"permissions":{"allow":["Read"]}}');
    run();
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).permissions.allow, ["Read"]);
    writeFileSync(file, "not valid json");
    assert.throws(() => run({ force: true }));
    assert.equal(readFileSync(file, "utf8"), "not valid json");
    writeFileSync(file, "[]");
    assert.throws(() => run({ force: true }), /JSON object/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("the status line command keeps the existing Windows form", () => {
  assert.equal(statusLineCommand("C:\\Users\\oright"), "node C:/Users/oright/.config/herdr-app/mods/office/statusline.mjs");
  assert.equal(statusLineCommand("/home/a/"), "node /home/a/.config/herdr-app/mods/office/statusline.mjs");
});

test("install.sh installs the mod, links the skill and sets the status line on macOS and Linux", { skip: process.platform === "win32" }, () => {
  const base = mkdtempSync(join(tmpdir(), "herdr-office-sh-"));
  const home = join(base, "home"), bin = join(base, "bin"), app = join(home, ".config", "herdr-app");
  mkdirSync(home);
  mkdirSync(bin);
  writeFileSync(join(bin, "herdr-app"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const env = { ...process.env, HOME: home, HERDR_APP_HOME: app, PATH: `${bin}:${process.env.PATH}` };
  const run = (...args) => execFileSync("bash", [resolve("install.sh"), ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const skill = resolve("skills/herdr-team");
  const links = [".claude/skills", ".codex/skills", ".gemini/config/skills"].map((d) => join(home, d, "herdr-team"));
  try {
    assert.match(run("--dry-run", "--statusline"), /Dry run only/);
    assert.equal(existsSync(join(app, "mods")), false);
    assert.equal(existsSync(join(home, ".claude")), false);

    run("--statusline");
    assert.equal(existsSync(join(app, "mods", "office", "main.js")), true);
    for (const link of links) {
      assert.equal(lstatSync(link).isSymbolicLink(), true);
      assert.equal(readlinkSync(link), skill);
    }
    const settings = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8"));
    assert.equal(settings.statusLine.command, statusLineCommand(home));

    const again = run("--statusline");
    assert.match(again, /\[claude\] ok +herdr-team/);
    assert.match(again, /already configured/);

    rmSync(links[1]);
    mkdirSync(links[1]);
    assert.throws(() => run(), /real folder/);
    assert.throws(() => run("--bogus"), /Unknown option/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('install.ps1 dry run, isolated Windows installation and repeat installation', { skip: process.platform !== 'win32' }, () => {
  const base = mkdtempSync(join(tmpdir(), 'herdr-office-ps-'));
  const home = join(base, 'User With Spaces'), app = join(home, '.config', 'herdr-app'), bin = join(base, 'bin');
  mkdirSync(home); mkdirSync(bin);
  writeFileSync(join(bin, 'herdr-app.cmd'), '@echo off\r\nexit /b 0\r\n');
  const env = { ...process.env, HOME: home, USERPROFILE: home, HERDR_APP_HOME: app, PATH: `${bin};${process.env.PATH}` };
  const run = (...args) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('install.ps1'), ...args],
    // PowerShell leaves its cache in the current folder when the made-up home has nowhere for it.
    { env, cwd: home, encoding: 'utf8', windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] });
  const snapshot = (dir) => readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name), s = lstatSync(path);
    return s.isSymbolicLink() ? [[path, 'junction', resolve(readlinkSync(path))]] : s.isDirectory() ? snapshot(path) : [[path, readFileSync(path).toString('base64')]];
  });
  const skill = resolve('skills/herdr-team');
  const links = ['.claude/skills', '.codex/skills', '.gemini/config/skills'].map((d) => join(home, d, 'herdr-team'));
  try {
    const before = snapshot(base);
    assert.match(run('-DryRun', '-StatusLine'), /Dry run only/);
    assert.deepEqual(snapshot(base), before, 'dry run must not create or change any files');
    run('-StatusLine');
    for (const file of ['main.js', 'meeting.mjs', 'web/server.mjs', 'img/modern/wall.svg']) {
      assert.deepEqual(readFileSync(join(app, 'mods/office', file)), readFileSync(resolve('mods/office', file)));
    }
    for (const link of links) {
      assert.equal(lstatSync(link).isSymbolicLink(), true);
      assert.equal(resolve(readlinkSync(link)), skill);
    }
    const settings = JSON.parse(readFileSync(join(home, '.claude/settings.json'), 'utf8'));
    assert.equal(settings.statusLine.command, statusLineCommand(home));
    const config = JSON.parse(readFileSync(join(app, 'data/office/env.json'), 'utf8'));
    assert.equal(resolve(config.home), home); assert.equal(resolve(config.node), resolve(process.execPath));
    const installed = snapshot(base), again = run('-StatusLine');
    assert.match(again, /\[claude\] ok +herdr-team/); assert.match(again, /already configured/);
    assert.deepEqual(snapshot(base), installed, 'reinstallation must preserve content and junction targets');
    run('-DryRun', '-StatusLine'); assert.deepEqual(snapshot(base), installed);
  } finally { rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test("sidebar setup clones when missing, patches layout and tabs, and is idempotent", () => {
  const appDir = mkdtempSync(join(tmpdir(), "herdr-office-sidebar-"));
  const layoutDir = join(appDir, "layouts");
  const tabsDir = join(appDir, "mods", "tabs-office");
  const sampleLayout = {
    id: "root",
    children: [
      { id: "tabs", type: "block", content: { mod: "tabs" } },
      { id: "panel-body", type: "stack", children: [{ id: "files", content: { mod: "files" } }, { id: "changes", content: { mod: "changes" } }] },
    ],
  };
  const sampleTabs = [
    'this.syncPanel(space, panel, body, enabled);',
    '.when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))',
    '.when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))',
  ].join("\n");
  const calls = [];
  const runHerdr = (args) => {
    calls.push(args);
    if (args[1] === "layout.clone") {
      mkdirSync(layoutDir, { recursive: true });
      writeFileSync(join(layoutDir, "office.json"), JSON.stringify(sampleLayout));
    }
    if (args[1] === "mod.clone") {
      mkdirSync(tabsDir, { recursive: true });
      writeFileSync(join(tabsDir, "main.js"), sampleTabs);
    }
  };
  try {
    setupSidebar({ appDir, dryRun: true, runHerdr, log: () => {} });
    assert.equal(calls.length, 0);
    assert.equal(existsSync(join(layoutDir, "office.json")), false);

    setupSidebar({ appDir, dryRun: false, runHerdr, log: () => {} });
    assert.equal(calls.length, 3);
    const layout = JSON.parse(readFileSync(join(layoutDir, "office.json"), "utf8"));
    assert.equal(layout.children[0].content.mod, "tabs-office");
    assert.equal(layout.children[1].children.some((c) => c.id === "office" && c.content.mod === "office"), true);
    const tabs = readFileSync(join(tabsDir, "main.js"), "utf8");
    assert.match(tabs, /\[...enabled, "office"\]/);
    assert.match(tabs, /panelButton\("office", "辦公室"/);

    setupSidebar({ appDir, dryRun: false, runHerdr, log: () => {} });
    assert.equal(calls.length, 4);
    assert.equal(tabs.match(/panelButton\("office"/g).length, 1);
  } finally {
    rmSync(appDir, { recursive: true, force: true });
  }
});
