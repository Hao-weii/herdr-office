// The office's pure logic: where agents go, which layout fits, and text formatting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ARCHETYPES, DEFAULT_NAMES, assignDefaultNames, DOCKS, detectPanelDock, repositionPanelLayout, POSE_H, footLabelBox, assignPalettes, projectGroupOf, groupRoster, footText, offDesk, inferActivity, rackStatus, RACK, queueLabel, skySuffix, worldArt } from '../mods/office/logic.js';
import { readFileSync, readdirSync } from 'node:fs';
import {
  WALL_H, POD_H, POD_X, SEAT_X, LOUNGE_H, MEET_H, SCENE_W, QUEUE_X, QUEUE_Y, LOUNGE_SPOTS, PALETTES,
  paletteOf, task, spot, windowName, tokens, resetsIn, pickLayout, meetingOn, toolOf,
  menuItems, nextInQueue, DESK_PAD, tagWidth, packTags, seatAt, seatPlace, podRect, assignSeats, podsPerOffice, demoAgents, errandSpot, WINDOW_X, phaseAt, clockText, DEMO,
  openFileCommand, isQuotaError, stepErrands, buildSceneFrame, ERRAND_MS, WALK, WALK_FACES, ISO_WALK_FACES, DOOR, STYLES, FRUIT_NAMES, agoText, parseTalkHistory,
} from "../mods/office/logic.js";

test('five two-character worlds have complete identical SVG inventories and preserve their own skies', () => {
  assert.deepEqual(STYLES.map((s) => [s.id, s.label]), [['modern', '現代'], ['cozy', '木質'], ['night', '夜間'], ['guild', '公會'], ['space', '星際']]);
  assert.equal(STYLES.find((s) => s.id === 'guild').floorKind, 'stone');
  assert.equal(STYLES.find((s) => s.id === 'space').floorKind, 'hull');
  assert.equal(STYLES.find((s) => s.id === 'cozy').glow, true);
  const inventory = readdirSync(new URL('../mods/office/img/modern/', import.meta.url)).sort();
  for (const style of STYLES) {
    assert.deepEqual(readdirSync(new URL(`../mods/office/img/${style.id}/`, import.meta.url)).sort(), inventory);
    for (const phase of ['day', 'dusk', 'night']) {
      const suffix = skySuffix(style.id, phase);
      assert.ok(inventory.includes(`wall${suffix}.svg`));
      if (['guild', 'space', 'night'].includes(style.id)) { assert.equal(suffix, ''); assert.equal(worldArt(style.id, phase), style.id); }
    }
  }
  assert.equal(skySuffix('modern', 'dusk'), '-dusk'); assert.equal(worldArt('cozy', 'night'), 'night');
  const wall = (id, phase = '') => readFileSync(new URL(`../mods/office/img/${id}/wall${phase}.svg`, import.meta.url), 'utf8');
  assert.notEqual(wall('guild'), wall('modern')); assert.notEqual(wall('space'), wall('night'));
  assert.match(wall('modern', '-night'), /#e8bb76/); // actual generated city window lights
  assert.match(wall('guild'), /#ffd08a/); // torch glow
  assert.match(wall('space'), /#c0b3ba/); // near planetary ring
  assert.match(readFileSync(new URL('../mods/office/img/cozy/lounge.svg', import.meta.url), 'utf8'), /#ffe39a10/);
});

test('activity inference covers command/read/plan keywords and returns independent palettes', () => {
  for (const word of ['test', 'BUILD', 'bash', 'run', 'npm', 'git', 'ci', 'check', '驗證', '測試']) assert.equal(inferActivity({ title: word }).kind, 'cmd', word);
  for (const word of ['read', 'search', 'grep', 'find', 'review', 'inspect', '盤點', '檢查', '審核']) assert.equal(inferActivity({ tab_name: word }).kind, 'read', word);
  for (const word of ['plan', 'design', 'spec', 'roadmap', '規劃', '架構']) assert.equal(inferActivity({ status_msg: word }).kind, 'plan', word);
  assert.equal(inferActivity({}).label, '撰寫程式');
  const palette = inferActivity({ title: 'npm test' }); palette.colors[0] = 'modified';
  assert.notEqual(inferActivity({ title: 'npm test' }).colors[0], 'modified');
  assert.equal(new Set(['test', 'read', 'plan', 'unknown'].map((title) => inferActivity({ title }).bg)).size, 4);
});

test('rack counts only actionable states; queue heads stagger and stay inside the floor at every scale', () => {
  assert.equal(rackStatus([{ status: 'working' }, { status: 'done' }]).alert, false);
  const alert = rackStatus([{ status: 'blocked' }, { status: 'tired' }, { status: 'tired' }]);
  assert.equal(alert.blocked, 1); assert.equal(alert.tired, 2); assert.match(alert.text, /1 位需要處理 · 2 位額度耗盡/);
  for (const scale of [0.6, 1, 1.7, 3]) for (const lo of [{ x: 0, y: 224 }, { x: 200, y: 48 }]) {
    const blocked = queueLabel('blocked', [lo.x + QUEUE_X.blocked, lo.y + QUEUE_Y[0], 'wave'], lo, scale);
    const done = queueLabel('done', [lo.x + QUEUE_X.done, lo.y + QUEUE_Y[0], 'cheer'], lo, scale);
    assert.ok(blocked.show && done.show); assert.ok(done.top + 18 <= blocked.top);
    for (const sign of [blocked, done]) { assert.ok(sign.x >= lo.x * scale); assert.ok(sign.x + sign.width <= (lo.x + SCENE_W) * scale); }
    for (const y of QUEUE_Y.slice(1)) assert.equal(queueLabel('blocked', [lo.x + QUEUE_X.blocked, lo.y + y, 'wave'], lo, scale).show, false);
    assert.equal(queueLabel('done', [lo.x + QUEUE_X.done - 5, lo.y + QUEUE_Y[0] + 3, 'cheer'], lo, scale).show, false);
  }
  assert.equal(queueLabel('working', [26, 50, 'type'], { x: 0, y: 0 }, 1), null);
  assert.ok(RACK.x + RACK.w < 28); assert.ok(RACK.y + RACK.h < 30);
});

test("conversation times cover boundaries, future clocks and old local dates", () => {
  const at = new Date(2026, 10, 30, 9, 5).getTime();
  assert.equal(agoText(at, at - 1000), "剛剛");
  assert.equal(agoText(at, at + 59999), "剛剛");
  assert.equal(agoText(at, at + 60000), "1 分鐘前");
  assert.equal(agoText(at, at + 3599999), "59 分鐘前");
  assert.equal(agoText(at, at + 3600000), "1 小時前");
  assert.equal(agoText(at, at + 86399999), "23 小時前");
  assert.equal(agoText(at, at + 86400000), "11/30 09:05");
  assert.equal(agoText(NaN, at), "");
  const entries = Array.from({ length: 40 }, (_, at) => ({ at, from: "you", to: "t1", text: String(at) }));
  const text = entries.map(JSON.stringify).join("\n") + '\n{partial\nnull\n{"at":1}\n';
  const history = parseTalkHistory(text);
  assert.equal(history.length, 30);
  assert.equal(history[0].at, 39);
  assert.equal(history.at(-1).at, 10);
  assert.deepEqual(parseTalkHistory(null), []);
});

test("shared errands clean stale work, track rest and choose every destination deterministically", () => {
  const agents = [{ address: "a", status: "idle", seq: 1 }, { address: "b", status: "working" }];
  const errands = { gone: { until: 999999 }, b: { until: 999999 } }, rested = { gone: 1, b: 1 };
  const cleaned = stepErrands({ agents, errands, rested, now: 100, rng: () => 1 });
  assert.equal(cleaned.changed, true);
  assert.deepEqual(cleaned.errands, {});
  assert.deepEqual(cleaned.rested, { a: 100 });
  assert.deepEqual(rested, { gone: 1, b: 1 });
  assert.ok(errands.gone);
  assert.equal(stepErrands({ agents, ...cleaned, now: 101, rng: () => 0 }).changed, false);
  for (const [index, kind] of ["water", "window", "cat", "chat", "chat", "courtyard"].entries()) {
    const errands = {}, rested = { a: 0 }, now = ERRAND_MS.rest + 1;
    const random = [0, 0, (index + 0.1) / 6, 0, 0];
    const result = stepErrands({ agents, errands, rested, officeOf: { a: 0, b: 0 }, now, rng: () => random.shift() ?? 0 });
    assert.equal(result.changed, true);
    const e = result.errands.a;
    assert.equal(e.kind, kind);
    assert.deepEqual(errands, {});
    if (kind === "chat") assert.equal(e.with, "b");
    if (kind === "courtyard") {
      assert.equal(e.since, now);
      assert.equal(e.until, now + e.route.reduce((sum, s) => sum + s.duration, 0));
    } else assert.equal(e.until, now + WALK.longest + ERRAND_MS.min);
  }
  // Working agents on a different floor cannot become chat targets.
  const e = {};
  const random = [0, 0, 0.99, 0];
  const next = stepErrands({ agents, errands: e, rested: { a: 0 }, officeOf: { a: 0, b: 1 }, now: ERRAND_MS.rest + 1, rng: () => random.shift() ?? 0 });
  assert.equal(next.errands.a.kind, "courtyard");
  assert.ok(STYLES.every((style) => style.label && style.ui.label));
  assert.equal(FRUIT_NAMES.apple, "蘋果");
});

test("scene composition preserves outside desk plates, floor ownership, meeting and entrances", () => {
  const all = [
    { address: "a", status: "idle", space: "s", space_name: "One" },
    { address: "b", status: "working", space: "s", space_name: "One" },
    { address: "c", status: "idle", space: "remote", space_name: "Two" },
  ];
  const args = { all, floor: 0, per: 8, cap: 2, seatsMap: { a: 2, b: 0, c: 8 }, ownerMap: { 0: "s", 2: "remote" },
    trips: { a: { place: [40, 80, "stand"] } }, stageW: 400, stageH: 700, pref: "tall" };
  const before = structuredClone(args), frame = buildSceneFrame(args);
  assert.deepEqual(args, before);
  assert.deepEqual(frame.list.map((a) => a.address), ["a", "b"]);
  assert.deepEqual(frame.owner, { 0: "s" });
  assert.equal(frame.rows, 1);
  assert.deepEqual(frame.inside.map((p) => p.a.address), ["b"]);
  assert.equal(frame.farPlates[0].a.address, "a");
  assert.equal(frame.gateOpen, true);
  assert.deepEqual(frame.counts, { s: 2 });
  assert.equal(Object.keys(frame.colors).length, 2);
  assert.deepEqual(frame.legend, [["s", "One"]]);
  const meeting = { participants: ["b", "c"] };
  const first = buildSceneFrame({ ...args, meeting });
  assert.equal(first.placed.find((p) => p.a.address === "c").seat, null);
  assert.equal(first.L.meet, true);
  assert.equal(buildSceneFrame({ ...args, floor: 1, meeting }).list.length, 0);
  const incoming = buildSceneFrame({ ...args, trips: {}, entering: { a: 0 } });
  assert.deepEqual(incoming.at.a.place, [...DOOR, "stand"]);
});

test("scene composition gives meetings and conversations precedence over errands", () => {
  const all = [{ address: "a", status: "idle", space: "s" }, { address: "b", status: "working", space: "s" }];
  const args = { all, per: 8, cap: 2, seatsMap: { a: 0, b: 1 }, ownerMap: { 0: "s" }, stageW: 400, stageH: 700 };
  const errands = { a: { kind: "cat" } };
  const frame = buildSceneFrame({ ...args, errands });
  assert.equal(frame.at.a.errand.kind, "cat");
  const talk = buildSceneFrame({ ...args, errands, talks: [{ from: "a", to: "b", text: "hello" }] });
  assert.equal(talk.at.a.talk.text, "hello");
  assert.equal(talk.at.a.errand, undefined);
  assert.equal(talk.at.a.place[0], talk.at.b.place[0] + 17);
  const meeting = buildSceneFrame({ ...args, errands, talks: [{ from: "a", to: "b" }], meeting: { participants: ["a", "b"] } });
  assert.equal(meeting.at.a.meeting, true);
  assert.equal(meeting.at.a.talk, undefined);
});

test("meeting minutes open with each platform's own opener", () => {
  assert.deepEqual(openFileCommand("windows", "C:\\Users\\a b\\meetings\\1\\", "transcript.md"),
    ["cmd", ["/c", "start", "", "C:\\Users\\a b\\meetings\\1\\transcript.md"]]);
  assert.deepEqual(openFileCommand("macos", "/Users/a/meetings/1", "transcript.md"), ["open", ["/Users/a/meetings/1/transcript.md"]]);
  assert.deepEqual(openFileCommand("linux", "/home/a/meetings/1/", "transcript.md"), ["xdg-open", ["/home/a/meetings/1/transcript.md"]]);
});

const lo = { x: 0, y: 200 };

test("an agent keeps its look: same address, same palette, always in range", () => {
  for (const a of ["t1", "t2", "t10", "vps/t7"]) {
    assert.equal(paletteOf(a), paletteOf(a));
    assert.ok(paletteOf(a) >= 0 && paletteOf(a) < PALETTES);
  }
});

test("a working agent sits at its seat: near seats back to us, far seats facing us", () => {
  assert.deepEqual(spot({ status: "working" }, 0, 0, lo), [POD_X[0] + SEAT_X[0], WALL_H + 51, "type"]);
  assert.deepEqual(spot({ status: "working" }, 3, 0, lo), [POD_X[0] + SEAT_X[1], WALL_H + 3, "typeFront"]);
  // Pod 1 is to the right of pod 0; pod 2 starts the next row.
  assert.equal(spot({ status: "working" }, 4, 0, lo)[0], POD_X[1] + SEAT_X[0]);
  assert.equal(spot({ status: "working" }, 8, 0, lo)[1], WALL_H + POD_H + 51);
});

test("agents that need the person queue at the person's desk: waiting left, finished right", () => {
  assert.deepEqual(spot({ status: "blocked" }, 0, 0, lo), [lo.x + QUEUE_X.blocked, lo.y + QUEUE_Y[0], "wave"]);
  assert.deepEqual(spot({ status: "done" }, 3, 1, lo), [lo.x + QUEUE_X.done, lo.y + QUEUE_Y[1], "cheer"]);
  // A full queue starts a second, slightly offset line rather than stacking on one spot.
  const fifth = spot({ status: "blocked" }, 0, QUEUE_Y.length, lo);
  assert.notDeepEqual(fifth, spot({ status: "blocked" }, 0, 0, lo));
});

test("idle agents fill the lounge spots in order, then go round again offset", () => {
  const [x, y, pose] = LOUNGE_SPOTS[0];
  assert.deepEqual(spot({ status: "idle" }, 0, 0, { x: 200, y: 48 }), [200 + x, 48 + y, pose]);
  assert.notDeepEqual(spot({ status: "idle" }, 0, LOUNGE_SPOTS.length, lo), spot({ status: "idle" }, 0, 0, lo));
});

test("a narrow panel stacks the rooms, a wide one puts them side by side", () => {
  const narrow = pickLayout({ stageW: 380, stageH: 640, rows: 2, meet: false });
  assert.equal(narrow.wide, false);
  assert.equal(narrow.h, WALL_H + 2 * POD_H + DESK_PAD + LOUNGE_H);
  const wide = pickLayout({ stageW: 860, stageH: 450, rows: 2, meet: false });
  assert.equal(wide.wide, true);
  assert.equal(wide.w, SCENE_W * 2);
  assert.deepEqual(wide.lo, { x: SCENE_W, y: WALL_H });
});

test("the person's layout choice wins over what fits", () => {
  assert.equal(pickLayout({ stageW: 860, stageH: 450, rows: 2, meet: false, pref: "tall" }).wide, false);
  assert.equal(pickLayout({ stageW: 380, stageH: 640, rows: 2, meet: false, pref: "wide" }).wide, true);
});

test("a meeting adds the meeting room under the desks and moves the lounge down", () => {
  const off = pickLayout({ stageW: 380, stageH: 640, rows: 2, meet: false, pref: "tall" });
  const on = pickLayout({ stageW: 380, stageH: 640, rows: 2, meet: true, pref: "tall" });
  assert.equal(on.h - off.h, MEET_H);
  assert.equal(on.lo.y - off.lo.y, MEET_H);
  assert.deepEqual(on.mo, { x: 0, y: WALL_H + 2 * POD_H + DESK_PAD });
});

test("the room never shrinks below a readable scale", () => {
  assert.equal(pickLayout({ stageW: 10, stageH: 10, rows: 2, meet: false }).s, 0.6);
});

test("what an agent is on: a named tab, else its own title, never a path or a bare number", () => {
  assert.equal(task({ tab_name: "fix login", title: "x" }), "fix login");
  assert.equal(task({ tab_name: "1", title: "✦  Working on tests" }), "Working on tests");
  assert.equal(task({ tab_name: "1", title: "C:\\Users\\me\\repo" }), "");
  assert.equal(task({ tab_name: "2", title: "t4", address: "t4" }), "");
});

test("quota windows and token counts read naturally", () => {
  assert.equal(windowName(10080), "每週");
  assert.equal(windowName(300), "5 小時");
  assert.equal(tokens(371027), "371K");
  assert.equal(tokens(1111396), "1.1M");
  assert.equal(tokens(25_000_000), "25M");
  assert.equal(tokens(42), "42");
});

test("reset times count down and say when they have passed", () => {
  const now = Math.floor(Date.now() / 1000);
  assert.equal(resetsIn(now - 10), "已重置");
  assert.match(resetsIn(now + 3 * 3600 + 60), /^3 小時後重置$/);
  assert.match(resetsIn(now + 50 * 3600 + 120), /^2 天 2 小時後重置$/);
  assert.match(resetsIn(now + 90), /分鐘後重置$/);
});

test("a meeting counts as on only while running and recently updated", () => {
  assert.equal(meetingOn(null), false);
  assert.equal(meetingOn({ status: "running", updated_at: Date.now() }), true);
  assert.equal(meetingOn({ status: "done", updated_at: Date.now() }), false);
  assert.equal(meetingOn({ status: "running", updated_at: Date.now() - 60 * 60000 }), false);
});

test("tools get their usual names", () => {
  assert.equal(toolOf({ app: "claude-code" }), "Claude Code");
  assert.equal(toolOf({ app: "antigravity" }), "agy");
  assert.equal(toolOf({ program: { name: "Pi" } }), "Pi");
});

const ag = (address, space) => ({ address, space, space_name: space });

test("each space gets its own pod; a pod's four seats fill near side first", () => {
  const { seats, owner, pods } = assignSeats([ag("a1", "web"), ag("a2", "web"), ag("b1", "api"), ag("a3", "web")]);
  assert.deepEqual([seats.a1, seats.a2, seats.a3], [0, 1, 2]);
  assert.equal(seats.b1, 4);
  assert.deepEqual(owner, { 0: "web", 1: "api" });
  assert.equal(pods, 2);
  assert.equal(seatAt(0).north, false);
  assert.equal(seatAt(2).north, true);
});

test("an agent keeps its seat when others come and go", () => {
  const first = assignSeats([ag("a1", "web"), ag("b1", "api"), ag("b2", "api")]).seats;
  // A new web agent and a departed one change nothing for the rest.
  const next = assignSeats([ag("a0", "web"), ag("a1", "web"), ag("b2", "api")], first).seats;
  assert.equal(next.a1, first.a1);
  assert.equal(next.b2, first.b2);
  assert.equal(next.a0, 1);
});

test("a full pod sends its space to an empty pod, else a new one; a vacated pod is free again", () => {
  const web = ["w1", "w2", "w3", "w4", "w5"].map((x) => ag(x, "web"));
  const { seats, owner } = assignSeats([...web, ag("o1", "ops")]);
  assert.equal(seats.w5, 4);
  assert.equal(seats.o1, 8);
  assert.deepEqual(owner, { 0: "web", 1: "web", 2: "ops" });
  // Web shrinks to one pod: the next new space takes pod 1, not a new pod 3.
  const later = assignSeats([ag("w1", "web"), ag("o1", "ops"), ag("x1", "x")], seats);
  assert.equal(later.seats.x1, 4);
});

test("a seat someone clicked waits for its space's next agent", () => {
  const { seats } = assignSeats([ag("a1", "web"), ag("a2", "web")], { a1: 0 }, Infinity, [{ space: "web", seat: 3 }]);
  assert.equal(seats.a2, 3);
  // Another space can't take it.
  const other = assignSeats([ag("b1", "api")], {}, Infinity, [{ space: "web", seat: 0 }]);
  assert.equal(other.seats.b1, 4);
});

test("pods sit two to a row, each with its rug rectangle", () => {
  assert.equal(podRect(0).x, POD_X[0]);
  assert.equal(podRect(1).x, POD_X[1]);
  assert.equal(podRect(2).y, WALL_H + POD_H + 1);
  assert.ok(podRect(0).x + podRect(0).w <= podRect(1).x);
  assert.deepEqual(seatPlace(1), [POD_X[0] + SEAT_X[1], WALL_H + 51, "type"]);
});

test("the demo office has the size asked for, every agent seated once", () => {
  assert.equal(demoAgents(30).length, 30);
  const { seats } = assignSeats(demoAgents(30));
  assert.equal(new Set(Object.values(seats)).size, 30);
  assert.equal(DEMO.length, 9);
});
test("errands take an idle agent to the cooler, the window, the cat, or beside a coworker", () => {
  assert.deepEqual(errandSpot("water", lo), [lo.x + 9, lo.y + 22, "standBack"]);
  assert.equal(errandSpot("window", lo, 0)[0], WINDOW_X[0]);
  assert.notDeepEqual(errandSpot("window", lo, 0), errandSpot("window", lo, 1));
  assert.notDeepEqual(errandSpot("window", lo, 0), errandSpot("window", lo, WINDOW_X.length));
  assert.equal(errandSpot("chat", lo, 0, [34, 81, "type"])[0], 34 + 15);
  assert.equal(errandSpot("chat", lo), null);
});

test("the window follows the clock: day, sunset, night", () => {
  const at = (h) => new Date(2026, 0, 1, h, 30);
  assert.equal(phaseAt(at(6)), "day");
  assert.equal(phaseAt(at(16)), "day");
  assert.equal(phaseAt(at(17)), "dusk");
  assert.equal(phaseAt(at(19)), "night");
  assert.equal(phaseAt(at(2)), "night");
  assert.equal(clockText(new Date(2026, 0, 1, 9, 5)), "09:05");
});

test("an office holds as many pods as fit at a readable size, at least one row", () => {
  // A tall side panel fits more rows than a short one.
  const tall = podsPerOffice({ stageW: 360, stageH: 900 });
  const short = podsPerOffice({ stageW: 360, stageH: 380 });
  assert.ok(tall > short);
  assert.equal(short % 2, 0);
  assert.ok(podsPerOffice({ stageW: 50, stageH: 50 }) >= 2);
});

test("a full office opens the next one; a space stays in its office while it has room", () => {
  // Two pods per office: web takes pods 0 and 1, so api starts office 2 at pod 2.
  const web = Array.from({ length: 7 }, (_, i) => ag(`w${i}`, "web"));
  const { seats, offices } = assignSeats([...web, ag("a1", "api")], {}, 2);
  assert.equal(Math.floor(seats.a1 / 4), 2);
  assert.equal(offices, 2);
  // An eighth web agent fills pod 1's last seat instead of moving to office 2.
  const more = assignSeats([...web, ag("w7", "web"), ag("a1", "api")], seats, 2);
  assert.equal(Math.floor(more.seats.w7 / 4), 1);
  // A ninth: office 1 is full, so web opens a pod in office 2 next to api.
  const ninth = assignSeats([...web, ag("w7", "web"), ag("w8", "web"), ag("a1", "api")], more.seats, 2);
  assert.equal(Math.floor(ninth.seats.w8 / 4), 3);
});

test("the wall shows the space tags that fit in two lines, then a +N chip", () => {
  const w = tagWidth("web");
  assert.ok(tagWidth("網站") > tagWidth("ab"));
  // Room for exactly two tags a line.
  const width = 2 * w + 4;
  assert.equal(packTags([w, w, w], width), 3);
  assert.equal(packTags([w, w, w, w], width), 4);
  // A fifth doesn't fit: three tags and the chip.
  assert.equal(packTags([w, w, w, w, w], width, 2, 4, w), 3);
  assert.equal(packTags([], width), 0);
});

test("the right-click menu fits the agent's status, stopping work last", () => {
  const ids = (a) => menuItems(a).map((x) => x.id);
  assert.equal(ids({ status: "blocked" })[0], "focus");
  assert.ok(!ids({ status: "blocked" }).includes("dispatch"));
  assert.equal(ids({ status: "working" })[0], "peek");
  assert.ok(ids({ status: "working" }).includes("interrupt"));
  assert.ok(!ids({ status: "idle" }).includes("interrupt"));
  assert.equal(ids({ status: "idle" })[0], "dispatch");
  assert.equal(ids({ status: "done" })[0], "focus");
  for (const status of ["blocked", "tired", "done", "working", "idle"]) {
    const items = menuItems({ status });
    const firstDanger = items.findIndex((x) => x.danger);
    if (firstDanger >= 0) assert.ok(items.slice(firstDanger).every((x) => x.danger));
  }
  assert.ok(!ids({ status: "tired" }).includes("dispatch"));
  assert.ok(ids({ status: "tired" }).includes("kill"));
  assert.equal(menuItems({ status: "idle", pinned: true }).find((x) => x.id === "pin").label, "取消釘選");
  assert.deepEqual(ids({ intern: true }), ["peek", "focus", "kill"]);
});

test("the next one at the person's desk: the longest-waiting blocked, else a finished one", () => {
  const a = (address, status, seq) => ({ address, status, seq });
  assert.equal(nextInQueue([a("d", "done", 1), a("b2", "blocked", 9), a("b1", "blocked", 3)]).address, "b1");
  assert.equal(nextInQueue([a("w", "working", 1), a("d", "done", 5)]).address, "d");
  assert.equal(nextInQueue([a("w", "working", 1), a("t", "tired", 2)]), null);
});

test("quota/rate-limit errors are detected and slump the agent over its own desk", () => {
  // Herdr terminals() shape
  assert.equal(isQuotaError({ status: "error", report: { msg: "You've hit your 5-hour limit · resets 1:50pm (Asia/Taipei)" } }), true);
  // hc get --json shape
  assert.equal(isQuotaError({ status: { state: "error", msg: "Rate limit exceeded (429)" } }), true);
  // Non-quota error or non-error status
  assert.equal(isQuotaError({ status: "error", report: { msg: "ENOENT: file not found" } }), false);
  assert.equal(isQuotaError({ status: "blocked", report: { msg: "Allow edit?" } }), false);
  assert.equal(isQuotaError(null), false);
  // Slumped at its own seat (north: slumpFront, south: slumpBack)
  assert.deepEqual(spot({ status: "tired" }, 0, 0, lo), [POD_X[0] + SEAT_X[0], WALL_H + 47, "slumpBack"]);
  assert.deepEqual(spot({ status: "tired" }, 3, 0, lo), [POD_X[0] + SEAT_X[1], WALL_H + 3, "slumpFront"]);
});

import { quotaPacing, recoveryText } from '../mods/office/logic.js';
test('quota pacing enforces elapsed, proportional and early-exhaustion thresholds', () => {
  const now = 1800000000000;
  const pace = (used, elapsed, total = 300) => quotaPacing({ used, minutes: total, resetsAt: now / 1000 + (total - elapsed) * 60, now });
  assert.equal(pace(50, 45), '依目前速度約 45 分鐘後達上限');
  assert.equal(pace(50, 4), '');
  assert.equal(pace(26, 60), ''); // exactly 1.3 times the elapsed share
  assert.equal(pace(99, 295), ''); // less than ten minutes early
  assert.equal(pace(0, 45), ''); assert.equal(pace(100, 45), '');
  assert.equal(pace(50, 301), '');
  assert.equal(quotaPacing({ used: 50, minutes: NaN, resetsAt: now / 1000, now }), '');
  assert.match(pace(20, 100, 10080), /分鐘後達上限/);
});
test('recovery uses matching provider earliest future reset then status message fallback', () => {
  const now = new Date(2026, 10, 30, 10, 0).getTime();
  const usage = { providers: [
    { id: 'claude', windows: [{ resets_at: (now - 60000) / 1000 }, { resets_at: (now + 7200000) / 1000 }, { resets_at: (now + 3600000) / 1000 }] },
    { id: 'codex', windows: [{ resets_at: (now + 1800000) / 1000 }] }
  ] };
  assert.equal(recoveryText({ app: 'claude-code' }, usage, now), '預計 11:00 恢復');
  assert.equal(recoveryText({ app: 'codex' }, usage, now), '預計 10:30 恢復');
  assert.equal(recoveryText({ app: 'agy', status_msg: 'resets in 45 minutes' }, usage, now), '預計 10:45 恢復');
  assert.equal(recoveryText({ app: 'agy', status_msg: 'resets 1:30 pm' }, usage, now), '預計 13:30 恢復');
  assert.equal(recoveryText({ app: 'agy', status_msg: 'resets 12am' }, usage, now), '預計 00:00 恢復');
  assert.equal(recoveryText({ app: 'agy', status_msg: 'resets 77:99' }, usage, now), '');
  assert.equal(recoveryText({ app: 'agy' }, null, now), '');
});

test('twelve complete sprite palettes avoid collisions, remain stable for later arrivals and preserve input', () => {
  assert.equal(PALETTES,12);
  const files=readdirSync(new URL('../mods/office/img/',import.meta.url));
  const poses=files.filter(f=>f.endsWith('-0.svg')&&!f.startsWith('ring-')&&!f.startsWith('intern-')).map(f=>f.replace('-0.svg',''));
  const internPoses=files.filter(f=>f.endsWith('-0.svg')&&f.startsWith('intern-')).map(f=>f.replace('-0.svg',''));
  assert.equal(poses.length,21);
  assert.equal(internPoses.length,4);
  for(const pose of [...poses,...internPoses]) for(let i=0;i<12;i++) assert.ok(files.includes(`${pose}-${i}.svg`),`${pose}-${i}`);
  assert.equal(new Set(Array.from({length:12},(_,i)=>readFileSync(new URL(`../mods/office/img/head-${i}.svg`,import.meta.url),'utf8'))).size,12);
  const list=[]; for(let i=0;list.length<13;i++) if(paletteOf(`collision${i}`)===0) list.push({address:`collision${i}`,seq:list.length});
  const input=JSON.stringify(list), first=assignPalettes(list.slice(0,12));
  assert.equal(new Set(Object.values(first)).size,12);
  const extended=assignPalettes(list); for(const a of list.slice(0,12)) assert.equal(extended[a.address],first[a.address]);
  assert.deepEqual(assignPalettes([...list].reverse()),extended); assert.equal(JSON.stringify(list),input);
  assert.deepEqual(assignPalettes([]),{});
});

test('default tool tabs and shell path titles never conceal the useful terminal title', () => {
  for(const tab_name of ['Claude','CLAUDE CODE','codex','Antigravity','agy','123','  Codex  ']) assert.equal(task({tab_name,title:'● Km-mcp 請求範圍交接'}),'Km-mcp 請求範圍交接');
  assert.equal(task({tab_name:'自訂任務',title:'其他標題'}),'自訂任務');
  for(const title of ['powershell.exe','CMD.EXE','bash','zsh','C:\\Windows\\System32\\powershell.exe','C:/Windows/cmd.exe','/usr/bin/bash','~/work','Claude Code']) assert.equal(task({tab_name:'Claude Code',title}), '', title);
});

test('cwd grouping supports both separators, roots, case equality and stable grouped status order', () => {
  const base={space:'s',space_name:'AI-Workspace'};
  assert.deepEqual(projectGroupOf({...base,cwd:'C:\\GitHub\\herdr-office\\'}),{key:'s:herdr-office',label:'herdr-office',space:'s',spaceName:'AI-Workspace'});
  assert.equal(projectGroupOf({...base,cwd:'/home/me/focusflow/'}).label,'focusflow');
  assert.equal(projectGroupOf({...base,cwd:'/home/ai-workspace'}).key,'space:s');
  for(const cwd of ['C:\\','C:/','/','']) assert.equal(projectGroupOf({...base,cwd}).label,'AI-Workspace');
  assert.equal(projectGroupOf({}).label,'未分類');
  const rows=[{...base,address:'blocked',cwd:'/a/focusflow'},{...base,address:'working',cwd:'/a/herdr-office'},{...base,address:'done',cwd:'/a/focusflow'}];
  const groups=groupRoster(rows,{s:'#123456'});
  assert.deepEqual(groups.map(g=>[g.label,g.color,g.agents.map(a=>a.address)]),[['focusflow','#123456',['blocked','done']],['herdr-office','#123456',['working']]]);
  assert.equal(groupRoster([rows[0],{...rows[0],space:'other'}],{}).length,2);
  assert.deepEqual(groupRoster([],{}),[]);
  assert.equal(footText({...base,cwd:'/a/focusflow'},''),'focusflow');
  assert.equal(footText({tab_name:'Task'},'小明'),'小明');
  assert.equal([...footText({},'😀'.repeat(12))].length,10);
  for(const pose of ['type','typeFront','slumpFront','slumpBack']) assert.equal(offDesk(pose),false);
  for(const pose of ['stand','sofa','back','wave','cheer','walk']) assert.equal(offDesk(pose),true);
});

test('queue rows leave clean foot-label space and bounded labels remain inside both room edges', () => {
  assert.deepEqual(QUEUE_Y,[34,65,96]);
  for(const scale of [0.6,1,1.5,1.8,2,3]) {
    const minX=141*scale,maxX=200*scale,width=Math.min(62,maxX-minX-6);
    const boxes=QUEUE_Y.map(y=>footLabelBox({place:[184,y],poseH:21,scale,minX,maxX,width}));
    for(const b of boxes) { assert.ok(b.left>=minX+3); assert.ok(b.left+b.width<=maxX-3+1e-8); }
    for(let i=1;i<boxes.length;i++) { assert.ok(boxes[i].top>=boxes[i-1].top+13); if(scale>=1.5)assert.ok(boxes[i-1].top+13<=QUEUE_Y[i]*scale); }
  }
  assert.deepEqual(footLabelBox({place:[184,34],poseH:21,scale:2,minX:282,maxX:400}),{left:335,top:111,width:62});
  assert.equal(footLabelBox({place:[1,20],poseH:19,scale:1,minX:0,maxX:200}).left,3);
  const court=footLabelBox({place:[198,40],poseH:21,scale:1.5,minX:0,maxX:300}); assert.ok(court.left+court.width<=297);
});

test('twelve interleaved archetypes keep exact pose sizes and distinct front/back silhouettes', () => {
  assert.deepEqual(ARCHETYPES,['耳機積木偶','毛球帽偶','貓耳積木偶','鴨舌帽偶','嫩芽積木偶','貝雷帽偶','兜帽駭客偶','護目鏡偶','小皇冠偶','蝴蝶結偶','光環積木偶','雙丸子偶']);
  const poses=['stand',...WALK_FACES.flatMap(face=>[`walk${face}A`,`walk${face}B`]),'sofa','back','standBack','typeFront','typeA','typeB','slumpFront','slumpBack','waveA','waveB','cheer','head'];
  const mask=(pose,i)=>{
    const svg=readFileSync(new URL(`../mods/office/img/${pose}-${i}.svg`,import.meta.url),'utf8'), w=pose==='head'?12:16,h=pose==='head'?11:POSE_H[pose];
    assert.match(svg,new RegExp(`viewBox="0 0 ${w} ${h}"`));
    const rows=Array.from({length:h},()=>Array(w).fill('.'));
    for(const m of svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/g)){
      const [x,y,rw,rh]=m.slice(1).map(Number); assert.ok(x+rw<=w&&y+rh<=h,`${pose}-${i} bounds`);
      for(let yy=y;yy<y+rh;yy++)for(let xx=x;xx<x+rw;xx++)rows[yy][xx]='#';
    }
    return rows.map(row=>row.join(''));
  };
  for(const pose of poses)for(let i=0;i<12;i++)mask(pose,i);
  for(const pose of ['stand','standBack','typeA','head']) assert.equal(new Set(Array.from({length:12},(_,i)=>mask(pose,i).join('\n'))).size,12,pose+' silhouette');
  for(let i=0;i<12;i++)assert.deepEqual(mask('walkLeftA',i),mask('walkRightA',i).map(row=>[...row].reverse().join('')),'left mirrors right '+i);
  const iso=readdirSync(new URL('../mods/office/img/iso/',import.meta.url));
  for(const face of ISO_WALK_FACES)for(const frame of ['A','B'])for(let i=0;i<12;i++)assert.ok(iso.includes(`walk${face}${frame}-${i}.svg`));
  for(let i=0;i<12;i++)assert.deepEqual(mask('typeA',i).slice(0,7),mask('standBack',i).slice(0,7),'back-view ear/hat/horn remains visible '+i);
  for(const pose of ['stand','waveA','waveB','cheer'])for(let i=0;i<12;i++){
    const svg=readFileSync(new URL(`../mods/office/img/intern-${pose}-${i}.svg`,import.meta.url),'utf8');
    assert.match(svg,new RegExp(`viewBox="0 0 16 ${POSE_H[pose]}"`));
  }
});

test('assignDefaultNames gives unique short nicknames and preserves explicit custom names', () => {
  const list = Array.from({ length: 12 }, (_, i) => ({ address: `a${i}`, seq: i }));
  const names = assignDefaultNames(list, { a0: '隊長' });
  assert.equal(names.a0, '隊長');
  const assigned = list.map((a) => names[a.address]);
  assert.equal(new Set(assigned).size, 12);
  for (const a of list.slice(1)) assert.ok(DEFAULT_NAMES.includes(names[a.address]));
  // Stable across re-ordering
  const reversed = assignDefaultNames([...list].reverse(), { a0: '隊長' });
  assert.deepEqual(reversed, names);
});

test('repositionPanelLayout moves Herdr panel between left, right, top and bottom cleanly', () => {
  const base = {
    id: 'root', type: 'row',
    children: [
      { id: 'sidebar', type: 'column' },
      { id: 'work', type: 'column', children: [
        { id: 'work-body', type: 'row', children: [
          { id: 'main', type: 'block' },
          { id: 'panel', type: 'column', hidden: true, size: { px: 368 }, children: [{ id: 'panel-body', type: 'stack' }] },
        ] },
      ] },
    ],
  };
  assert.equal(detectPanelDock(base), 'right');
  const snapshot = JSON.stringify(base);
  for (const dock of DOCKS.map((d) => d.id)) {
    const moved = repositionPanelLayout(base, dock);
    assert.equal(detectPanelDock(moved), dock);
    const body = moved.children[1].children[0];
    assert.equal(body.type, dock === 'top' || dock === 'bottom' ? 'column' : 'row');
    const panel = body.children.find((c) => c.id === 'panel');
    assert.equal(panel.hidden, false);
    assert.equal(panel.children[0].id, 'panel-body');
  }
  assert.equal(JSON.stringify(base), snapshot);
  assert.equal(repositionPanelLayout(base, 'center'), null);
});

import { footLabelWidth, layoutFootLabels, sceneFootLabels } from '../mods/office/logic.js';
test('foot labels fit text and pack crowded sofas, water cooler, six-person queues and courtyard tea seats', () => {
  assert.equal(footLabelWidth('a'),24); assert.ok(Math.abs(footLabelWidth('工匠')-31.2)<1e-8);
  assert.equal(footLabelWidth('很長的同事名字'),58); assert.ok(Math.abs(footLabelWidth('abc',30)-28.8)<1e-8);
  assert.deepEqual(LOUNGE_SPOTS.slice(0,3).map(p=>p[0]),[42,70,98]);
  const cases=[
    [[42,34,'sofa'],[70,34,'sofa'],[98,34,'sofa']],
    [[42,34,'sofa'],[70,34,'sofa'],[98,34,'sofa'],[18,58,'stand']],
    ...[false,true].map(sign=>QUEUE_Y.flatMap(y=>[157,184].map(x=>[x,y,sign?'wave':'cheer']))),
    [[72,92,'sofa'],[96,92,'sofa'],[120,92,'sofa']]
  ];
  for(const scale of [1,1.25,1.5,2]) for(const [index,places] of cases.entries()) {
    const items=places.map((place,i)=>({key:String(i),place,poseH:POSE_H[place[2]]??21,text:'Codex工匠',scale,minX:index===2||index===3?141*scale:0,maxX:200*scale,hasTopSign:index===2||index===3}));
    const boxes=layoutFootLabels(items,{maxY:132*scale});
    assert.deepEqual(layoutFootLabels([...items].reverse(),{maxY:132*scale}),boxes);
    const rects=Object.values(boxes);
    for(let i=0;i<rects.length;i++) {
      const a=rects[i]; assert.ok(a.left>=items[i].minX+3); assert.ok(a.left+a.width<=200*scale-3+1e-8); assert.ok(a.top>=2&&a.top+a.height<=132*scale-2);
      for(const b of rects.slice(i+1)) assert.ok(a.left+a.width<=b.left||b.left+b.width<=a.left||a.top+a.height<=b.top||b.top+b.height<=a.top,JSON.stringify({index,scale,a,b}));
    }
  }
});
test('foot layout respects obstacles, top signs and emits foot-to-tag leaders without changing inputs',()=>{
  const items=[{key:'a',place:[50,20],poseH:21,text:'工程師',scale:1,maxX:200},{key:'b',place:[52,20],poseH:21,text:'工匠',scale:1,maxX:200,hasTopSign:true}];
  const before=JSON.stringify(items), obstacle={left:20,top:42,width:80,height:16};
  const boxes=layoutFootLabels(items,{maxY:160,obstacles:[obstacle]});
  assert.equal(JSON.stringify(items),before);
  for(const box of Object.values(boxes)) {assert.ok(box.top>=60||box.top+box.height<=40);if(box.leader){assert.equal(box.leader.top,42);assert.equal(box.leader.height,box.top-42);}}
  assert.ok(Object.values(boxes).some(b=>b.leader)); assert.deepEqual(layoutFootLabels([]),{});
});

import { parsePeekItems } from '../mods/office/logic.js';
test('parsePeekItems filters TUI noise, classifies tool/user/alert entries, truncates tool details and merges assistant lines', () => {
  assert.deepEqual(parsePeekItems([]), []);
  assert.deepEqual(parsePeekItems(null), []);

  const items = parsePeekItems([
    '────────────────────────',
    '╭──────────╮',
    '(ctrl+b to run in background)',
    '└ Allowed by auto mode',
    'shift+tab to cycle modes',
    '[你] 幫我跑單元測試',
    '[工具] Bash npm test',
    '[助理] 正在執行測試套件',
    '• Bash(node --test tests/logic.test.mjs)',
    '  └ Allowed by auto mode',
    '  line 1',
    '  └ line 2',
    '  line 3',
    '  line 4',
    '  line 5',
    'Error: ENOENT no such file',
    'Heads up, usage limit soon',
    'Permission required to write file',
    '第一行摘要說明',
    '第二行補充說明',
    '• 第三行清單內容',
  ]);

  assert.deepEqual(items, [
    { kind: 'user', title: '你', body: '幫我跑單元測試', details: [] },
    { kind: 'tool', title: 'Bash', body: 'npm test', details: [] },
    { kind: 'assistant', title: '助理', body: '正在執行測試套件', details: [] },
    {
      kind: 'tool',
      title: 'Bash',
      body: 'node --test tests/logic.test.mjs',
      details: ['line 1', 'line 2', 'line 3', '…還有 2 行'],
    },
    { kind: 'alert', title: '提示', body: 'Error: ENOENT no such file', details: [] },
    { kind: 'alert', title: '提示', body: 'Heads up, usage limit soon', details: [] },
    { kind: 'alert', title: '提示', body: 'Permission required to write file', details: [] },
    {
      kind: 'assistant',
      title: '輸出',
      body: '第一行摘要說明\n第二行補充說明\n第三行清單內容',
      details: [],
    },
  ]);
});

test('isometric seat, spot and label geometry', async () => {
  const L = await import("../mods/office/logic.js");
  // Seats map to pods and wrap by SEATS_PER_POD; north seats face the viewer.
  const s0 = L.isoSeatAt(0), s2 = L.isoSeatAt(2), s4 = L.isoSeatAt(4);
  assert.equal(s0.pod, 0); assert.equal(s0.north, false);
  assert.equal(s2.north, true);
  assert.equal(s4.pod, 1); assert.equal(s4.k, 0);
  assert.ok(s4.x > s0.x);
  assert.equal(L.isoPodRect(L.ISO_POD_ORIGINS.length).x, L.isoPodRect(0).x); // wraps

  // Working / tired use the seat with a pose dependent on facing.
  assert.deepEqual(L.isoSpot({ status: "working" }, 0, 0), [s0.x, s0.y, "type"]);
  assert.deepEqual(L.isoSpot({ status: "working" }, 2, 0), [s2.x, s2.y, "typeFront"]);
  assert.equal(L.isoSpot({ status: "tired" }, 0, 0)[2], "slumpBack");
  assert.equal(L.isoSpot({ status: "tired" }, 3, 0)[2], "slumpFront");

  // Blocked/done queue; done steps aside when blocked exists, extra laps shift position.
  assert.deepEqual(L.isoSpot({ status: "blocked" }, 0, 0), L.ISO_QUEUE_SPOTS.blocked[0]);
  assert.deepEqual(L.isoSpot({ status: "done" }, 0, 0, true), L.ISO_QUEUE_SPOTS.done[1]);
  const lap = L.isoSpot({ status: "blocked" }, 0, 3);
  assert.equal(lap[0], L.ISO_QUEUE_SPOTS.blocked[0][0] - 4);
  assert.equal(lap[1], L.ISO_QUEUE_SPOTS.blocked[0][1] + 3);

  // Idle agents fill the lounge and wrap with an offset.
  const n = L.ISO_LOUNGE_SPOTS.length;
  assert.deepEqual(L.isoSpot({ status: "idle" }, null, 0), L.ISO_LOUNGE_SPOTS[0]);
  assert.equal(L.isoSpot({ status: "idle" }, null, n)[0], L.ISO_LOUNGE_SPOTS[0][0] + 5);

  // Errands.
  assert.equal(L.isoErrandSpot("water")[2], "standBack");
  assert.notDeepEqual(L.isoErrandSpot("window", 0), L.isoErrandSpot("window", 1));
  assert.equal(L.isoErrandSpot("unknown"), null);
  assert.equal(L.isoErrandSpot("chat"), null);
  assert.ok(L.isoErrandSpot("chat", 0, [L.ISO_W, 50])[0] <= L.ISO_W - 18);

  // Queue labels only for blocked/done waving or cheering, clamped to the scene.
  assert.equal(L.isoQueueLabel("idle", [0, 0, "wave"], 1, true), null);
  assert.equal(L.isoQueueLabel("blocked", [0, 0, "stand"], 1, true), null);
  const lab = L.isoQueueLabel("blocked", [0, 0, "wave"], 1, false);
  assert.equal(lab.show, false); assert.equal(lab.x, 4);
  assert.equal(L.isoQueueLabel("done", [L.ISO_W, 0, "cheer"], 1, true).x, L.ISO_W - 70 - 4);

  // Interns stand beside the parent, never on the same spot, and indexes wrap.
  assert.notDeepEqual(L.isoInternOffset([0, 0, "type"], 0), L.isoInternOffset([0, 0, "typeFront"], 0));
  assert.deepEqual(L.isoInternOffset([0, 0, "stand"], 4), L.isoInternOffset([0, 0, "stand"], 0));
  assert.equal(L.isIsoStyle("modern"), true); assert.equal(L.isIsoStyle("cozy"), false);
});

test('the 2.5D room follows the same rules as the flat ones, at its own spots', async () => {
  const L = await import("../mods/office/logic.js");
  const mk = (address, status, since) => ({ address, status, since });
  const all = [mk("a", "working"), mk("b", "blocked", 50), mk("c", "done"), mk("d", "idle"), mk("e", "idle")];
  const args = { all, per: 8, cap: 2, seatsMap: { a: 0, b: 1, c: 2, d: 3, e: 4 }, ownerMap: { 0: "s", 1: "s" }, iso: true, stageW: 400, stageH: 300 };
  const place = (over, id) => L.buildSceneFrame({ ...args, ...over }).placed.find((p) => p.a.address === id);
  const out = L.buildSceneFrame(args), by = out.at;
  assert.equal(out.L.iso, true); assert.equal(out.L.w, L.ISO_W); assert.ok(out.L.s >= 0.55);
  assert.equal(L.buildSceneFrame({ ...args, stageW: 10, stageH: 10 }).L.s, 0.55);
  assert.deepEqual(by.a.place, L.isoSpot(by.a.a, 0, 0));
  assert.deepEqual(by.b.place, L.ISO_QUEUE_SPOTS.blocked[0]);
  assert.deepEqual(by.c.place, L.ISO_QUEUE_SPOTS.done[1]); // blocked present → done steps aside
  assert.equal(by.b.isQueueHead, true);
  assert.deepEqual(by.d.place, L.ISO_LOUNGE_SPOTS[0]);
  assert.deepEqual(by.e.place, L.ISO_LOUNGE_SPOTS[1]);

  // Whoever has waited longest is the one at your desk, wherever they are in the list.
  const queue = { all: [mk("late", "blocked", 90), mk("early", "blocked", 10)], seatsMap: { late: 0, early: 1 } };
  assert.equal(place(queue, "early").isQueueHead, true);
  assert.deepEqual(place(queue, "early").place, L.ISO_QUEUE_SPOTS.blocked[0]);
  assert.equal(L.nextInQueue(queue.all).address, "early");

  // A talk, an errand (only when idle, and indoors), the doorway, a trip outside.
  const d = place({ talks: [{ from: "d", to: "a", text: "hi" }] }, "d");
  assert.equal(d.talk.to, "a"); assert.equal(d.place[0], by.a.place[0] + 22);
  const errands = { d: { kind: "water" }, a: { kind: "water" }, e: { kind: "courtyard" } };
  assert.equal(place({ errands }, "d").errand.kind, "water");
  assert.equal(place({ errands }, "a").errand, undefined);
  assert.equal(place({ errands }, "e").errand, undefined);
  assert.deepEqual(place({ entering: { d: 1 } }, "d").place, [...L.ISO_DOOR, "stand"]);
  assert.deepEqual(place({ trips: { e: { place: null } } }, "e").place, [...L.ISO_DOOR, "stand"]);
  assert.ok(!L.buildSceneFrame({ ...args, trips: { e: { place: [1, 1, "stand"] } } }).at.e);

  // Meetings take everyone, whatever their status; an eighth and beyond stand behind the chairs.
  assert.deepEqual(place({ meeting: { participants: ["a", "ghost"] } }, "a").place, L.ISO_MEET_SEATS[0]);
  for (const iso of [true, false]) {
    const many = Array.from({ length: 8 }, (_, i) => mk(`m${i}`, "idle"));
    const frame = L.buildSceneFrame({ ...args, iso, all: many, seatsMap: Object.fromEntries(many.map((a, i) => [a.address, i])), meeting: { participants: many.map((a) => a.address) } });
    assert.equal(new Set(frame.placed.map((p) => p.place.join())).size, 8);
  }
  // The back of a far monitor names whoever is away from it.
  assert.deepEqual(L.buildSceneFrame({ ...args, all: [mk("x", "idle"), mk("y", "working")], seatsMap: { x: 2, y: 3 } }).farPlates.map((p) => p.a.address), ["x"]);
});

test('time-in-status tracking and waiting / overtime / nap flags', async () => {
  const L = await import("../mods/office/logic.js");
  const m = 60e3;
  const t0 = 1_000_000;
  const look = (prev, now, ...agents) => L.settleStatuses(prev, agents.map(([address, status, since]) => ({ address, status, since })), now);
  const first = look(undefined, t0, ["a", "blocked"], ["b", "working"], ["c", "idle", t0 - 9 * m]);
  assert.deepEqual(first.agents.map((a) => a.since), [t0, t0, t0 - 9 * m], "the host's own time wins over first sight");
  // The same status keeps its clock; a change restarts it; vanished agents are forgotten.
  const later = look(first.tracks, t0 + 10 * m, ["a", "blocked"], ["b", "idle"]);
  assert.deepEqual(later.agents.map((a) => [a.status, a.since]), [["blocked", t0], ["idle", t0 + 10 * m]]);
  assert.equal(later.tracks.c, undefined);
  assert.equal(look(first.tracks, t0 + m, ["a", "blocked", t0 + m]).agents[0].since, t0, "a repeated report is not a new wait");
  assert.equal(look(undefined, t0, ["a", "idle", t0 + m]).agents[0].since, t0, "a clock ahead of ours is not believed");

  assert.equal(L.timeFlags("blocked", 0, 5 * m - 1).alarm, false);
  assert.equal(L.timeFlags("blocked", 0, 5 * m).alarm, true);
  assert.equal(L.timeFlags("done", 0, 99 * m).alarm, false);
  assert.equal(L.timeFlags("working", 0, 29 * m).overtime, 0);
  assert.equal(L.timeFlags("working", 0, 30 * m).overtime, 1);
  assert.equal(L.timeFlags("working", 0, 60 * m).overtime, 2);
  assert.equal(L.timeFlags("idle", 0, 10 * m).nap, true);
  assert.equal(L.timeFlags("idle", 0, 9 * m).nap, false);
  assert.equal(L.timeFlags("working", 0, 60 * m).nap, false);
  assert.deepEqual(L.timeFlags("blocked", undefined, 100), { age: 0, alarm: false, overtime: 0, nap: false });
  assert.equal(L.timeFlags("blocked", 100, 50).age, 0); // clock skew never goes negative

  assert.equal(L.waitText(30e3), "");
  assert.equal(L.waitText(7 * m), "7 分鐘");
  assert.equal(L.waitText(65 * m), "1 小時 5 分");
  assert.equal(L.waitText(NaN), "");
  // The roster's mark is short enough to sit beside a name; its tip says it in full.
  const mark = (status, minutes) => L.timeBadge({ status, since: 0 }, minutes * m);
  assert.deepEqual(mark("blocked", 12), { kind: "alarm", text: "12 分", tip: "已等待 12 分鐘" });
  assert.deepEqual(mark("working", 75), { kind: "overtime", text: "75 分", tip: "加班中，已連續工作 1 小時 15 分" });
  assert.equal(mark("working", 130).text, "2 小時");
  assert.deepEqual(mark("idle", 130), { kind: "nap", text: "zZz", tip: "打盹中，已閒置 2 小時 10 分" });
  assert.equal(mark("working", 5), null);
  assert.equal(mark("done", 500), null);
});

test("a shown status lasts long enough to read, except around a waiting agent", async () => {
  const { settleStatuses, STATUS_DWELL } = await import("../mods/office/logic.js");
  const t0 = 1_000_000;
  let tracks;
  const see = (status, at, since) => { const r = settleStatuses(tracks, [{ address: "a", status, since }], t0 + at); tracks = r.tracks; return [r.agents[0].status, r.agents[0].since - t0, r.nextAt - t0]; };
  assert.deepEqual(see("idle", 0), ["idle", 0, Infinity]);
  assert.deepEqual(see("working", 100), ["working", 100, Infinity], "how someone was found holds nothing back");
  // A blip: held back, then forgotten when the old status returns.
  assert.deepEqual(see("idle", 1000), ["working", 100, 100 + STATUS_DWELL]);
  assert.deepEqual(see("working", 2000), ["working", 100, Infinity]);
  // A real change shows once the time is up, with the time it really began.
  assert.deepEqual(see("done", 3000, t0 + 3000), ["working", 100, 100 + STATUS_DWELL]);
  assert.deepEqual(see("done", 100 + STATUS_DWELL, t0 + 3000), ["done", 3000, Infinity]);
  // Waiting for the person, and no longer waiting, both show at once.
  assert.deepEqual(see("blocked", 4200).slice(0, 2), ["blocked", 4200]);
  assert.deepEqual(see("working", 4300).slice(0, 2), ["working", 4300]);
});

test("people walk along the aisles, not through desks, at an even pace", async () => {
  const L = await import("../mods/office/logic.js");
  // Furniture nobody may cross, in the places feet go. The desks of a row, sofas, tables, your desk.
  const flat = (F) => {
    const boxes = [];
    for (let pod = 0; pod < F.rows * 2; pod++) { const r = L.podRect(pod); boxes.push([r.x + 6, r.y + 20, r.x + 90, r.y + 48]); }
    const { x, y } = F.L.lo;
    boxes.push([x + 44, y + 63, x + 93, y + 77], [x + 30, y + 27, x + 110, y + 38], [x + 30, y + 103, x + 110, y + 114], [x + 150, y + 15, x + 194, y + 30]);
    return boxes;
  };
  const crosses = (path, boxes) => boxes.find(([l, t, r, b]) => path.slice(1).some((p, i) => Array.from({ length: 41 }, (_, k) => k / 40)
    .some((k) => { const x = path[i][0] + (p[0] - path[i][0]) * k, y = path[i][1] + (p[1] - path[i][1]) * k; return x > l && x < r && y > t && y < b; })));
  const feet = ([x, y, pose]) => [x, y + L.POSE_H[pose]];
  const statuses = ["working", "blocked", "done", "idle", "tired"];
  for (const pref of ["tall", "wide"]) for (const n of [4, 16]) for (const meeting of [null, { participants: ["p0", "p1", "p2", "p3"] }]) {
    const all = Array.from({ length: n }, (_, i) => ({ address: `p${i}`, status: statuses[i % 5], space: "s", seq: i }));
    const F = L.buildSceneFrame({ all, per: 16, cap: 4, seatsMap: Object.fromEntries(all.map((a, i) => [a.address, i])), ownerMap: { 0: "s", ...(n > 4 ? { 1: "s", 2: "s", 3: "s" } : {}) }, meeting, stageW: 800, stageH: 800, pref });
    assert.equal(F.L.wide, pref === "wide");
    const boxes = flat(F), places = [...F.placed.map((p) => p.place), [...L.DOOR, "stand"], ...["water", "cat"].map((kind) => L.errandSpot(kind, F.L.lo))];
    for (const from of places) for (const to of places) {
      const path = L.walkPath(F.net, feet(from), feet(to));
      assert.deepEqual([path[0], path.at(-1)], [feet(from), feet(to)]);
      const box = crosses(path, boxes);
      assert.equal(box, undefined, `${pref} ${n} ${!!meeting}: ${from} -> ${to} by ${JSON.stringify(path)} crosses ${box}`);
    }
  }
  // The 2.5D islands' table tops, as polygons.
  const inside = ([x, y], poly) => { let hit = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit; } return hit; };
  const tables = [0, 1].map((pod) => { const r = L.isoPodRect(pod); return [[22, 54], [94, 18], [128, 35], [56, 69]].map(([x, y]) => [r.x + x, r.y + y]); });
  const isoFeet = ([x, y, pose]) => [x, y + L.POSE_H[pose] * L.ISO_CHAR_SCALE];
  const spots = [...Array.from({ length: 8 }, (_, seat) => L.isoSpot({ status: "working" }, seat, 0)), ...L.ISO_LOUNGE_SPOTS, L.ISO_QUEUE_SPOTS.blocked[0], [...L.ISO_DOOR, "stand"], L.isoErrandSpot("water"), L.isoErrandSpot("window"), L.isoErrandSpot("cat")];
  for (const from of spots) for (const to of spots) {
    const path = L.walkPath(L.ISO_NET, isoFeet(from), isoFeet(to));
    for (let i = 1; i < path.length; i++) for (let k = 0; k <= 40; k++) {
      const at = [0, 1].map((d) => path[i - 1][d] + (path[i][d] - path[i - 1][d]) * k / 40);
      assert.ok(!tables.some((t) => inside(at, t)), `${from} -> ${to} steps on a desk at ${at}`);
    }
  }
});

test("a walk turns at each waypoint, faces where it goes, and can be called back halfway", async () => {
  const L = await import("../mods/office/logic.js");
  const F = L.buildSceneFrame({ all: [{ address: "a", status: "idle", space: "s" }], per: 8, cap: 2, seatsMap: { a: 0 }, ownerMap: { 0: "s" }, stageW: 400, stageH: 700, pref: "tall" });
  const who = (place) => [{ a: { address: "a" }, place }], opts = { view: "1F", net: F.net };
  const sofa = F.at.a.place, desk = L.seatPlace(0);
  let tracks = L.trackWalks({}, who(sofa), { ...opts, now: 0 });
  assert.equal(L.walkStep(tracks.a, 0), null, "whoever is there at the first look just is");
  assert.equal(L.walkDue(tracks, 0), Infinity);

  tracks = L.trackWalks(tracks, who(desk), { ...opts, now: 1000 });
  const steps = [];
  for (let now = 1000; ; now = L.walkDue(tracks, now)) {
    const step = L.walkStep(tracks.a, now);
    if (!step) { assert.ok(now <= 1000 + L.WALK.longest + 1); break; }
    steps.push(step);
    // Rendering again on the way changes nothing.
    assert.equal(L.trackWalks(tracks, who(desk), { ...opts, now }).a.walk, tracks.a.walk);
  }
  assert.ok(steps.length >= 4, "round the furniture");
  assert.deepEqual(new Set(steps.map((s) => s.place[2])), new Set(["walk", "walkLeft", "walkRight", "walkUp"]));
  assert.ok(steps.every((s) => `${s.place[2]}A` in L.POSE_H));
  const [x, y] = steps.at(-1).place;
  assert.deepEqual([x, y + 21], [desk[0], desk[1] + 16], "the last step ends with the feet under the chair");

  // Even pace: a short way takes less time than a long one, unless it has to be hurried.
  const time = (from, to) => { const t = L.trackWalks(L.trackWalks({}, who(from), { ...opts, now: 0 }), who(to), { ...opts, now: 0 }); return t.a.walk?.until ?? 0; };
  assert.ok(Math.abs(time([42, 200, "stand"], [52, 200, "stand"]) - 10 / L.WALK.speed * 1000) < 1);
  assert.ok(time(sofa, L.LOUNGE_SPOTS[1].map((v, i) => i === 1 ? v + F.L.lo.y : v)) < time(sofa, desk));

  // Called back: from where they are, not from where they set out.
  const halfway = L.walkDue(tracks, 1000) / 2 + 500;
  const back = L.trackWalks(tracks, who(sofa), { ...opts, now: halfway }).a.walk;
  assert.ok(back.until - halfway < tracks.a.walk.until - 1000);
  // Another floor or size: simply there. So are people who asked for less motion.
  assert.equal(L.trackWalks(tracks, who(sofa), { ...opts, view: "2F", now: 5000 }).a.walk, null);
  assert.equal(L.trackWalks(tracks, who(sofa), { ...opts, now: 9000, still: true }).a.walk, null);
});

test("a stroll in the courtyard keeps to the path and arrives when the trip moves on", async () => {
  const L = await import("../mods/office/logic.js");
  const route = L.courtyardRoute("walk", 0);
  let tracks = {}, at = 0;
  for (const step of route) {
    if (step.place) {
      tracks = L.trackWalks(tracks, [{ a: { address: "a" }, place: step.place }], { view: "c", net: L.COURT_NET, pace: L.STROLL, now: at });
      const until = tracks.a.walk?.until ?? at;
      assert.ok(until - at <= step.duration + 1, `${step.place}: ${until - at} of ${step.duration} ms`);
    }
    at += step.duration;
  }
});

test("walk directions: flat rooms have four, the 2.5D room is seen at an angle", async () => {
  const { walkFace, WALK_FACES, ISO_WALK_FACES } = await import("../mods/office/logic.js");
  assert.deepEqual([[9, 1], [-9, 1], [1, 9], [1, -9]].map(([x, y]) => walkFace(x, y)), ["Right", "Left", "", "Up"]);
  assert.deepEqual([[20, 10], [-20, 10], [20, -10], [-20, -10], [1, 9], [9, 0], [-4, 16]].map(([x, y]) => walkFace(x, y, true)), ["Right", "Left", "UpRight", "UpLeft", "", "Right", "Left"]);
  for (let deg = 0; deg < 360; deg += 5) {
    const x = Math.cos(deg * Math.PI / 180), y = Math.sin(deg * Math.PI / 180);
    assert.ok(WALK_FACES.includes(walkFace(x, y)) && ISO_WALK_FACES.includes(walkFace(x, y, true)));
  }
});
