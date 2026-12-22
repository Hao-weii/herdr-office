// Draws the office in a browser window, the way main.js draws it in Herdr: the open-plan floor of
// four-seat islands, one office per screenful (tabs when there are more), newcomers walking in at
// the door, idle errands, the clock and the sky. Geometry and seating come from logic.js; the
// seat map is the panel's own (shared.json), read but never written, so both show the same seats.
// Desktop actions share the panel menu model. Meeting setup stays in the Herdr panel.

import { ARCHETYPES, assignDefaultNames, sceneFootLabels, footLabelBox, assignPalettes, projectGroupOf, groupRoster, footText, offDesk, inferActivity, rackStatus, RACK, queueLabel, skySuffix, worldArt, seasonalWorld, recoveryText, quotaPacing, menuItems, DISPATCH_TITLE, agoText, SCENE_W, WALL_H, LOUNGE_H, FILL_H, MEET_H, POSE_H, STATUS, ORDER, STROLL, WALK_FACES, ISO_WALK_FACES, ERRANDS, POD_W, POD_H, PODS_PER_ROW, SEATS_PER_POD, DESK_PAD, STYLES, RUGS, FRUIT_NAMES, stepErrands, buildSceneFrame, COURT_W, COURT_H, ORCHARD, COURT_NET, courtyardStep, toolOf, meetingOn, paletteOf, task, spot, windowName, tokens, resetsIn, seatAt, podRect, assignSeats, podsPerOffice, tagWidth, packTags, phaseAt, clockText, nextInQueue, parsePeekItems, ISO_W, ISO_H, ISO_POD_W, ISO_POD_H, ISO_CHAR_SCALE, ISO_RACK, ISO_DESK_CARD, isIsoStyle, isoPodRect, isoSeatAt, isoInternOffset, isoQueueLabel, isoSceneFootLabels, isoBehindPods, trackWalks, walkStep, walkDue, timeBadge, badgeSignature } from "/logic.js";

// ---------- what main.js keeps to itself (copied as is; keep them in step) ----------

// The roster at its tallest (five rows, then it scrolls), and the office tabs row.
const ROSTER_MAX = 5 * 30 + 12;
// The night style is always night; the others follow the clock unless the person turned it off.
const phaseNow = (style, daynight, hour) => style === "night" ? "night"
  : (daynight ?? "auto") !== "auto" ? "day"
  : phaseAt(hour == null ? new Date() : new Date(2000, 0, 1, hour));

// ---------- state ----------

const $ = (id) => document.getElementById(id);
const R = Math.round;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Only touch the DOM when something changed, so running animations aren't restarted.
const setHtml = (el, html) => { if (el._html !== html) { el._html = html; el.innerHTML = html; } };

let data = null;
let stageW = 380, stageH = 640;
let floor = 0, demoFloor = null, showCourtyard = false, showUsage = false, lastFocus;
let trips = {}, courtyardNext = Infinity, watering = null;
let clock = clockText();
// Who is on their way (trackWalks), and where this render draws them (address -> walkStep).
let tracks = {}, walking = {}, wakeTimer = null;
const calmMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
// Idle agents' errands (address -> { kind, with, until }), since when each has rested, and who is
// in which office (for errands, tabs and the roster).
let errands = {}, rested = {};
let officeOf = {};
// Newcomers standing in the doorway (address -> since); everyone in at the first look just is.
const entering = {};
let seen = null;
// Seats for an office size the panel hasn't saved: kept here while the window is open.
const ownSeats = {};
const sessionToken = document.querySelector('meta[name="office-token"]')?.content ?? "";
const seatLocations = new Map();
let currentMenu = null, actionDialog = null, knownPrograms = null, returnFocus = null;
let stylePending = false, linkedAddress = null;
let rosterMode = null, rosterPending = false;
let worldMenuOpen = false, rosterToolsOpen = false;
let rosterQuery = '', rosterFilter = 'all';
const collapsedGroups = new Set();

// Subtle Web Audio chime when an agent newly needs attention (blocked) or finishes (done).
const SOUND_STORAGE = 'office.sound.v1';
let soundEnabled = true;
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(SOUND_STORAGE) === '0') soundEnabled = false;
} catch { /* storage unavailable */ }
const prevStatuses = new Map();
let audioCtx = null;

function playChime(kind) {
  if (!soundEnabled || typeof window === 'undefined') return;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return;
  try {
    audioCtx ??= new Ctor();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const now = audioCtx.currentTime;
    const notes = kind === 'blocked' ? [660, 880] : [523.25, 659.25];
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.06, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.22);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now + i * 0.11); osc.stop(now + i * 0.11 + 0.24);
    });
  } catch { /* audio blocked or unsupported */ }
}

function checkStatusChimes(agents) {
  if (!agents || data?.demo) return;
  if (!prevStatuses.size) { for (const a of agents) prevStatuses.set(a.address, a.status); return; }
  let chime = null;
  const live = new Set();
  for (const a of agents) {
    live.add(a.address);
    const old = prevStatuses.get(a.address);
    if (old && old !== a.status) {
      if (a.status === 'blocked') chime = 'blocked';
      else if (a.status === 'done' && chime !== 'blocked') chime = 'done';
    }
    prevStatuses.set(a.address, a.status);
  }
  for (const k of prevStatuses.keys()) if (!live.has(k)) prevStatuses.delete(k);
  if (chime) playChime(chime);
}

function updateSoundButton() {
  const btn = $('sound-toggle');
  if (!btn) return;
  btn.textContent = soundEnabled ? '🔔' : '🔇';
  btn.classList.toggle('muted', !soundEnabled);
  btn.setAttribute('aria-pressed', String(soundEnabled));
}
updateSoundButton();

const isStandalone = (a) => a?.source === 'standalone';
const canDo = (a, cap) => {
  if (!a) return false;
  if (a.capabilities && cap in a.capabilities) return !!a.capabilities[cap];
  return !isStandalone(a) || ['peek', 'rename', 'openFolder'].includes(cap);
};
const activeLabelOf = (a) => {
  if (!a) return '';
  if (a.activeTool) {
    const t = String(a.activeTool);
    if (/^(Edit|Write|NotebookEdit|MultiEdit)/i.test(t)) return `寫程式 · ${t}`;
    if (/^(Read|Grep|Glob|LS|WebFetch|WebSearch)/i.test(t)) return `檢索 · ${t}`;
    if (/^(Bash|Shell|Exec)/i.test(t)) return `執行 · ${t}`;
    if (/^(Task|Agent|invoke_subagent)/i.test(t)) return '派子代理';
    if (/Permission/i.test(t)) return '等待核准';
    return t;
  }
  return inferActivity(a).label;
};
const sourceBadgeText = (a) => isStandalone(a) ? (a.origin || '獨立') : '';
const hoverHintText = (a) => isStandalone(a) ? '點一下檢視紀錄 · 右鍵開啟資料夾' : '點一下在 Herdr 裡前往';
const agentMenuItems = (target) => {
  if (!isStandalone(target)) return menuItems(target);
  return [
    { id: 'peek', label: '查看即時紀錄' },
    ...(target.cwd ? [{ id: 'open-folder', label: '開啟專案資料夾' }] : []),
    { id: 'rename', label: '取名…' },
  ];
};
async function setRosterMode(mode) {
  if (!['project', 'flat'].includes(mode) || rosterPending || !data) return;
  if (data.demo) { rosterMode = mode; render(); return; }
  rosterPending = true;
  try {
    const result = await post('set-roster-group', { mode });
    data.rosterGroup = result.mode; rosterMode = null; showError(null);
  } catch (e) { showError(e.message); }
  finally { rosterPending = false; render(); }
}


const PEEK_MODE_STORAGE = 'office.peek.mode.v1';
let dualScene = false, inspectorTab = 'live', inspectorAddress = null;
let peekMode = 'summary', lastPeekLines = [];
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(PEEK_MODE_STORAGE) === 'raw') peekMode = 'raw';
} catch { /* storage unavailable */ }
let peekVersion = 0, peekBusy = false, peekFor = '', peekAt = 0, inlineBusy = false;
const isWide = () => window.innerWidth >= 960;
const dualOn = () => isWide() && dualScene;
const sceneWidth = () => dualOn() ? Math.max(0, (stageW - 12) / 2) : (isWide() ? stageW : Math.min(stageW, window.innerWidth || stageW));
const sceneLayout = () => dualOn() ? 'tall' : data?.layout ?? 'auto';

const CARD_STORAGE = 'office.stage.cards.v1';
let stagePan = { x: 0, y: 0 }, stageZoom = 1;
let cardOffsets = { scene: { x: 0, y: 0 }, courtyard: { x: 0, y: 0 } };
let stageDrag = null, frontCard = 'scene', suppressedClickAt = null;
try {
  if (typeof localStorage !== 'undefined') {
    const saved = JSON.parse(localStorage.getItem(CARD_STORAGE));
    for (const key of ['scene', 'courtyard']) if (Number.isFinite(saved?.[key]?.x) && Number.isFinite(saved?.[key]?.y)) {
      cardOffsets[key] = { x: saved[key].x, y: saved[key].y };
    }
  }
} catch { /* private browsing, malformed data or storage unavailable */ }

function saveCardOffsets() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(CARD_STORAGE, JSON.stringify(cardOffsets)); } catch { /* storage is optional */ }
}

function applyStageView() {
  $('stage-canvas').style.transform = `translate(${stagePan.x}px, ${stagePan.y}px) scale(${stageZoom})`;
  for (const [key, id] of [['scene', 'scene'], ['courtyard', 'courtyard-scene']]) {
    $(id).style.transform = `translate(${cardOffsets[key].x}px, ${cardOffsets[key].y}px)`;
    $(id).style.zIndex = frontCard === key ? '2' : '1';
  }
  $('stage-zoom').textContent = `${Math.round(stageZoom * 100)}%`;
  $('stage-reset').hidden = stageZoom === 1 && stagePan.x === 0 && stagePan.y === 0
    && Object.values(cardOffsets).every((point) => point.x === 0 && point.y === 0);
}

function zoomStage(value) {
  if (!Number.isFinite(value)) return;
  stageZoom = Math.round(Math.max(0.55, Math.min(2.2, value)) * 1000) / 1000;
  applyStageView();
}

function resetStage() {
  stagePan = { x: 0, y: 0 }; stageZoom = 1;
  cardOffsets = { scene: { x: 0, y: 0 }, courtyard: { x: 0, y: 0 } };
  frontCard = 'scene'; saveCardOffsets(); applyStageView();
}

const STAGE_INTERACTIVE = '.char, .intern, .plate[data-addr], .seat-spot, .orchard, #your-desk, .zone.link, .tag[data-space], #stage-tools, button';
const isStageInteractive = (target) => !!target.closest?.(STAGE_INTERACTIVE);

function finishStageDrag(event, suppress = false) {
  if (!stageDrag || event.pointerId !== stageDrag.pointerId) return;
  const drag = stageDrag; stageDrag = null;
  $('stage').classList.toggle('dragging', false);
  if (drag.active) {
    if (suppress && drag.button === 0) suppressedClickAt = Date.now();
    try { $('stage').releasePointerCapture?.(event.pointerId); } catch { /* already released */ }
    saveCardOffsets();
  }
}

$('stage').addEventListener('dragstart', (event) => event.preventDefault());
$('stage').addEventListener('pointerdown', (event) => {
  if (showUsage || event.target?.closest?.('#usage-board')) return;
  if (stageDrag || ![0, 1].includes(event.button) || event.button === 0 && isStageInteractive(event.target)) return;
  const card = event.button === 0 ? event.target.closest?.('#scene, #courtyard-scene') : null;
  const key = card ? card.id === 'courtyard-scene' ? 'courtyard' : 'scene' : null;
  const point = key ? cardOffsets[key] : stagePan;
  stageDrag = { pointerId: event.pointerId, button: event.button, key, active: false, startX: event.clientX, startY: event.clientY, x: point.x, y: point.y };
  if (event.button === 1) event.preventDefault(); // prevent native middle-button autoscroll
});
$('stage').addEventListener('pointermove', (event) => {
  if (!stageDrag || stageDrag.pointerId !== event.pointerId) return;
  const drag = stageDrag, dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
  if (!drag.active) {
    if (Math.hypot(dx, dy) <= 5) return;
    drag.active = true;
    if (drag.key) frontCard = drag.key;
    $('stage').classList.toggle('dragging', true);
    try { $('stage').setPointerCapture?.(event.pointerId); } catch { /* unsupported host */ }
  }
  event.preventDefault();
  const divisor = drag.key ? stageZoom : 1;
  const point = { x: drag.x + dx / divisor, y: drag.y + dy / divisor };
  if (drag.key) cardOffsets[drag.key] = point; else stagePan = point;
  applyStageView();
});
$('stage').addEventListener('pointerup', (event) => finishStageDrag(event, true));
$('stage').addEventListener('pointercancel', (event) => finishStageDrag(event));
$('stage').addEventListener('lostpointercapture', (event) => finishStageDrag(event));
window.addEventListener('pointerup', (event) => finishStageDrag(event, true));
$('stage').addEventListener('click', (event) => {
  const pending = suppressedClickAt; suppressedClickAt = null;
  if (pending !== null && Date.now() - pending < 500 && event.detail !== 0 && !event.target.closest?.('#stage-tools')) {
    event.preventDefault(); event.stopImmediatePropagation();
  }
}, { capture: true });
$('stage').addEventListener('auxclick', (event) => { if (event.button === 1) event.preventDefault(); });
$('stage').addEventListener('wheel', (event) => {
  if (showUsage || event.target?.closest?.('#usage-board')) return;
  event.preventDefault();
  if (stageDrag?.active) return;
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stageH : 1);
  zoomStage(stageZoom * Math.exp(-delta * 0.0015));
}, { passive: false });
$('stage').addEventListener('dblclick', (event) => {
  if (showUsage || event.target?.closest?.('#usage-board')) return;
  if (!isStageInteractive(event.target) && !event.target.closest?.('#scene, #courtyard-scene')) { event.preventDefault(); resetStage(); }
});
$('stage-tools').addEventListener('click', (event) => {
  const op = event.target.closest?.('[data-stage-op]')?.dataset.stageOp;
  if (op === 'reset') resetStage();
  else if (op === 'one') zoomStage(1);
  else if (op === 'in') zoomStage(stageZoom * 1.15);
  else if (op === 'out') zoomStage(stageZoom / 1.15);
});
applyStageView();

async function setStyle(style) {
  if (stylePending || !data || !STYLES.some((s) => s.id === style)) return;
  stylePending = true; render();
  try {
    const result = await post('set-style', { style });
    data.style = result.style;
    showError(null);
  } catch (e) { showError(e.message); }
  finally { stylePending = false; render(); }
}

function highlightAgent(address) {
  linkedAddress = address;
  for (const el of document.querySelectorAll('.foot-tag[data-addr]')) el.hidden = el.dataset.addr === address;
  for (const el of document.querySelectorAll('.hover-card[data-addr]')) el.hidden = el.dataset.addr !== address;
  for (const el of document.querySelectorAll('#scene .char[data-addr], #courtyard-scene .char[data-addr], #roster .agent[data-addr]')) {
    el.classList.toggle('linked', !!address && el.dataset.addr === address);
  }
}

async function post(action, body) {
  const response = await fetch(`/api/${action}`, { method: "POST", headers: { "content-type": "application/json", "x-office-token": sessionToken }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error((await response.text()).slice(0, 200) || `操作失敗（${response.status}）`);
  return response.json();
}

async function perform(action, body) {
  if (action === 'peek' && isWide()) { selectInspector(body.terminal); return; }
  try { await post(action, body); showError(null); }
  catch (e) { showError(e.message); }
}

const resolvedNames = (d = data) => assignDefaultNames(d?.agents ?? [], d?.names ?? {});

function targetAgent(address, intern = false) {
  if (intern) {
    const sub = Object.values(data?.interns ?? {}).flat().find((x) => x.id === address && x.kind === "hc");
    return sub ? { address, status: sub.status, intern: true, name: sub.text || address } : null;
  }
  const a = data?.agents.find((a) => a.address === address);
  return a ? { ...a, name: resolvedNames(data)[address] ?? "", customName: data.names?.[address] ?? "" } : null;
}

async function getPrograms() {
  if (!knownPrograms) {
    const response = await fetch("/api/known-agents");
    if (!response.ok) throw new Error("讀不到可用的 Agent");
    knownPrograms = await response.json();
  }
  return knownPrograms;
}

function seatSpots(d, P, owner, spaceNames, npods, s, iso = false) {
  seatLocations.clear();
  const taken = new Set(d.agents.map((a) => P.A.seats[a.address]));
  for (const r of d.reserved ?? []) if (r.cap === P.cap && r.until > Date.now()) taken.add(r.seat);
  const active = d.spaces?.find((space) => space.active), base = P.floor * P.per;
  const maxPods = iso ? Math.min(npods, 2) : npods;
  let html = "";
  for (let seat = 0; seat < maxPods * SEATS_PER_POD; seat++) {
    if (taken.has(base + seat)) continue;
    const space = owner[Math.floor(seat / SEATS_PER_POD)] ?? active?.id;
    if (!space) continue;
    const id = `${P.floor}:${seat}`, name = spaceNames[space] ?? d.spaces?.find((s) => s.id === space)?.name ?? space;
    seatLocations.set(id, { space, seat: base + seat, cap: P.cap, name });
    if (iso) {
      const q = isoSeatAt(seat);
      html += `<button class="seat-spot" data-seat="${id}" title="在 ${esc(name)} 開新的 Agent（右鍵：選擇要開哪個）" aria-label="在 ${esc(name)} 開新的 Agent" style="left:${R((q.x - 14) * s)}px;top:${R((q.y + 4) * s)}px;width:${R(28 * s)}px;height:${R(22 * s)}px"></button>`;
    } else {
      const q = seatAt(seat);
      html += `<button class="seat-spot" data-seat="${id}" title="在 ${esc(name)} 開新的 Agent（右鍵：選擇要開哪個）" aria-label="在 ${esc(name)} 開新的 Agent" style="left:${R((q.x - 12) * s)}px;top:${R((q.north ? q.top + 2 : q.top + 56) * s)}px;width:${R(24 * s)}px;height:${R((q.north ? 12 : 16) * s)}px"></button>`;
    }
  }
  return html;
}

async function startAt(seat, key, task) {
  if (!seat) return;
  if (data?.demo) return showError("預覽模式不會操作真的 Agent");
  try {
    const programs = await getPrograms();
    if (!programs.length) throw new Error("沒有偵測到可用的 Agent");
    await post("start-agent", { space: seat.space, seat: seat.seat, cap: seat.cap, key: key ?? programs[0].key, ...(task ? { task } : {}) });
    showError(null);
  } catch (e) { showError(e.message); }
}

function closeMenu() {
  currentMenu = null;
  $("context-menu").hidden = true;
}

function renderMenu() {
  const menu = $("context-menu"), state = currentMenu;
  if (!state) return;
  setHtml(menu, state.items.map((item, i) => `<button role="menuitem" data-choice="${i}" class="menu-item${i === state.index ? " selected" : ""}${item.danger ? " danger" : ""}">${esc(item.label)}</button>`).join(""));
}

async function openMenu(event, target, seat = null) {
  event.preventDefault();
  closeMenu();
  const state = currentMenu = { target, seat, index: 0, items: seat ? [] : agentMenuItems(target) };
  const menu = $("context-menu");
  menu.hidden = false;
  menu.style.left = `${Math.max(0, Math.min(event.clientX ?? 10, window.innerWidth - 225))}px`;
  menu.style.top = `${Math.max(0, Math.min(event.clientY ?? 10, window.innerHeight - 290))}px`;
  if (seat) {
    setHtml(menu, '<div class="menu-note">找可以開的 Agent…</div>');
    try {
      const programs = await getPrograms();
      if (currentMenu !== state) return;
      state.items = [...programs.map((p) => ({ id: "start", label: `開 ${p.name}`, key: p.key })), { id: "startTask", label: "帶著任務開…" }];
    } catch (e) { closeMenu(); return showError(e.message); }
  }
  if (currentMenu !== state) return;
  renderMenu();
  menu.focus();
}

function chooseMenu(index) {
  const state = currentMenu, item = state?.items[index];
  if (!item) return;
  closeMenu();
  if (item.id === "start") return startAt(state.seat, item.key);
  if (item.id === "startTask") return openActionDialog("startTask", state.seat);
  const target = state.target, terminal = target.address;
  if (item.id === "focus") { goTo(terminal); return focusAgent(terminal); }
  if (item.id === "open-folder") return perform("open-folder", { terminal });
  if (["rename", "dispatch", "interrupt", "kill"].includes(item.id)) return openActionDialog(item.id, target);
  return perform(item.id, { terminal, ...(item.id === "pin" ? { pinned: !target.pinned } : {}) });
}

function openActionDialog(kind, target) {
  if (!target) return;
  closeMenu();
  returnFocus = document.activeElement;
  actionDialog = { kind, target };
  const title = kind === "rename" ? "幫 Agent 取名" : kind === "startTask" ? `在 ${target.name} 開新的 Agent`
    : kind === "dispatch" ? `${DISPATCH_TITLE[target.status] ?? "派工"}給「${target.name || task(target) || target.address}」`
    : `${kind === "kill" ? "讓" : "叫"}「${target.name || task(target) || target.address}」${kind === "kill" ? "收工" : "停下來"}？`;
  $("action-title").textContent = title;
  const input = ["rename", "dispatch", "startTask"].includes(kind);
  $("action-label").textContent = kind === "rename" ? "名稱（留空恢復自動小名）" : "要交代的事";
  $("action-input").hidden = !input;
  $("action-label").hidden = !input;
  $("action-input").value = kind === "rename" ? (target.customName ?? "") : "";
  $("action-input").placeholder = kind === "rename" && target.name ? `目前：${target.name}` : "";
  $("action-input").maxLength = kind === "rename" ? 20 : 3000;
  $("action-input").rows = kind === "rename" ? 1 : 4;
  $("action-hint").textContent = kind === "kill" ? "會結束終端機和它的子代理，進行中的工作會中斷。"
    : kind === "interrupt" ? "會送出停止鍵；之後可以再派工。" : kind === "dispatch" && target.status === "working" ? "它正在工作，這句話會排進它的輸入框。" : "";
  $("action-error").textContent = "";
  $("action-submit").disabled = false;
  $("action-submit").className = kind === "kill" || kind === "interrupt" ? "danger-btn" : "";
  $("action-submit").textContent = kind === "rename" ? "儲存" : kind === "startTask" ? "開始" : kind === "dispatch" ? "送出" : kind === "kill" ? "收工" : "喊停";
  $("action-dialog").showModal();
  (input ? $("action-input") : $("action-cancel")).focus();
}

async function submitAction(event) {
  event.preventDefault();
  if (!actionDialog || $("action-submit").disabled) return;
  const state = actionDialog, { kind, target } = state, value = $("action-input").value.trim();
  if (["dispatch", "startTask"].includes(kind) && !value) { $("action-error").textContent = "先寫下要交代的事"; return; }
  $("action-submit").disabled = true;
  try {
    if (kind === "startTask") {
      const programs = await getPrograms();
      if (!programs.length) throw new Error("沒有可用的 Agent");
      await post("start-agent", { space: target.space, seat: target.seat, cap: target.cap, key: programs[0].key, task: value });
    } else await post(kind, { terminal: target.address, ...(kind === "rename" ? { name: value } : kind === "dispatch" ? { text: value } : {}) });
    if (actionDialog === state) $("action-dialog").close();
    showError(null);
  } catch (e) { if (actionDialog === state) $("action-error").textContent = e.message; }
  finally { if (actionDialog === state) $("action-submit").disabled = false; }
}

function renderHistory() {
  const names = resolvedNames(data);
  const label = (address) => address === "you" ? "你" : names[address] || address || "未知";
  const history = (data?.talkHistory ?? []).slice(0, 30);
  setHtml($("history-list"), history.length ? history.map((entry, i) => `<button class="history-entry" data-history="${i}"><b>${esc(label(entry.from))} → ${esc(label(entry.to))} · ${esc(agoText(entry.at, Date.now()))}</b><span>${esc(entry.text)}</span></button>`).join("") : '<div class="empty">還沒有對話紀錄</div>');
}

// ---------- usage ----------

const mask = (url, color, cls = "") => `<i class="mask${cls ? ` ${cls}` : ""}" style="--m:url('${url}');background:${color}"></i>`;

const displayWindowLabel = (label) => String(label ?? "").replace(/^Gem\b/, "Gemini").replace(/^3P\b/, "外模");

function gauge(label, used, resetsAt, minutes) {
  const u = resetsAt && resetsAt * 1000 <= Date.now() ? 0 : used;
  const rest = Math.max(0, Math.min(100, 100 - R(u)));
  const color = rest <= 15 ? "var(--blocked)" : rest <= 40 ? "var(--working)" : rest < 70 ? "var(--mid)" : "var(--ok)";
  const txtColor = rest <= 15 ? "var(--blocked)" : rest <= 40 ? "var(--working-txt)" : "var(--foreground)";
  const ringCls = rest <= 15 ? " is-danger" : rest <= 40 ? " is-warn" : "";
  const warning = quotaPacing({ used: u, minutes, resetsAt });
  const fullName = /^3P\b/.test(label) ? label.replace(/^3P/, "Claude / GPT") : /^Gem\b/.test(label) ? label.replace(/^Gem/, "Gemini") : label;
  const tip = `${fullName}：剩餘 ${rest}%（已用 ${R(u)}%）${warning ? ` · ⚡ ${warning}` : ""}${resetsAt ? ` · ${resetsIn(resetsAt)}` : ""}`;
  return `<div class="gauge" title="${esc(tip)}"><div class="ring${ringCls}" style="--ring-c:${color};--ring-txt:${txtColor}">${mask("/img/ring-track.svg", "var(--ring-track)")}${mask(`/img/ring-${rest}.svg`, color, "ring-fill")}<span>${rest}%</span></div><span class="gauge-lbl${warning ? " is-pacing" : ""}">${esc(displayWindowLabel(label))}</span></div>`;
}

function counter(value, label, tip) {
  return `<div class="gauge" title="${esc(tip ?? "")}"><div class="ring">${mask("/img/ring-track.svg", "var(--ring-track)")}<span class="count">${esc(value)}</span></div>${esc(label)}</div>`;
}

function renderUsage(u) {
  if (!u) return setHtml($("usage"), `<div class="note">讀取用量中…</div>`);
  const list = u.providers ?? [];
  if (!list.length) return setHtml($("usage"), `<div class="note">最近一週沒有偵測到 Claude Code、Codex 或 agy 的使用紀錄</div>`);
  const groups = list.map((p) => {
    const tip = p.detail?.replace(/(\d{4,})/g, (n) => tokens(Number(n))) ?? null;
    const counters = p.counts?.length ? p.counts : p.count ? [p.count] : [];
    const figures = p.windows?.length
      ? p.windows.map((w) => gauge(w.label ?? windowName(w.minutes), w.used, w.resets_at, w.minutes)).join("")
      : counters.length
        ? counters.map((c) => counter(c.value, c.label, tip)).join("")
        : `<div class="note" style="height:40px">沒有額度資料</div>`;
    const plan = p.plan ? `${p.plan[0].toUpperCase()}${p.plan.slice(1)}` : "";
    const fullTip = [plan ? `${p.name} · ${plan}` : "", tip].filter(Boolean).join(" — ") || null;
    const src = `/herdr/${encodeURI(p.icon ?? "")}`;
    const icon = p.tint ? `<span class="icon">${mask(src, esc(p.tint))}</span>` : `<img class="icon" src="${esc(src)}" alt="">`;
    return `<div class="provider"${fullTip ? ` title="${esc(fullTip)}"` : ""}><div class="name">${icon}<span>${esc(p.name)}</span></div><div class="gauges">${figures}</div></div>`;
  });
  setHtml($("usage"), `<div class="usage-head"><span>剩餘額度</span></div><div class="usage-groups">${groups.join(`<div class="sep"></div>`)}</div>`);
}

// ---------- figures ----------

const sprite = (pose, pal, s, iso = false) => `<img decoding="sync" src="/img/${iso ? "iso/" : ""}${pose}-${pal}.svg" style="width:${R(16 * s)}px;height:${R(POSE_H[pose] * s)}px" alt="">`;
// Fetch all of someone's poses beforehand: a pose seen for the first time would leave them invisible
// while its picture loads, in the middle of a walk.
const POSES = ["stand", "standBack", "sofa", "back", "typeA", "typeB", "typeFront", "slumpFront", "slumpBack", "waveA", "waveB", "cheer"];
const loadedSprites = new Map();
function loadSprites(pal, iso) {
  const key = `${pal}-${iso}`;
  if (typeof Image !== "function" || loadedSprites.has(key)) return;
  const walks = (iso ? ISO_WALK_FACES : WALK_FACES).flatMap((face) => [`walk${face}A`, `walk${face}B`]);
  loadedSprites.set(key, [...POSES, ...walks].map((pose) => {
    const img = new Image();
    img.src = `/img/${iso ? "iso/" : ""}${pose}-${pal}.svg`;
    return img;
  }));
}
const internSprite = (pose, pal, s, iso = false) => `<img src="/img/${iso ? "iso/" : ""}intern-${pose}-${pal}.svg" style="width:${R(16 * s)}px;height:${R(POSE_H[pose] * s)}px" alt="">`;
// Two frames, the second blinking in and out over the first.
const flip = (a, b, w, h, period) => `<div class="flip" style="width:${w}px;height:${h}px;--p:${period}ms">${a}<div class="b">${b}</div></div>`;
const bob = (inner, w, h, period, d) => `<div style="position:relative;width:${w}px;height:${h}px"><div class="bob" style="--p:${period}ms;--d:${d}px">${inner}</div></div>`;

function figure(pose, pal, s, iso = false) {
  const w = R(16 * s), h = R(21 * s);
  if (pose.startsWith("walk")) return bob(flip(sprite(`${pose}A`, pal, s, iso), sprite(`${pose}B`, pal, s, iso), w, h, 240), w, h, 240, -1.5 * s);
  if (pose === "type") return flip(sprite("typeA", pal, s, iso), sprite("typeB", pal, s, iso), w, R(16 * s), 500);
  // Facing us behind a monitor: only the head shows, nodding along as it types.
  if (pose === "typeFront") return bob(sprite("typeFront", pal, s, iso), w, R(16 * s), 520, -0.7 * s);
  if (pose === "slumpFront" || pose === "slumpBack") return bob(sprite(pose, pal, s, iso), w, R(16 * s), 2200, 0.6 * s);
  if (pose === "wave") return flip(sprite("waveA", pal, s, iso), sprite("waveB", pal, s, iso), w, h, 600);
  if (pose === "cheer") return bob(sprite("cheer", pal, s, iso), w, h, 600, -3 * s);
  return sprite(pose, pal, s, iso);
}

// Waiting / overtime / nap hints from how long the agent has been in its current status.
function timeMark(a) {
  const b = timeBadge(a, Date.now());
  return b ? `<span class="time-badge ${b.kind}" title="${esc(b.tip)}">${esc(b.text)}</span>` : "";
}

// On the way there, "done" is only its mark: people share the aisles, and it must not cover someone
// else's "waiting for you".
function sign(a, onTheWay = false) {
  const st = STATUS[a.status];
  if (!st?.mark) return "";
  if (onTheWay && a.status !== "blocked") return `<div class="extra sign st-${a.status}" style="background:var(--${a.status}-fill, var(--${a.status}))">${st.mark}</div>`;
  return `<div class="extra sign st-${a.status}${a.status === "blocked" ? " pulse" : ""}" style="background:var(--${a.status}-fill, var(--${a.status}))">${st.mark} ${st.label}</div>`;
}

function rackLight(list, lo, s, iso = false) {
  const state = rackStatus(list);
  const rk = iso ? ISO_RACK : RACK;
  const ox = iso ? 0 : lo.x, oy = iso ? 0 : lo.y;
  return `<div id="rack-status" class="abs" data-alert="${state.alert}" title="${esc(state.text)}" style="left:${R((ox + rk.x) * s)}px;top:${R((oy + rk.y) * s)}px;width:${R(rk.w*s)}px;height:${R(rk.h*s)}px">`
    + (state.alert ? `<i class="rack-halo" style="left:${R((rk.ledX-rk.x-3)*s)}px;top:${R((rk.ledY-rk.y-3)*s)}px;width:${Math.max(7,R(7*s))}px;height:${Math.max(7,R(7*s))}px"></i>` : '')
    + `<i class="rack-led ${state.alert ? 'pulse' : ''}" style="left:${R((rk.ledX-rk.x-1)*s)}px;top:${R((rk.ledY-rk.y-1)*s)}px;width:${Math.max(3,R(3*s))}px;height:${Math.max(3,R(3*s))}px;background:${state.color};box-shadow:0 0 5px ${state.color}"></i></div>`;
}

const chip = (ui) => `background:${ui.label};border:1px solid ${ui.labelBorder};color:${ui.text}`;
const zone = (text, x, y, s, ui) => `<div class="zone" style="left:${R(x * s)}px;top:${R(y * s)}px;${chip(ui)}">${text}</div>`;

// ---------- the room ----------

// The floor plan: walls (with the sky of the hour), the floor under the islands, the meeting room
// and the lounge.
function room(L, rows, s, style, phase) {
  const px = (n) => R(n * s);
  const img = (name, h) => `<img src="/img/${style}/${name}.svg" style="width:${px(SCENE_W)}px;height:${px(h)}px;flex:none" alt="">`;
  const sky = skySuffix(style, phase);
  const pad = `<div style="width:${px(SCENE_W)}px;height:${px(DESK_PAD)}px;flex:none;overflow:hidden">${img("floor", POD_H)}</div>`;
  const desks = `<div class="col" style="width:${px(SCENE_W)}px;flex:none">${img(`wall${sky}`, WALL_H)}${img("floor", POD_H).repeat(rows)}${pad}${L.meet ? img("meeting", MEET_H) : ""}${L.wide ? "" : img("lounge", LOUNGE_H)}</div>`;
  if (!L.wide) return desks;
  const fills = Math.max(0, Math.ceil((L.h - WALL_H - LOUNGE_H) / FILL_H));
  const lounge = `<div class="col" style="width:${px(SCENE_W)}px;height:${px(L.h)}px;flex:none;overflow:hidden">${img(`wall-lounge${sky}`, WALL_H)}${img("lounge-open", LOUNGE_H)}${img("lounge-fill", FILL_H).repeat(fills)}</div>`;
  return `<div class="row">${desks}${lounge}</div>`;
}

// Each claimed island's rug, in its space's color.
function rugs(owner, colors, s) {
  const px = (n) => R(n * s);
  return Object.entries(owner).map(([pod, space]) => {
    const r = podRect(Number(pod)), c = colors[space] ?? RUGS[0];
    return `<div class="abs" style="left:${px(r.x)}px;top:${px(r.y)}px;width:${px(r.w)}px;height:${px(r.h)}px;border-radius:${px(4)}px;background:${c}40;border:${Math.max(1, R(s))}px solid ${c}aa"></div>`;
  }).join("");
}

// The islands (under everyone, hover names the space) or the far monitors' backs (`front`, over
// the people sitting behind them).
function pods(n, s, style, front = false, label = {}) {
  const px = (v) => R(v * s);
  return Array.from({ length: n }, (_, pod) => {
    const r = podRect(pod);
    const tip = !front && label[pod] ? ` title="${esc(label[pod])}"` : "";
    return `<img class="abs" src="/img/${style}/${front ? "podfront" : "pod"}.svg"${tip} style="left:${px(r.x)}px;top:${px(r.y - 1)}px;width:${px(POD_W)}px;height:${px(POD_H)}px" alt="">`;
  }).join("");
}

// The wall between the two rooms when they sit side by side, with a door.
function divider(L, s, ui) {
  const seg = (y, h) => `<div class="abs" style="left:${R((SCENE_W - 3) * s)}px;top:${R(y * s)}px;width:${R(5 * s)}px;height:${R(h * s)}px;background:${ui.wall};border:1px solid ${ui.wallBorder}"></div>`;
  const door = WALL_H + 64, gap = 30;
  return seg(WALL_H - 2, door - WALL_H + 2) + seg(door + gap, L.h - door - gap + 2);
}

// Evening light: a warm tint at sunset; at night (day styles only) the room dims, the floor lamp
// glows, and so does each working screen: a near one lights the desk, a far one its reader's face.
function light(L, phase, s, placed, style) {
  const px = (n) => R(n * s);
  const box = (x, y, w, h, bg, r = 0) => `<div class="abs" style="left:${px(x)}px;top:${px(y)}px;width:${px(w)}px;height:${px(h)}px;border-radius:${px(r)}px;background:${bg}"></div>`;
  const dim = seasonalWorld(style);
  let out = "";
  if (phase === "dusk" && dim) out += box(0, 0, L.w, L.h, "#ff8a3d14");
  if (phase === "night" && dim) out += box(0, 0, L.w, L.h, "#0a123048");
  if (phase !== "night") return out;
  if (dim) for (const [r, a] of [[26, "14"], [16, "1c"]]) out += box(L.lo.x + 123 - r, L.lo.y + 30 - r, r * 2, r * 2, `#ffe39a${a}`, r);
  for (const p of placed) {
    if (p.a.status !== "working" || p.meeting || p.talk || p.seat == null) continue;
    const q = seatAt(p.seat);
    out += q.north ? box(q.x - 14, q.top, 28, 24, "#79c0ff1a", 10) : box(q.x - 17, q.top + 22, 34, 22, "#79c0ff1f", 10);
  }
  return out;
}

// A working near monitor runs: lines of code scroll past and a cursor blinks (a far seat's
// monitor shows its back).
function screenHtml(a, seat, s, iso = false) {
  if (a.status !== "working") return "";
  const p = iso ? isoSeatAt(seat) : seatAt(seat);
  if (p.north) return "";
  const W = R((iso ? 14 : 18) * s), H = R((iso ? 8 : 9) * s), u = Math.max(1, R(s));
  const activity = inferActivity(a), COLORS = activity.colors;
  const seed = paletteOf(a.address);
  const lines = Array.from({ length: 12 }, (_, i) => {
    const k = (i * 7 + seed * 3) % 10;
    return `<div class="row" style="height:${u}px;gap:${u}px"><div style="width:${u * (1 + (k % 3))}px"></div>`
      + `<div style="width:${R(W * (0.25 + (k % 5) * 0.11))}px;background:${COLORS[(i + seed) % COLORS.length]}"></div>`
      + (k % 2 === 0 ? `<div style="width:${R(W * 0.15)}px;background:${COLORS[(i + seed + 3) % COLORS.length]}"></div>` : "")
      + `</div>`;
  }).join("");
  const left = iso ? R((p.sx + 4) * s) : R((p.x - 9) * s);
  const top = iso ? R((p.sy + 4) * s) : R((p.top + 28) * s);
  return `<div class="screen${iso ? " iso-screen" : ""}" title="${esc(activity.label)}" data-activity="${activity.kind}" style="background:${activity.bg};left:${left}px;top:${top}px;width:${W}px;height:${H}px">`
    + `<div class="lines col" style="left:${u}px;gap:${u}px;--p:${5200 + seed * 400}ms;--d:${-12 * 2 * u + H - u}px">${lines}</div>`
    + `<div class="cursor" style="right:${u * 2}px;bottom:${u}px;width:${u * 2}px;height:${u * 2}px"></div></div>`;
}

// The name on a desk, so an empty chair still says whose it is: under a near seat, on the back of
// the monitor for a far one.
function plate(a, seat, s, name, ui, iso = false, vacant = false) {
  const p = iso ? isoSeatAt(seat) : seatAt(seat);
  const w = R((iso ? 46 : 40) * s);
  const left = iso ? R(p.plateX * s - w / 2) : R(p.x * s - w / 2);
  const top = iso ? R(p.plateY * s) : R((p.top + (p.north ? 15 : 71)) * s);
  return `<div class="plate"${vacant ? ' data-vacant="true"' : ""} data-addr="${esc(a.address)}" style="left:${left}px;top:${top}px;width:${w}px">`
    + `<div style="background:${ui.plate};border:1px solid ${ui.labelBorder};color:${ui.text}${name ? ";font-weight:600" : ""}">${esc(name || task(a) || a.space_name)}</div></div>`;
}

// A clock on the wall: the real time (or the preview's hour), a sun or a moon by it.
function wallClock(phase, s, ui, demoHour) {
  const color = phase === "night" ? "#8aa0d6" : phase === "dusk" ? "#e07a3a" : "#e0a020";
  const text = demoHour != null ? `${String(demoHour).padStart(2, "0")}:00` : clock;
  return `<div class="zone" style="left:${R(158 * s)}px;top:${R(6 * s)}px;gap:3px;padding:0 6px;${chip(ui)}"><span style="color:${color}">${phase === "night" ? "☾" : "☀"}</span>${text}</div>`;
}

// Which rug is which space: a tag per space on the wall left of the door, at most two lines; the
// rest fold into a "+N" chip that lists them.
function spaceLegend(spaces, colors, counts, s, ui) {
  const width = R(82 * s);
  const shown = packTags(spaces.map(([, name]) => tagWidth(name)), width);
  const rest = spaces.slice(shown);
  const tags = spaces.slice(0, shown).map(([space, name]) =>
    `<div class="tag" data-space="${esc(space)}" title="${esc(`${name} · ${counts[space] ?? 0} 位（點一下輪流前往）`)}" style="cursor:pointer;max-width:${width}px;background:${colors[space]}">${esc(name)}</div>`).join("");
  const more = rest.length
    ? `<div class="tag" title="${esc(rest.map(([space, name]) => `${name} · ${counts[space] ?? 0} 位`).join("\n"))}" style="${chip(ui)}">+${rest.length}</div>`
    : "";
  return `<div class="legend" style="left:${R(4 * s)}px;top:${R(6 * s)}px;max-width:${width}px">${tags}${more}</div>`;
}

// ---------- characters ----------

// Characters keep their element between polls, so a move to a new spot is animated: over `ms`
// for someone walking, else at once.
function actor(layer, seen, id, cls, left, top, w, h, inner, onClick, ms = 0) {
  seen.add(id);
  let el = layer.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!el) {
    el = document.createElement("div");
    el.dataset.id = id;
    Object.assign(el.style, { left: "0px", top: "0px" });
    if (onClick) el.addEventListener("click", onClick);
    layer.appendChild(el);
  }
  el.className = cls;
  Object.assign(el.style, { transitionDuration: `${ms}ms`, translate: `${left}px ${top}px`, width: `${w}px`, height: `${h}px` });
  setHtml(el, inner);
  return el;
}

function prune(layer, seen) {
  for (const el of [...layer.children]) if (!seen.has(el.dataset.id)) el.remove();
}

// ---------- offices ----------

// The height the office size is worked out for: the stage as if the roster were full and the
// office tabs shown, so neither a newcomer nor the tabs appearing changes the size.
function capHeight(n) {
  const roster = n > 0 ? Math.min(n * 30 + 12, ROSTER_MAX) : ROSTER_MAX;
  return isWide() ? stageH : stageH - (ROSTER_MAX - roster);
}

// Who is in which office, and which office is shown. Seats: the panel's map for this office size
// when it has one, else the window's own, both kept stable by assignSeats.
function plan(d) {
  const list = d.agents;
  const cap = isIsoStyle(d.style ?? "modern") ? 2 : podsPerOffice({ stageW: sceneWidth(), stageH: capHeight(list.length), pref: sceneLayout() });
  const key = `${d.demo ? "demo:" : ""}${Number.isFinite(cap) ? cap : "all"}`;
  const reserve = (d.reserved ?? []).filter((r) => r.cap === cap && r.until > Date.now());
  const A = assignSeats(list, ownSeats[key] ?? d.seats?.[key] ?? {}, cap, reserve);
  if (!d.seats?.[key]) ownSeats[key] = A.seats;
  const per = cap * SEATS_PER_POD;
  officeOf = {};
  for (const a of list) officeOf[a.address] = Math.floor(A.seats[a.address] / per);
  const offices = Math.max(1, ...Object.values(officeOf).map((o) => o + 1));
  // Follow the agent picked in Herdr: show its office once, when the pick changes (as main.js).
  const focus = list.find((a) => a.focused)?.address ?? null;
  trips = courtyardTrips(list, meetingOn(d.meeting) ? d.meeting : null);
  if (focus !== lastFocus) {
    if (focus && lastFocus !== undefined) showCourtyard = !!trips[focus]?.place;
    lastFocus = focus;
    const m = meetingOn(d.meeting) ? d.meeting : null;
    if (focus) floor = m?.participants.includes(focus) ? 0 : officeOf[focus] ?? floor;
  }
  floor = Math.max(0, Math.min(floor, offices - 1));
  return { cap, A, per, offices, floor };
}

const goTo = (address) => {
  const f = meetingOn(data?.meeting) && data.meeting.participants.includes(address) ? 0 : officeOf[address];
  if (f == null) return;
  floor = f;
  showUsage = false;
  showCourtyard = !!trips[address]?.place;
  render();
};

const USAGE_BOARD_ACCENTS = { claude: "#e87a4a", codex: "#38bdf8", agy: "#638cff" };

function renderUsageBoard(u) {
  const el = $("usage-board");
  if (!el) return;
  if (!u) return setHtml(el, '<div class="ub-card"><div class="ub-empty">讀取用量中…</div></div>');
  const providers = u.providers ?? [];
  const cards = providers.map((p) => {
    const accent = USAGE_BOARD_ACCENTS[p.id] ?? "var(--accent)";
    const src = `/herdr/${encodeURI(p.icon ?? "")}`;
    const icon = p.tint
      ? `<span class="icon">${mask(esc(src), esc(p.tint))}</span>`
      : `<img class="icon" src="${esc(src)}" alt="">`;
    const plan = p.plan ? `<span class="ub-plan">${esc(p.plan[0].toUpperCase() + p.plan.slice(1))}</span>` : "";
    const windows = p.windows ?? [];
    const rows = windows.length
      ? windows.map((w) => {
          const used = w.resets_at && w.resets_at * 1000 <= Date.now() ? 0 : Math.max(0, Math.min(100, R(w.used)));
          const barColor = used >= 85 ? "var(--blocked)" : used >= 60 ? "var(--working)" : accent;
          const warning = quotaPacing({ used, minutes: w.minutes, resetsAt: w.resets_at });
          const resetLabel = w.resets_at ? resetsIn(w.resets_at) : "尚無重置時間";
          const label = displayWindowLabel(w.label ?? windowName(w.minutes));
          const rest = 100 - used;
          return `<div class="ub-row" style="--ub-bar:${barColor}">`
            + `<div class="ub-row-top"><span class="ub-label">${esc(label)}</span><span class="ub-pct">剩 ${rest}% · ${used}% 已用</span></div>`
            + `<div class="ub-track"><div class="ub-fill" style="width:${used}%"></div><i class="ub-tick"></i></div>`
            + `<div class="ub-row-sub"><span class="ub-warn">${warning ? `⚡ ${esc(warning)}` : ""}</span><span>${esc(resetLabel)}</span></div>`
            + `</div>`;
        }).join("")
      : `<div class="ub-empty">目前沒有額度視窗資料</div>`;
    return `<section class="ub-card" style="--ub-accent:${accent}">`
      + `<div class="ub-head"><span class="ub-icon">${icon}</span><b>${esc(p.name)}</b>${plan}</div>`
      + `<div class="ub-rows">${rows}</div>`
      + `</section>`;
  });

  const toolItems = u.toolUsage?.today ?? [];
  const totalToolToday = u.toolUsage?.totalToday ?? 0;
  const toolHtml = toolItems.length
    ? `<div class="ub-proj-list">${toolItems.map((item) => {
        const share = totalToolToday > 0 ? R((item.tokens / totalToolToday) * 100) : 0;
        const pct = Math.max(3, share);
        const color = USAGE_BOARD_ACCENTS[item.id] ?? "var(--accent)";
        const tip = `輸入 ${tokens(item.input ?? 0)} · 輸出 ${tokens(item.output ?? 0)} · 快取 ${tokens(item.cached ?? 0)}（${item.replies ?? 0} 次回覆）`;
        return `<div class="ub-proj" title="${esc(tip)}">`
          + `<div class="ub-proj-top"><span class="dot" style="background:${color};flex:none"></span><span class="ub-proj-name">${esc(item.name)} <small style="color:var(--dim);margin-left:4px">${share}%</small></span><span class="ub-proj-tok" style="color:${color}">${Number(item.tokens).toLocaleString()}</span></div>`
          + `<div class="ub-proj-bar" style="margin-left:14px"><i style="width:${pct}%;background:${color}"></i></div>`
          + `</div>`;
      }).join("")}</div>`
    : `<div class="ub-empty">今天尚未偵測到工具 Token 消耗紀錄</div>`;

  cards.push(
    `<section class="ub-card" style="--ub-accent:#a855f7">`
      + `<div class="ub-head"><span class="ub-icon">⚡</span><b>今日工具用量</b>${totalToolToday > 0 ? `<span class="ub-total">合計 ${Number(totalToolToday).toLocaleString()} tok</span>` : ""}</div>`
      + toolHtml
      + `</section>`
  );

  const projects = u.projectUsage?.today ?? [];
  const totalToday = u.projectUsage?.totalToday ?? 0;
  const maxTok = projects[0]?.tokens || 1;
  const projHtml = projects.length
    ? `<div class="ub-proj-list">${projects.map((proj, idx) => {
        const pct = Math.max(3, R((proj.tokens / maxTok) * 100));
        const tip = `輸入 ${tokens(proj.input ?? 0)} · 輸出 ${tokens(proj.output ?? 0)} · 快取 ${tokens(proj.cached ?? 0)}（${proj.replies ?? 0} 次回覆）`;
        return `<div class="ub-proj" title="${esc(tip)}">`
          + `<div class="ub-proj-top"><span class="ub-rank">${idx + 1}</span><span class="ub-proj-name">${esc(proj.name)}</span><span class="ub-proj-tok">${Number(proj.tokens).toLocaleString()}</span></div>`
          + `<div class="ub-proj-bar"><i style="width:${pct}%"></i></div>`
          + `</div>`;
      }).join("")}</div>`
    : `<div class="ub-empty">今天尚未偵測到專案 Token 消耗紀錄</div>`;

  cards.push(
    `<section class="ub-card" style="--ub-accent:#22c55e">`
      + `<div class="ub-head"><span class="ub-icon">📁</span><b>今日專案消耗</b>${totalToday > 0 ? `<span class="ub-total">合計 ${Number(totalToday).toLocaleString()} tok</span>` : ""}</div>`
      + projHtml
      + `</section>`
  );
  setHtml(el, cards.join(""));
}

// The offices as tabs above the room: "1F · 8"; one where somebody waits gets a blinking dot.
function renderTabs(list, P) {
  const el = $("tabs");
  el.style.display = "flex";
  const by = Array.from({ length: P.offices }, () => ({ n: 0, blocked: 0 }));
  for (const a of list) { const o = by[officeOf[a.address]]; if (!o) continue; o.n++; if (a.status === "blocked") o.blocked++; }
  const outside = Object.values(trips).filter((step) => step.place).length;
  setHtml(el, by.map((o, i) => `<div class="tab${!showCourtyard && !showUsage && i === P.floor ? " on" : ""}" data-floor="${i}" title="${i + 1} 樓：${o.n} 位${o.blocked ? `，${o.blocked} 位等你回覆` : ""}">`
    + `<b>${P.offices === 1 ? "辦公室" : `${i + 1}F`}</b><span>(${o.n})</span>${o.blocked ? `<i class="wait"></i>` : ""}</div>`).join("")
    + `<div class="tab${showCourtyard && !showUsage ? " on" : ""}" data-courtyard="true"><b>中庭</b>${outside ? `<span>(${outside})</span>` : ""}</div>`
    + `<div class="tab${showUsage ? " on" : ""}" data-usage="true"><b>用量</b></div>`
    + `<span class="tab-util-spacer"></span>`
    + `<button type="button" class="tab-util-btn${rosterToolsOpen ? " on" : ""}" data-toggle-search="true" title="搜尋與篩選（按 /）" aria-label="搜尋與篩選"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></button>`
    + `<button type="button" class="tab-util-btn${worldMenuOpen ? " on" : ""}" data-toggle-world="true" title="切換世界風格" aria-label="切換世界風格"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.5-.75 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c3.31 0 6-2.69 6-6 0-4.96-4.49-9-10-9z"/></svg></button>`
    + `<div class="world-switcher${worldMenuOpen ? " open" : ""}" role="group" aria-label="世界風格" aria-busy="${stylePending}">${STYLES.map((s) => `<button type="button" class="${s.id === (data.style ?? 'modern') ? 'on' : ''}" data-style="${s.id}" aria-pressed="${s.id === (data.style ?? 'modern')}"${stylePending ? ' disabled' : ''}>${esc(s.label)}</button>`).join('')}</div>`);
}

// Newcomers walk in through the door: on the first render they stand in the doorway, a moment
// later at their seat. Whoever is in when the window opens is simply there.
function sendWalkers(people, { unit = 1, ...options }) {
  const now = Date.now();
  tracks = trackWalks(tracks, people, { ...options, unit, now, still: isSnapshot || !!calmMotion?.matches });
  for (const { a } of people) {
    const step = walkStep(tracks[a.address], now, unit);
    if (step) walking[a.address] = step;
  }
}

// Draw again when the next walker reaches a turn, a newcomer leaves the doorway or someone in the
// courtyard moves on. Nothing runs while everyone stays put or the window is hidden.
function wakeForWalkers() {
  clearTimeout(wakeTimer);
  const now = Date.now(), due = Math.min(walkDue(tracks, now), courtyardNext, ...Object.values(entering).map((since) => since + 300));
  if (isSnapshot || isHidden() || !Number.isFinite(due)) return;
  wakeTimer = setTimeout(render, Math.max(1, Math.ceil(due - now)));
}

function arrivals(list) {
  const now = Date.now();
  if (!seen) { seen = new Set(list.map((a) => a.address)); return; }
  for (const a of list) if (!seen.has(a.address)) { seen.add(a.address); entering[a.address] = now; }
}

function renderScene(d, P) {
  const all = d.agents;
  arrivals(all);
  const style = (STYLES.find((x) => x.id === d.style) ?? STYLES[0]).id;
  const ui = (STYLES.find((x) => x.id === style)).ui;
  const iso = isIsoStyle(style);
  const { A } = P;
  const m = meetingOn(d.meeting) ? d.meeting : null;
  const isoFitH = iso && !isWide() ? R((sceneWidth() || 380) * ISO_H / ISO_W) : stageH;
  const frame = buildSceneFrame({
    all, floor: P.floor, per: P.per, cap: P.cap, seatsMap: A.seats, ownerMap: A.owner, meeting: m, trips, iso,
    talks: d.talks, errands, entering, stageW: sceneWidth(), stageH: isoFitH, pref: sceneLayout(),
  });
  const { list, owner, rows, L, placed, inside, colors, counts, legend, spaceNames, at, gateOpen, farPlates } = frame;
  const s = L.s, lo = L.lo, mo = L.mo, phase = phaseNow(style, d.daynight, d.demoHour);
  const charScale = iso ? s * ISO_CHAR_SCALE : s;
  const key = `${iso ? "iso" : (L.wide ? "w" : "t")}${R(s * 100)}f${P.floor}`;
  sendWalkers(inside, { view: key, net: frame.net, unit: frame.unit, iso });
  const names = resolvedNames(d), palettes = assignPalettes(d.agents);
  const interns = d.interns ?? {};
  const npods = iso ? Math.min(2, Math.max(2, rows * PODS_PER_ROW)) : rows * PODS_PER_ROW;
  const podLabel = Object.fromEntries(Object.entries(owner).map(([pod, space]) => [pod, `${spaceNames[space] ?? space} · ${counts[space] ?? 0} 位`]));
  const scene = $("scene");
  scene.classList.toggle("iso", iso);
  scene.style.width = `${R(L.w * s)}px`;
  scene.style.height = `${R(L.h * s)}px`;
  if (!scene.firstChild) scene.innerHTML = ["floor", "props", "seats", "labels", "actors", "front", "interns", "feet", "hovers"].map((id) => `<div id="${id}"></div>`).join("");

  const sky = skySuffix(style, phase);
  const bgEl = $("ambient-backdrop");
  if (bgEl) {
    const keyBg = `v3-${phase}`;
    if (bgEl.dataset.src !== keyBg) {
      bgEl.dataset.src = keyBg;
      const setSrc = (id, path) => { const im = $(id); if (im) im.src = path; };
      setSrc("bg-full", `/img/iso/glass-bg-${phase}.svg`);
      setSrc("bg-top", `/img/iso/glass-top-${phase}.svg`);
      setSrc("bg-bottom", `/img/iso/glass-bottom-${phase}.svg`);
    }
    const rug0 = colors[owner[0]] ?? RUGS[0];
    const rug1 = colors[owner[1]] ?? RUGS[1];
    const workingCount = list.filter((a) => a.status === "working").length;
    const syncBackdrop = () => {
      const st = $("stage");
      const rect = st?.getBoundingClientRect?.();
      if (rect && rect.height > 20) {
        bgEl.style.setProperty("--iso-top-h", `${R(rect.top)}px`);
        bgEl.style.setProperty("--iso-bot-y", `${R(rect.bottom)}px`);
      }
      updateAmbientCanvas({ iso, phase, rug0, rug1, working: workingCount, rect });
    };
    syncBackdrop();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(syncBackdrop);
  }
  const next = nextInQueue(list);
  const hasBlocked = list.some((a) => a.status === "blocked");
  const hasDone = list.some((a) => a.status === "done");
  const deskTone = hasBlocked ? "is-blocked" : hasDone ? "is-done" : "is-idle";

  if (iso) {
    const isoRugs = Object.entries(owner).filter(([pod]) => Number(pod) < 2).map(([pod, space]) => {
      const r = isoPodRect(Number(pod)), c = colors[space] ?? RUGS[0];
      const idx = Math.max(0, RUGS.indexOf(c));
      return `<img class="abs" src="/img/iso/rug-${idx}.svg" style="left:${R((r.x - 10) * s)}px;top:${R((r.y + 6) * s)}px;width:${R(166 * s)}px;height:${R(116 * s)}px" alt="">`;
    }).join("");
    const isoPods = Array.from({ length: npods }, (_, pod) => {
      const r = isoPodRect(pod), tip = podLabel[pod] ? ` title="${esc(podLabel[pod])}"` : "";
      return `<img class="abs" src="/img/modern/pod.svg"${tip} style="left:${R(r.x * s)}px;top:${R(r.y * s)}px;width:${R(ISO_POD_W * s)}px;height:${R(ISO_POD_H * s)}px" alt="">`;
    }).join("");
    const dc = ISO_DESK_CARD;
    const showDeskCard = hasBlocked || hasDone;
    const deskCard = showDeskCard
      ? `<div class="iso-desk-card ${deskTone}" style="left:${R(dc.x * s)}px;top:${R(dc.y * s)}px;width:${R(dc.w * s)}px;height:${R(dc.h * s)}px">`
        + `<img src="/img/iso/your-desk.svg" style="width:${R(dc.w * s)}px;height:${R((dc.h - 24) * s)}px" alt=""></div>`
      : "";
    setHtml($("floor"),
      `<img src="/img/modern/wall${sky}.svg" style="width:${R(ISO_W * s)}px;height:${R(ISO_H * s)}px" alt="">`
      + (gateOpen ? `<img class="abs" src="/img/modern/door-open.svg" style="left:${R(300 * s)}px;top:${R(10 * s)}px;width:${R(100 * s)}px;height:${R(120 * s)}px" alt="">` : "")
      + isoRugs + isoPods + deskCard);
  } else {
    setHtml($("floor"), room(L, rows, s, style, phase) + rugs(owner, colors, s) + pods(npods, s, style, false, podLabel)
      + (gateOpen ? `<img class="abs" src="/img/${worldArt(style, phase)}/door-open.svg" style="left:${R(89 * s)}px;top:${R(4 * s)}px;width:${R(22 * s)}px;height:${R(40 * s)}px" alt="">` : "")
      + (L.wide ? divider(L, s, ui) : "") + light(L, phase, s, inside, style));
  }

  setHtml($("seats"), seatSpots(d, P, owner, spaceNames, npods, s, iso));
  setHtml($("props"), inside.filter((p) => !p.meeting && !p.talk && p.seat != null && (!iso || p.seat < npods * SEATS_PER_POD)).map((p) => screenHtml(p.a, p.seat, s, iso)).join("")
    + placed.filter((p) => p.seat != null && !(iso ? isoSeatAt(p.seat).north : seatAt(p.seat).north) && (!iso || p.seat < npods * SEATS_PER_POD)).map((p) => plate(p.a, p.seat, s, names[p.a.address], ui, iso, iso && offDesk(p.place[2]))).join(""));

  const here = new Set(list.map((a) => a.address));
  const mine = (d.talks ?? []).filter((x) => x.from === "you" && here.has(x.to)).slice(-2);
  const bubbles = mine.map((x, i) => {
    const to = names[x.to] ?? (task(at[x.to]?.a ?? {}) || toolOf(at[x.to]?.a ?? {}));
    return iso
      ? `<div class="yours" style="left:${R(205 * s)}px;top:${R(88 * s) + i * 22}px;width:${R(185 * s)}px"><div class="bubble">你 → ${esc(to)}：${esc(x.text)}</div></div>`
      : `<div class="yours" style="left:${R((lo.x + 40) * s)}px;top:${R((lo.y + 4) * s) + i * 22}px;width:${R(158 * s)}px"><div class="bubble">你 → ${esc(to)}：${esc(x.text)}</div></div>`;
  }).join("");

  if (iso) {
    const dc = ISO_DESK_CARD;
    const showDeskCard = hasBlocked || hasDone;
    const badgeText = hasBlocked ? "等你回覆" : "待驗收";
    const footerText = hasBlocked ? "你的桌子 · 等你回覆" : "你的桌子 · 待驗收";
    const isoPodTags = Object.entries(owner).filter(([pod]) => Number(pod) < 2).map(([pod, space]) => {
      const r = isoPodRect(Number(pod)), c = colors[space] ?? RUGS[0], name = spaceNames[space] ?? space;
      const maxW = Number(pod) === 0 ? R(112 * s) : R(96 * s);
      return `<div class="tag iso-rug-tag" data-space="${esc(space)}" title="${esc(`${name} · ${counts[space] ?? 0} 位（點一下輪流前往）`)}" style="left:${R(r.tagX * s)}px;top:${R(r.tagY * s)}px;max-width:${maxW}px;background:${c}">${esc(name)}</div>`;
    }).join("");
    const queuedList = list.filter((a) => ["blocked", "done"].includes(a.status));
    const moreQ = Math.max(0, queuedList.length - 1);
    const moreQTip = queuedList.map((a) => `${names[a.address] ?? footText(a)}（${STATUS[a.status]?.label ?? a.status}）`).join("、");
    const deskBadge = showDeskCard
      ? `<div class="iso-desk-badge ${deskTone}" style="left:${R((dc.x + dc.w / 2) * s)}px;top:${R((dc.y - 11) * s)}px">${badgeText}</div>`
      : "";
    const deskName = showDeskCard && next
      ? `<div class="iso-desk-name" data-next="${esc(next.address)}" title="${esc(moreQTip)}" style="left:${R((dc.x + 6) * s)}px;top:${R((dc.y + 11) * s)}px"><span>${esc(names[next.address] ?? footText(next))}</span>${moreQ > 0 ? `<span class="more-q">+${moreQ}</span>` : ""}</div>`
      : "";
    const deskFooter = showDeskCard
      ? `<div class="iso-desk-footer${next ? " link" : ""}" id="your-desk" data-next="${esc(next?.address ?? "")}"${next ? ` title="前往下一位：等最久的「等你回覆」優先"` : ""} style="left:${R((dc.x + 2) * s)}px;top:${R((dc.y + dc.h - 25) * s)}px;width:${R((dc.w - 4) * s)}px;height:${R(23 * s)}px">${footerText}</div>`
      : `<div class="iso-desk-pill" id="your-desk" title="目前沒有等待回覆或待驗收的同事"><i></i>你的桌子 · 無待辦</div>`;
    const alertBang = hasBlocked ? `<div class="iso-alert-bang" style="left:${R((dc.x + dc.w) * s) - 34}px;top:${R((dc.y + 22) * s)}px">!</div>` : "";
    setHtml($("labels"),
      isoPodTags + deskBadge + deskName + deskFooter + alertBang + bubbles + rackLight(list, lo, s, true)
      + (m?.last_speech && Date.now() - m.last_speech.at < 10000 ? `<div class="bubble" style="position:absolute;left:${R(180 * s)}px;top:${R(52 * s)}px">${esc(names[m.last_speech.speaker] ?? m.last_speech.speaker)}：${esc(m.last_speech.text)}</div>` : ""));
  } else {
    const desk = `<div class="zone${next ? " link" : ""}" id="your-desk" data-next="${esc(next?.address ?? "")}"${next ? ` title="前往下一位：等最久的「等你回覆」優先"` : ""} style="left:${R((lo.x + 144) * s)}px;top:${R((lo.y + 114) * s)}px;${chip(ui)}">你的桌子</div>`;
    setHtml($("labels"), wallClock(phase, s, ui, d.demoHour)
      + (legend.length ? spaceLegend(legend, colors, counts, s, ui) : zone("工作區", 4, 6, s, ui))
      + zone("休息區", lo.x + 8, lo.y + 112, s, ui)
      + desk + bubbles + rackLight(list, lo, s, false)
      + (m?.last_speech && Date.now() - m.last_speech.at < 10000 ? `<div class="bubble" style="position:absolute;left:${R(mo.x*s)}px;top:${R((mo.y-12)*s)}px">${esc(names[m.last_speech.speaker] ?? m.last_speech.speaker)}：${esc(m.last_speech.text)}</div>` : "")
      + (L.meet ? zone("會議室", mo.x + 150, mo.y + 47, s, ui) : ""));
  }

  const chattedWith = new Set([
    ...inside.map((p) => p.errand?.with),
    ...inside.map((p) => p.talk?.to),
  ].filter(Boolean));
  // In 2.5D iso mode, show at most 1 clean work speech bubble per pod (2 total) to keep the office calm and uncluttered.
  const isoBubblePods = new Set();
  const isoBubbleAddrs = new Set();
  if (iso) {
    for (const p of inside) {
      if (p.a.status !== "working" || p.meeting || p.talk || p.errand || walking[p.a.address] || chattedWith.has(p.a.address) || p.seat == null) continue;
      const pod = Math.floor(p.seat / SEATS_PER_POD);
      if (pod >= 2 || isoBubblePods.has(pod)) continue;
      isoBubblePods.add(pod);
      isoBubbleAddrs.add(p.a.address);
    }
  }
  const extra = (p) => {
    if (p.meeting && m.speakers?.includes(p.a.address)) return `<div class="extra speaking">● 思考中</div>`;
    if (p.meeting && m.speaker === p.a.address) return `<div class="extra speaking">● ${m.status === "summarizing" ? "整理結論中" : "發言中"}</div>`;
    if (p.meeting) return "";
    if (p.talk) return `<div class="extra bubble">→ ${esc(names[p.talk.to] ?? toolOf(at[p.talk.to].a))}：${esc(p.talk.text)}</div>`;
    if (p.errand) {
      const label = ERRANDS[p.errand.kind].label;
      return label && !walking[p.a.address] ? `<div class="extra doing" style="${chip(ui)}">${label}</div>` : "";
    }
    const q = iso ? isoQueueLabel(p.a.status, p.place, s, p.isQueueHead) : queueLabel(p.a.status, p.place, lo, s);
    if (iso && p.a.status === "working") return "";
    return walking[p.a.address] ? sign(p.a, true) : q && !q.show ? "" : sign(p.a);
  };
  const layer = $("actors"), seenNow = new Set();
  // Where each one is drawn now: on their way, or where they belong.
  const spots = inside.map((p) => {
    const step = walking[p.a.address], place = step?.place ?? p.place;
    loadSprites(palettes[p.a.address], iso);
    return { p, step, place, depth: place[1] + (POSE_H[place[2]] ?? 21) * frame.unit,
      // In the flat rooms only whoever is picked at a near seat: their arrow goes over the name plate behind it.
      front: iso ? !isoBehindPods(place) : p.a.focused && ["type", "slumpBack"].includes(place[2]) };
  }).sort((x, y) => x.depth - y.depth);
  spots.forEach(({ p, step, place, front }, z) => {
    const { a } = p;
    const [x, y, pose] = place;
    const w = R(16 * charScale), h = R((POSE_H[pose] ?? 21) * charScale);
    const name = names[a.address];
    const what = (task(a) || a.space_name) + (a.status === "working" ? ` · ${activeLabelOf(a)}` : "");
    const hover = `<div class="hover" style="border-color:var(--${a.status})"><div>${esc(name ? `${name} · ${what}` : what)}</div>${a.status === "tired" ? `<small>${esc(recoveryText(a, d.usage))}</small>` : ""}<small>${esc(hoverHintText(a))}</small></div>`;
    const ex = extra(p);
    const q = p.meeting || step ? null : (iso ? isoQueueLabel(a.status, p.place, s, p.isQueueHead) : queueLabel(a.status, p.place, lo, s));
    const labelStyle = q ? `--label-top:${q.top}px;left:${R(q.x - (x*s-w/2))}px;right:auto;width:${q.width}px` : "";
    const picked = a.focused ? `<div class="ring-pick" style="height:${Math.max(3, R(3 * s))}px"></div><div class="pick${ex && !iso ? " high" : ""}">▼</div>` : "";
    const isExtraQueue = iso && !step && ["blocked", "done"].includes(a.status) && !p.meeting && next && a.address !== next.address;
    const el = actor(layer, seenNow, `ag-${a.address}-${key}`, isExtraQueue ? "char iso-queue-extra" : "char", R(x * s - w / 2), R(y * s), w, h,
      picked + figure(pose, palettes[a.address], charScale, iso) + `<div class="label${q ? " queue-label" : ""}" style="${labelStyle}">${hover}${ex}</div>`,
      () => { focusAgent(a.address); }, step?.ms);
    el.dataset.addr = a.address;
    // Among people on the move, nobody covers the one who is coming to ask you something.
    el.style.zIndex = String((front ? 210 : 10) + z + (step && a.status === "blocked" ? spots.length : 0));
  });
  prune(layer, seenNow);

  if (iso) {
    const dc = ISO_DESK_CARD;
    const isoPodFronts = Array.from({ length: npods }, (_, pod) => {
      const r = isoPodRect(pod);
      return `<img class="abs" src="/img/modern/podfront.svg" style="left:${R(r.x * s)}px;top:${R(r.y * s)}px;width:${R(ISO_POD_W * s)}px;height:${R(ISO_POD_H * s)}px" alt="">`;
    }).join("");
    const deskFront = next
      ? `<img class="abs" src="/img/iso/your-desk-front.svg" style="left:${R(dc.x * s)}px;top:${R(dc.y * s)}px;width:${R(dc.w * s)}px;height:${R((dc.h - 24) * s)}px;pointer-events:none" alt="">`
      : "";
    const northSeated = inside.filter((p) => !offDesk(p.place[2]) && p.seat != null && p.seat < npods * SEATS_PER_POD && isoSeatAt(p.seat).north);
    const northPlates = [...new Set([...farPlates, ...northSeated, ...inside.filter((p) => p.seat != null && isoSeatAt(p.seat).north && walking[p.a.address])])].filter((p) => p.seat < npods * SEATS_PER_POD);
    setHtml($("front"), isoPodFronts + deskFront + northPlates.map((p) => plate(p.a, p.seat, s, names[p.a.address], ui, true, offDesk(p.place[2]))).join(""));
  } else {
    setHtml($("front"), pods(npods, s, style, true) + [...new Set([...farPlates, ...inside.filter((p) => p.seat != null && seatAt(p.seat).north && walking[p.a.address])])].map((p) => plate(p.a, p.seat, s, names[p.a.address], ui, false)).join(""));
  }

  // Subagents: smaller characters beside whoever started them; hover for the task.
  const ilayer = $("interns"), iseen = new Set();
  const OFF = [[-19, 0], [19, 0], [-28, 6], [28, 6]];
  let more = "";
  for (const { p, step, place } of spots) {
    const subs = interns[p.a.address] ?? [];
    subs.slice(0, 4).forEach((x, i) => {
      const k = 0.72, ks = charScale * k;
      const w = R(16 * ks), h = R(21 * ks);
      const [dx, dy] = iso ? isoInternOffset(place, i) : OFF[i % OFF.length];
      const [px, py, ppose] = place;
      const top = py + (POSE_H[ppose] ?? 21) * frame.unit - 21 * k * frame.unit + dy;
      const pal = paletteOf(x.id);
      const fig = x.status === "blocked"
        ? flip(internSprite("waveA", pal, ks, iso), internSprite("waveB", pal, ks, iso), w, h, 600)
        : x.status === "done"
          ? internSprite("cheer", pal, ks, iso)
          : x.status === "working" ? bob(internSprite("stand", pal, ks, iso), w, h, 700, -1.5 * s) : internSprite("stand", pal, ks, iso);
      const parent = p.a.address;
      const el = actor(ilayer, iseen, `in-${x.id}-${key}`, "intern", R((px + dx) * s - w / 2), R(top * s), w, h, fig, () => x.kind === "hc" ? perform("peek", { terminal: x.id }) : focusAgent(parent), step?.ms);
      el.dataset.addr = x.kind === "hc" ? x.id : parent;
      el.dataset.intern = x.kind === "hc" ? "true" : "";
      el.title = `${x.kind === "claude" ? "子代理" : "子 Agent"}（${x.type}）：${x.text}\n點一下前往主代理`;
    });
    if (subs.length > 4 && !step) {
      const [px, py] = place;
      more += `<div class="more" style="left:${R((px + 30) * s)}px;top:${R((py - 2) * s)}px;${chip(ui)}">+${subs.length - 4}</div>`;
    }
  }
  let holder = ilayer.querySelector("[data-id='more']");
  if (!holder) { holder = document.createElement("div"); holder.dataset.id = "more"; ilayer.appendChild(holder); }
  iseen.add("more");
  setHtml(holder, more);
  prune(ilayer, iseen);
  renderNameLayers(inside, { scale:s, maxX:L.w*s, maxY:L.h*s, lo, names, ui, usage:d.usage, palettes, feet:$('feet'), hovers:$('hovers'), iso });
}

// ---------- header and roster ----------

function renderHeader(list) {
  const count = (s) => list.filter((a) => a.status === s).length;
  const badge = $('mode-badge');
  if (badge) {
    const mode = data.demo ? 'demo' : data.mode ?? (list.some(isStandalone) ? 'hybrid' : 'herdr');
    const text = mode === 'demo' ? '示範模式' : mode === 'standalone' ? '獨立模式' : mode === 'hybrid' ? 'Herdr + 外部' : 'Herdr';
    const tip = mode === 'standalone' ? '不需 Herdr：自動偵測本機 Claude Code、Codex、VS Code、t3code、Orca 與 agy'
      : mode === 'hybrid' ? '已連線 Herdr，同時偵測外部工具（VS Code / t3code / Orca 等）'
      : mode === 'demo' ? '目前顯示示範辦公室' : '已連線 Herdr';
    badge.hidden = false;
    badge.className = `mode-badge ${mode}`;
    badge.title = tip;
    setHtml(badge, `<i></i><span>${text}</span>`);
  }
  const next = nextInQueue(list);
  const pendingStatuses = ["blocked", "done"].filter((s) => count(s));
  const calmStatuses = ["working", "tired", "idle"].filter((s) => count(s));
  const pill = (s) => `<div class="count" data-status="${s}" title="點一下輪流前往「${STATUS[s].label}」的同事（共 ${count(s)} 位）"><div class="dot" style="background:var(--${s})"></div>${STATUS[s].label} ${count(s)}</div>`;
  setHtml($("counts"), pendingStatuses.length
    ? pendingStatuses.map(pill).join("") + calmStatuses.map(pill).join("")
    : calmStatuses.map(pill).join(""));
  const nextBtn = $("header-next");
  if (nextBtn) {
    nextBtn.hidden = !next;
    nextBtn.dataset.next = next?.address ?? "";
    nextBtn.classList.toggle("is-done", next?.status === "done");
    nextBtn.title = "前往最久等待的同事（快捷鍵 B）";
  }
  const m = data.meeting;
  const herdrCount = list.filter((a) => !isStandalone(a)).length;
  const canStartMeeting = !data.demo && !meetingOn(m) && herdrCount >= 2;
  setHtml($("meeting"), meetingOn(m)
    ? `<div class="chip" title="${esc(m.topic)}">會議中 · ${m.status === "summarizing" ? "整理結論" : `第 ${m.round}/${m.rounds} 輪`}</div><button class="chip danger" id="stop-meeting-button" title="結束會議">結束</button>`
    : (canStartMeeting ? '<button class="chip" id="start-meeting-button">開會</button>' : '') + (m ? '<button class="chip" id="minutes-button">會議紀錄</button>' : ''));
  if ($('minutes-button')) $('minutes-button').onclick = showMinutes;
  if ($('start-meeting-button')) $('start-meeting-button').onclick = openMeetingDialog;
  if ($('stop-meeting-button')) $('stop-meeting-button').onclick = () => perform('stop-meeting', {});
  const waiting = count("blocked");
  document.title = waiting ? `辦公室（${waiting} 位等你回覆）` : "辦公室";
}

function openMeetingDialog() {
  const dlg = $('meeting-dialog');
  if (!dlg || !data) return;
  const members = data.agents.filter((a) => !isStandalone(a));
  const names = resolvedNames(data);
  $('meeting-topic').value = '';
  $('meeting-error').textContent = '';
  setHtml($('meeting-members'), members.map((a, i) => `<label><input type="checkbox" value="${esc(a.address)}"${i < 4 ? ' checked' : ''}> <b>${esc(names[a.address] || task(a) || a.address)}</b> <span class="tool-tag">${esc(toolOf(a).replace(' Code', ''))}</span> <small style="color:var(--muted)">${esc(a.space_name || '')}</small></label>`).join(''));
  dlg.showModal();
  $('meeting-topic').focus();
}

function showMinutes() {
  const m = data?.meeting;
  if (!m) return;
  document.getElementById('minutes-dialog')?.remove();
  const dialog = document.createElement('dialog'); dialog.id = 'minutes-dialog';
  dialog.style.cssText = 'max-width:480px;width:90%;max-height:85vh;overflow:auto;background:var(--popover);color:var(--foreground);padding:20px;border:1px solid var(--border);border-radius:12px';
  dialog.innerHTML = `<h3>會議紀錄：${esc(m.topic)}</h3><p style="white-space:pre-wrap">${esc(m.summary || '尚無結論摘要')}</p>`
    + (m.actions ?? []).map((a, i) => `<label style="display:block;margin:12px 0"><input type="checkbox" value="${i}" checked> ${esc(a.address)}：${esc(a.task)}</label>`).join('')
    + '<p role="status"></p><button data-send>一鍵派工</button> <button data-file>打開完整紀錄檔</button> <button data-close>關閉</button>';
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.querySelector('[data-file]').onclick = () => perform('open-minutes', { id: m.id });
  dialog.querySelector('[data-send]').onclick = async (e) => {
    e.target.disabled = true;
    const inputs = [...dialog.querySelectorAll('input:checked')];
    try {
      const result = await post('dispatch-minutes', { id: m.id, indices: inputs.map((x) => Number(x.value)) });
      for (const input of inputs) if (result.sent.includes(Number(input.value))) { input.checked = false; input.disabled = true; }
      dialog.querySelector('[role=status]').textContent = result.failed.length ? result.failed.map((x) => x.error).join('、') : '所選待辦已派送';
    } catch (err) { dialog.querySelector('[role=status]').textContent = err.message; }
    finally { e.target.disabled = false; }
  };
  document.body.append(dialog); dialog.showModal();
}

function renderNameLayers(people, { scale, maxX, maxY, lo, names, ui, usage, palettes, feet, hovers, iso = false }) {
  feet.className = 'foot-layer'; hovers.className = 'hover-layer';
  const boxes = iso
    ? isoSceneFootLabels(people, { scale, maxX, maxY, names, walking })
    : sceneFootLabels(people, { scale, maxX, maxY, lo, names, walking });
  setHtml(feet, people.filter(p=>offDesk(p.place[2])&&!walking[p.a.address]).map((p)=>{
    const { a } = p, box = boxes[a.address];
    if (!box) return '';
    const inDesk = iso && !p.meeting && ['blocked', 'done'].includes(a.status);
    return `<div class="foot-tag" data-addr="${esc(a.address)}"${inDesk ? ' data-iso-desk="true"' : ''}${linkedAddress===a.address?' hidden':''} style="left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px">${box.leader?`<i class="foot-leader" style="left:${box.leader.x-box.left}px;top:${box.leader.top-box.top}px;height:${box.leader.height}px;background:${ui.labelBorder}"></i>`:''}<span style="background:${ui.plate};border-color:${ui.labelBorder};color:${ui.text}">${esc(footText(a,names[a.address]))}</span></div>`;
  }).join(''));
  setHtml(hovers, people.map(({ a, place }) => {
    const width = Math.max(0,Math.min(200,maxX-6)), left = Math.max(3,Math.min(place[0]*scale-width/2,maxX-width-3));
    return `<div class="hover-card" data-addr="${esc(a.address)}"${linkedAddress !== a.address ? ' hidden' : ''} style="left:${left}px;top:${Math.max(0,place[1]*scale-44)}px;width:${width}px;border-color:var(--${a.status})"><div>${esc(names[a.address] || task(a) || projectGroupOf(a).label)}（${ARCHETYPES[palettes[a.address]]}）</div><small>${a.status === 'working' ? esc(activeLabelOf(a)) : a.status === 'tired' ? esc(recoveryText(a,usage)) : ''}</small><small>${esc(hoverHintText(a))}</small></div>`;
  }).join(''));
}

function renderRoster(list, P) {
  if (!list.length) {
    return setHtml($("roster"), `<div class="empty"><div>辦公室還沒有人上班</div><div>在 Claude Code、Codex、VS Code、t3code、Orca 或 Herdr 裡開啟任務，同事就會自動坐進來</div></div>`);
  }
  const names = resolvedNames(data), palettes = assignPalettes(list);
  const interns = data.interns ?? {};
  const q = rosterQuery.trim().toLowerCase();
  const filtered = list.filter((a) => {
    if (rosterFilter === 'active' && !['working', 'blocked'].includes(a.status)) return false;
    if (rosterFilter === 'attention' && !['blocked', 'done'].includes(a.status)) return false;
    if (!q) return true;
    const hay = [names[a.address], task(a), a.space_name, a.cwd, a.origin, a.worktree, toolOf(a), a.address].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });
  const sorted = [...filtered].sort((x, y) => (ORDER[x.status] ?? 9) - (ORDER[y.status] ?? 9) || y.seq - x.seq);
  const locations = P.offices > 1 || Object.values(trips).some((step) => step.place);
  const row = (a, groupLabel = null) => {
    const name = names[a.address];
    const subs = interns[a.address] ?? [];
    const outside = !!trips[a.address]?.place;
    const here = outside ? showCourtyard || dualOn() : (!showCourtyard || dualOn()) && officeOf[a.address] === P.floor;
    const whereTip = outside ? "目前在中庭散步" : here ? `目前顯示的 ${officeOf[a.address] + 1}F` : `位於 ${officeOf[a.address] + 1}F（點一下切換樓層）`;
    const where = locations ? `<span class="fl" title="${esc(whereTip)}" style="color:var(--${here ? "foreground" : "dim"})">${outside ? "中庭" : `${officeOf[a.address] + 1}F`}</span>` : "";
    const srcBadge = sourceBadgeText(a);
    const rawTask = task(a) || a.space_name || "";
    const isDup = !!groupLabel && !!rawTask && rawTask.toLowerCase() === String(groupLabel).toLowerCase();
    const tip = [a.space_name, a.worktree ? `worktree: ${a.worktree}` : '', srcBadge ? `來源: ${srcBadge}` : '', a.program?.name ?? a.app ?? "", a.status_msg, "右鍵可取名與派工"].filter(Boolean).join(" · ");
    return `<div class="agent${a.focused ? " focused" : ""}" data-addr="${esc(a.address)}" title="${esc(tip)}">`
      + `<img src="/img/${isIsoStyle(data.style ?? 'modern') ? 'iso/' : ''}head-${palettes[a.address]}.svg" style="width:20px;height:18px;flex:none" alt="">${where}`
      + `<span class="tool-tag">${esc(toolOf(a).replace(' Code', ''))}</span>`
      + (srcBadge ? `<span class="source-tag ext">${esc(srcBadge)}</span>` : '')
      + (a.worktree ? `<span class="wt-tag" title="Worktree：${esc(a.worktree)}">${esc(a.worktree)}</span>` : '')
      + `<div class="who">${name ? `<span class="nm">${esc(name)}</span>` : ""}`
      + `<span class="task${isDup ? " dup" : ""}" style="color:var(--${name ? "muted" : "foreground"})">${esc(isDup ? "—" : rawTask)}</span>`
      + (a.status === 'working' ? `<span class="activity">${esc(activeLabelOf(a))}</span>` : '')
      + (subs.length ? `<span class="subs" title="${esc(subs.map((x) => `${x.type}：${x.text}`).join("\n"))}">子代理 ${subs.length}</span>` : "")
      + `</div><button class="rename" data-rename="${esc(a.address)}" title="取名" aria-label="幫 Agent 取名"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/></svg></button><div class="st" style="color:var(--${a.status}-txt, var(--${a.status}))">${timeMark(a)}<div class="dot" style="background:var(--${a.status})"></div>${STATUS[a.status]?.label ?? a.status}</div></div>`;
  };
  const colors = {};
  for (const a of list) colors[a.space] ??= RUGS[Object.keys(colors).length % RUGS.length];
  const groups = groupRoster(sorted, colors), mode = rosterMode ?? (data.rosterGroup === 'flat' ? 'flat' : 'project');
  const activeCount = list.filter((a) => ['working', 'blocked'].includes(a.status)).length;
  const attnCount = list.filter((a) => ['blocked', 'done'].includes(a.status)).length;
  const tools = `<div class="roster-tools"><input id="roster-search" class="roster-search" type="search" value="${esc(rosterQuery)}" placeholder="搜尋同事、專案或工具…（按 /）" aria-label="搜尋同事"><div class="roster-filters">${[['all', `全部 ${list.length}`], ['active', `運作中 ${activeCount}`], ['attention', `待處理 ${attnCount}`]].map(([v, l]) => `<button type="button" data-roster-filter="${v}" aria-pressed="${rosterFilter === v}">${l}</button>`).join('')}<span class="spacer"></span>${[['project','分組'],['flat','平鋪']].map(([value,label]) => `<button type="button" data-roster-mode="${value}" aria-pressed="${mode === value}"${rosterPending ? ' disabled' : ''}>${label}</button>`).join('')}</div></div>`;
  const header = `<div class="roster-heading"><span>${groups.length} 組 · ${sorted.length}${sorted.length !== list.length ? ` / ${list.length}` : ''} 位</span></div>`;
  const content = !sorted.length ? '<div class="empty">沒有符合篩選條件的同事</div>' : mode === 'flat' ? sorted.map((a) => row(a)).join('') : groups.map((g) => {
    const collapsed = collapsedGroups.has(g.key);
    return `<section class="roster-group"><button type="button" class="group-heading" data-roster-key="${esc(g.key)}" aria-expanded="${!collapsed}" title="${esc(g.label)}"><i style="background:${g.color ?? RUGS[0]}"></i><b>${esc(g.label)}</b>${g.spaceName && g.spaceName !== g.label ? `<small>· ${esc(g.spaceName)}</small>` : ''}<span>${g.agents.length}</span><em>${collapsed ? '▸' : '▾'}</em></button>${collapsed ? '' : g.agents.map((a) => row(a, g.label)).join('')}</section>`;
  }).join('');
  const wasFocused = typeof document !== 'undefined' && document.activeElement?.id === 'roster-search';
  const selStart = wasFocused ? document.activeElement.selectionStart : null;
  setHtml($('roster'), tools + header + content);
  if (wasFocused && $('roster-search')) {
    $('roster-search').focus();
    if (selStart != null && $('roster-search').setSelectionRange) $('roster-search').setSelectionRange(selStart, selStart);
  }
}

// ---------- errands (as main.js's errandTick) ----------

// Every couple of seconds: send errands home when they're over (or the agent got busy), and now
// and then send an idle agent that has rested a while on a new one: a few at a time, a chat only
// with someone working in the same office, one at the cooler and one with the cat per office.
function errandTick() {
  if (!data) return;
  const next = stepErrands({ agents: data.agents, errands, rested, officeOf, now: Date.now() });
  errands = next.errands;
  rested = next.rested;
  if (next.changed) render();
}

function courtyardTrips(list, meeting) {
  const now = Date.now(), result = {};
  courtyardNext = Infinity;
  const talking = new Set((data.talks ?? []).flatMap(({ from, to }) => [from, to]));
  for (const a of list) {
    const trip = errands[a.address];
    if (trip?.kind !== "courtyard" || a.status !== "idle") continue;
    if (meeting?.participants.includes(a.address) || talking.has(a.address)) {
      delete errands[a.address];
      rested[a.address] = now;
      continue;
    }
    const step = courtyardStep(trip.route, now - trip.since);
    if (!step) continue;
    result[a.address] = step;
    courtyardNext = Math.min(courtyardNext, trip.since + step.end);
  }
  return result;
}

async function waterTree(id) {
  try {
    const result = await post("water", { tree: id });
    data.watered = result.watered;
    const current = watering = { id, at: Date.now() };
    render();
    setTimeout(() => { if (watering === current) { watering = null; render(); } }, 2200);
  } catch (e) { showError(e.message); }
}

function renderCourtyard(d, secondary = false) {
  const palettes = assignPalettes(d.agents);
  const get = (id) => $(secondary ? 'dual-' + id : id);
  const s = Math.max(0, Math.min((sceneWidth() - 2) / COURT_W, (stageH - 2) / COURT_H));
  const px = (n) => R(n * s);
  const style = STYLES.find((x) => x.id === d.style) ?? STYLES[0], ui = style.ui;
  const phase = phaseNow(style.id, d.daynight, d.demoHour), art = worldArt(style.id, phase);
  const key = `courtyard-${R(s * 100)}`, scene = $(secondary ? "courtyard-scene" : "scene");
  scene.style.width = `${px(COURT_W)}px`;
  scene.style.height = `${px(COURT_H)}px`;
  if (!scene.firstChild) scene.innerHTML = ['court-back','court-actors','court-interns','court-feet','court-hovers'].map((id) => `<div id="${secondary ? 'dual-' : ''}${id}"></div>`).join('');
  setHtml(get("court-back"), `<img src="/img/${art}/courtyard.svg" style="width:${px(COURT_W)}px;height:${px(COURT_H)}px" alt="中庭">`
    + (phase === "dusk" && seasonalWorld(style.id) ? '<div class="abs" style="inset:0;background:#d96a3426;pointer-events:none"></div>' : "") + zone("點果樹澆水", 8, 8, s, ui));
  const layer = get("court-actors"), present = new Set();
  for (const [x, y, fruit] of ORCHARD) {
    const id = `${x},${y}`, at = d.watered?.[id];
    const wet = watering?.id === id;
    const drops = wet ? `<div class="water-pool" data-at="${watering.at}" style="left:${px(4)}px;top:${px(25)}px;width:${px(16)}px;height:${Math.max(2, px(3))}px"></div>`
      + [4, 11, 18].map((dx, i) => `<div class="water-drop" style="left:${px(dx)}px;top:${px(5 + i * 3)}px;width:${Math.max(2, px(2))}px;height:${Math.max(3, px(4))}px;--fall:${px(18 - i * 3)}px;--p:${500 + i * 130}ms"></div>`).join("")
      + `<div class="zone" style="top:${px(-11)}px;left:${px(-6)}px;${chip(ui)}">澆好水了</div>` : "";
    const el = actor(layer, present, `tree-${id}`, "orchard", px(x - 12), px(y), px(24), px(28),
      `<img src="/img/${art}/orchard-${fruit}.svg" style="width:100%;height:100%" alt="">` + drops, () => waterTree(id));
    el.style.zIndex = String(y + 28);
    el.title = `${FRUIT_NAMES[fruit]}樹 · 點一下澆水\n上次澆水：${Number.isFinite(at) && at > 0 ? new Date(at).toLocaleString("zh-TW") : "尚未澆水"}`;
  }
  sendWalkers(d.agents.flatMap((a) => trips[a.address]?.place ? [{ a, place: trips[a.address].place }] : []), { view: key, net: COURT_NET, pace: STROLL });
  const ilayer = get("court-interns"), iseen = new Set();
  for (const a of d.agents) {
    const place = trips[a.address]?.place;
    if (!place) continue;
    loadSprites(palettes[a.address], false);
    const step = walking[a.address], [x, y, pose] = step?.place ?? place, h = POSE_H[pose] ?? 21;
    const name = resolvedNames(d)[a.address], what = task(a) || projectGroupOf(a).label;
    const hover = `<div class="hover" style="border-color:var(--${a.status})"><div>${esc(name ? `${name} · ${what}` : what)}</div><small>點一下在 Herdr 裡前往</small></div>`;
    const picked = a.focused ? `<div class="ring-pick" style="height:${Math.max(3, R(3 * s))}px"></div><div class="pick">▼</div>` : "";
    const el = actor(layer, present, `ag-${a.address}-${key}`, "char", px(x - 8), px(y), px(16), px(h),
      picked + figure(pose, palettes[a.address], s) + `<div class="label">${hover}</div>`, () => focusAgent(a.address), step?.ms);
    el.dataset.addr = a.address;
    el.style.zIndex = String(R(y + h));
    const subs = d.interns?.[a.address] ?? [];
    subs.slice(0, 4).forEach((sub, i) => {
      const [dx, dy] = [[-19, 0], [19, 0], [-28, 6], [28, 6]][i], ks = s * 0.72;
      const w = R(16 * ks), ih = R(21 * ks), pal = paletteOf(sub.id);
      const fig = sub.status === "blocked" ? flip(internSprite("waveA", pal, ks), internSprite("waveB", pal, ks), w, ih, 600)
        : sub.status === "done" ? internSprite("cheer", pal, ks) : internSprite("stand", pal, ks);
      const el = actor(ilayer, iseen, `in-${sub.id}-${key}`, "intern", px(x + dx - 8 * 0.72), px(y + h - 21 * 0.72 + dy), w, ih, fig, () => sub.kind === "hc" ? perform("peek", { terminal: sub.id }) : focusAgent(a.address), step?.ms);
      el.dataset.addr = sub.kind === "hc" ? sub.id : a.address;
      el.dataset.intern = sub.kind === "hc" ? "true" : "";
      el.title = `子代理（${sub.type}）：${sub.text}\n點一下前往主代理`;
    });
    if (subs.length > 4) actor(ilayer, iseen, `more-${a.address}`, "more", px(x + 30), px(y - 2), 28, 14, `+${subs.length - 4}`);
  }
  prune(layer, present);
  prune(ilayer, iseen);
  renderNameLayers(d.agents.flatMap((a) => trips[a.address]?.place ? [{ a, place:trips[a.address].place }] : []), { scale:s, maxX:COURT_W*s, maxY:COURT_H*s, names:resolvedNames(d), ui, usage:d.usage, palettes, feet:get('court-feet'), hovers:get('court-hovers') });
}

// ---------- loop ----------

function inspectorTarget(address = inspectorAddress) {
  const agent = data?.agents.find((a) => a.address === address);
  if (agent) return { ...agent, name: resolvedNames(data)[address] ?? '', customName: data.names?.[address] ?? '' };
  const child = Object.values(data?.interns ?? {}).flat().find((a) => a.kind === 'hc' && a.id === address);
  return child ? { ...child, address: child.id, name: child.text || child.id, intern: true } : null;
}

function selectInspector(address) {
  if (!inspectorTarget(address)) return;
  inspectorAddress = address; inspectorTab = 'live';
  renderInspector();
}

function shortCwd(cwd) {
  if (!cwd) return '';
  const parts = String(cwd).replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
  return parts.length <= 2 ? parts.join('/') : parts.slice(-2).join('/');
}

function syncPeekModeUi() {
  const feed = $('activity-feed'), raw = $('terminal-peek'), bar = $('peek-toolbar');
  if (feed) feed.hidden = peekMode !== 'summary';
  if (raw) raw.hidden = peekMode !== 'raw';
  if (bar) {
    for (const btn of bar.querySelectorAll?.('[data-peek-mode]') ?? []) {
      btn.setAttribute('aria-pressed', String(btn.dataset.peekMode === peekMode));
    }
  }
}

function renderActivityFeed(lines) {
  const feed = $('activity-feed');
  if (!feed) return;
  const items = parsePeekItems(lines);
  if (!items.length) {
    setHtml(feed, '<div class="feed-empty">目前尚無可顯示的活動紀錄</div>');
    return;
  }
  const atBottom = feed.scrollHeight != null && feed.clientHeight != null
    ? (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 36
    : true;
  const html = items.map((item) => {
    const head = item.kind === 'tool'
      ? `<div class="feed-head"><span class="feed-badge">${esc(item.title)}</span><span>執行動作</span></div>`
      : `<div class="feed-head">${esc(item.kind === 'user' ? '你' : item.kind === 'alert' ? '⚠ 提示' : item.title)}</div>`;
    const body = item.body ? `<div class="feed-body">${esc(item.body)}</div>` : '';
    const details = item.details?.length ? `<div class="feed-details">${esc(item.details.join('\n'))}</div>` : '';
    return `<article class="feed-item kind-${esc(item.kind)}">${head}${body}${details}</article>`;
  }).join('');
  setHtml(feed, html);
  if (atBottom && feed.scrollHeight != null) feed.scrollTop = feed.scrollHeight;
}

const canPeek = () => isWide() && inspectorTab === 'live' && !!inspectorTarget() && !document.hidden;
async function refreshPeek(force = false) {
  if (!canPeek() || !force && (peekBusy || Date.now() - peekAt < 2500)) return;
  const address = inspectorAddress, version = ++peekVersion;
  peekBusy = true; peekAt = Date.now();
  if (force && !lastPeekLines.length) $('peek-status').textContent = '讀取中…';
  try {
    const response = await fetch(`/api/peek?terminal=${encodeURIComponent(address)}`, { headers: { 'x-office-token': sessionToken }, cache: 'no-store' });
    if (!response.ok) throw new Error((await response.text()).slice(0, 150));
    const value = await response.json();
    if (version !== peekVersion || !canPeek() || inspectorAddress !== address) return;
    lastPeekLines = Array.isArray(value.lines) ? value.lines : [];
    $('terminal-peek').textContent = lastPeekLines.join('\n');
    renderActivityFeed(lastPeekLines);
    const cur = inspectorTarget();
    $('peek-status').textContent = data.demo ? '示範資料' : isStandalone(cur) ? '對話紀錄 · 自動更新' : '已同步 · 自動更新';
  } catch (e) {
    if (version === peekVersion && canPeek()) $('peek-status').textContent = `無法讀取：${e.message}`;
  } finally { if (version === peekVersion) peekBusy = false; }
}

function renderInspector() {
  if (!isWide() || !data) { ++peekVersion; peekBusy = false; peekFor = ''; return; }
  if (!inspectorTarget()) inspectorAddress = data.agents.find((a) => ['working', 'blocked'].includes(a.status))?.address ?? data.agents[0]?.address ?? null;
  const agent = inspectorTarget();
  $('inspector-live').hidden = inspectorTab !== 'live';
  $('inspector-timeline').hidden = inspectorTab !== 'history';
  for (const button of $('inspector-tabs').querySelectorAll('[data-inspector-tab]')) button.setAttribute('aria-pressed', String(button.dataset.inspectorTab === inspectorTab));
  const historyList = data.talkHistory ?? [];
  const histTab = $('inspector-history-tab');
  if (histTab) setHtml(histTab, historyList.length ? `對話時間軸<span class="tab-count">${historyList.length}</span>` : '對話時間軸');
  const names = resolvedNames(data);
  const label = (id) => id === 'you' ? '你' : names[id] ?? id ?? '未知';
  setHtml($('inspector-timeline'), historyList.map((entry, i) => `<button type="button" data-inspect-history="${i}"><small>${esc(label(entry.from))} → ${esc(label(entry.to))} · ${esc(agoText(entry.at, Date.now()))}</small><span>${esc(entry.text)}</span></button>`).join('') || '<div class="empty">尚無對話紀錄<small style="color:var(--dim)">跨 Agent 傳話或交代的對話會記錄在這裡</small></div>');
  const srcTag = agent && sourceBadgeText(agent) ? `<span class="source-tag ext">${esc(sourceBadgeText(agent))}</span>` : '';
  const wtTag = agent?.worktree ? `<span class="wt-tag">${esc(agent.worktree)}</span>` : '';
  const stLabel = agent ? (STATUS[agent.status]?.label ?? agent.status) : '';
  setHtml($('inspector-person'), agent ? `<img src="/img/${isIsoStyle(data.style ?? 'modern') ? 'iso/' : ''}head-${assignPalettes(data.agents)[agent.address] ?? paletteOf(agent.address)}.svg" width="24" height="22" alt=""><b>${esc(agent.name || task(agent) || agent.address)}</b><span class="tool-tag">${esc(agent.intern ? agent.type : toolOf(agent).replace(' Code', ''))}</span>${srcTag}${wtTag}<span class="status-pill st-${esc(agent.status)}"><i></i>${esc(stLabel)}</span>` : '<small>目前沒有同事</small>');

  const summary = $('inspector-summary');
  if (summary) {
    if (!agent) {
      summary.hidden = true;
    } else {
      const taskTitle = agent.intern ? (agent.text || agent.name || '子代理任務') : (task(agent) || projectGroupOf(agent).label || '待命中');
      const meta = [];
      meta.push(`<span>${esc(agent.intern ? '子代理' : projectGroupOf(agent).label)}</span>`);
      if (agent.status === 'working') meta.push(`<span>${esc(activeLabelOf(agent))}</span>`);
      else if (agent.status === 'blocked') meta.push('<span>等待終端機確認或回覆</span>');
      else if (agent.status === 'tired' && agent.status_msg) meta.push(`<span>${esc(agent.status_msg)}</span>`);
      if (agent.cwd) meta.push(`<span title="${esc(agent.cwd)}">${esc(shortCwd(agent.cwd))}</span>`);
      const subs = data.interns?.[agent.address] ?? [];
      const subsHtml = subs.length ? `<div class="summary-subs">子代理 ${subs.length} 位：${esc(subs.map((s) => s.text || s.type).slice(0, 3).join('、'))}${subs.length > 3 ? '…' : ''}</div>` : '';
      summary.hidden = false;
      setHtml(summary, `<div class="summary-task">${esc(taskTitle)}</div><div class="summary-meta">${meta.join('')}</div>${subsHtml}`);
    }
  }

  const actions = !agent ? [] : isStandalone(agent)
    ? [...(agent.cwd ? [['open-folder', '開啟資料夾', 'btn-primary']] : []), ['rename', '改名', '']]
    : [['focus', '前往', 'btn-primary'], ['rename', '改名', ''], ['pin', agent.pinned ? '取消釘選' : '釘選', ''], ['interrupt', '喊停', 'btn-danger'], ['kill', '收工', 'btn-danger']];
  setHtml($('inspector-actions'), actions.map(([action, text, cls]) => `<button type="button"${cls ? ` class="${cls}"` : ''} data-inspector-action="${action}">${text}</button>`).join(''));
  const canDispatch = !!agent && !data.demo && canDo(agent, 'dispatch') && !['blocked', 'tired'].includes(agent.status);
  $('inline-send').disabled = inlineBusy || !canDispatch; $('inline-input').disabled = inlineBusy || !canDispatch;
  const hint = $('dispatch-hint');
  if (hint) {
    const reason = !agent ? ''
      : data.demo ? '預覽模式不會操作真的 Agent'
      : !canDo(agent, 'dispatch') ? '外部工具啟動的同事目前僅支援檢視紀錄、改名與開啟資料夾'
      : agent.status === 'blocked' ? '正在等待終端機確認或回覆，請先點上方「前往」處理'
      : agent.status === 'tired' ? '目前額度受限，請稍候再交代工作'
      : '';
    hint.hidden = !reason;
    hint.textContent = reason;
  }
  $('inline-input').placeholder = agent && !canDo(agent, 'dispatch')
    ? '此同事由外部工具啟動，目前支援即時檢視紀錄、改名與開啟資料夾'
    : agent?.status === 'blocked'
      ? '請先點「前往」在終端機回覆或核准'
      : 'Enter 送出 · Shift+Enter 換行';
  if ($('inline-input').dataset.terminal !== inspectorAddress) {
    $('inline-input').dataset.terminal = inspectorAddress; $('inline-input').value = ''; $('inline-status').textContent = '';
  }
  syncPeekModeUi();
  if (!canPeek()) { ++peekVersion; peekBusy = false; peekFor = ''; return; }
  if (peekFor !== inspectorAddress) {
    peekFor = inspectorAddress; lastPeekLines = []; $('terminal-peek').textContent = ''; renderActivityFeed([]);
    void refreshPeek(true);
  }
}

async function inlineDispatch(event) {
  event.preventDefault();
  const agent = inspectorTarget(), input = $('inline-input'), text = input.value?.trim();
  if (!isWide() || inlineBusy || !agent || data.demo || ['blocked', 'tired'].includes(agent.status) || !text) return;
  const address = agent.address;
  inlineBusy = true; $('inline-status').textContent = ''; renderInspector();
  try {
    await post('action/dispatch', { terminal: address, text });
    if (inspectorAddress === address) { input.value = ''; $('inline-status').textContent = '已送出'; void refreshPeek(true); }
  } catch (e) { if (inspectorAddress === address) $('inline-status').textContent = e.message; }
  finally { inlineBusy = false; renderInspector(); }
}

$('dual-toggle').addEventListener('click', () => { if (isWide()) { dualScene = !dualScene; render(); } });
$('inspector-tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('[data-inspector-tab]');
  if (tab && ['live', 'history'].includes(tab.dataset.inspectorTab)) { inspectorTab = tab.dataset.inspectorTab; renderInspector(); }
});
$('peek-toolbar')?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-peek-mode]');
  if (btn && ['summary', 'raw'].includes(btn.dataset.peekMode)) {
    peekMode = btn.dataset.peekMode;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(PEEK_MODE_STORAGE, peekMode); } catch { /* optional */ }
    syncPeekModeUi();
  }
});
$('inspector-actions').addEventListener('click', (event) => {
  const action = event.target.closest('[data-inspector-action]')?.dataset.inspectorAction, agent = inspectorTarget();
  if (!agent) return;
  if (action === 'focus') return focusAgent(agent.address);
  if (action === 'open-folder') return perform('open-folder', { terminal: agent.address });
  if (action === 'pin') return perform('pin', { terminal: agent.address, pinned: !agent.pinned });
  if (['rename','interrupt','kill'].includes(action)) openActionDialog(action, agent);
});
$('inspector-timeline').addEventListener('click', (event) => {
  const row = event.target.closest('[data-inspect-history]');
  const entry = row && data?.talkHistory?.[Number(row.dataset.inspectHistory)];
  const address = entry && [entry.to, entry.from].find((id) => inspectorTarget(id));
  if (address) { selectInspector(address); goTo(address); }
});
$('inline-dispatch').addEventListener('submit', inlineDispatch);
$('inline-input').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey) void inlineDispatch(event); });
setInterval(() => { if (!isSnapshot && !isHidden()) void refreshPeek(); }, 2500);
window.addEventListener('resize', () => { if (data) render(); });

function render() {
  if (!data) return;
  walking = {};
  for (const [k, since] of Object.entries(entering)) if (Date.now() - since >= 300) delete entering[k];
  checkStatusChimes(data.agents);
  if (!data.demo) rosterMode = null;
  // The preview's "floor=2" shows that office once, when the line changes.
  if (data.demoFloor !== demoFloor) { demoFloor = data.demoFloor; if (demoFloor) floor = demoFloor - 1; }
  const list = data.agents;
  const P = plan(data);
  renderHeader(list);
  renderUsage(data.usage);
  renderTabs(list, P);
  document.body?.classList?.toggle?.("usage-open", showUsage);
  const stageCanvas = $("stage-canvas"), usageBoard = $("usage-board"), stageTools = $("stage-tools");
  if (stageCanvas) stageCanvas.hidden = showUsage;
  if (stageTools) stageTools.hidden = showUsage;
  if (usageBoard) usageBoard.hidden = !showUsage;
  if (showUsage) {
    renderUsageBoard(data.usage);
  } else {
    const courtyardOnly = showCourtyard && !dualOn();
    $('courtyard-scene').hidden = !dualOn();
    $('dual-toggle').setAttribute('aria-pressed', String(dualOn()));
    $('dual-toggle').classList.toggle('on', dualOn());
    if ($("scene").dataset.view !== String(courtyardOnly)) {
      $("scene").replaceChildren();
      $("scene").dataset.view = String(courtyardOnly);
    }
    if (courtyardOnly) renderCourtyard(data);
    else renderScene(data, P);
    if (dualOn()) renderCourtyard(data, true);
  }
  renderRoster(list, P);
  renderInspector();
  highlightAgent(linkedAddress);
  if ($("history-drawer").open) renderHistory();
  wakeForWalkers();
}

function showError(text) {
  const el = $("error");
  el.style.display = text ? "block" : "none";
  el.textContent = text ?? "";
}

async function poll() {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (!r.ok) throw new Error(`讀不到辦公室狀態（${(await r.text()).slice(0, 120)}）`);
    data = await r.json();
    showError(null);
    render();
  } catch (e) {
    showError(e instanceof TypeError ? "辦公室伺服器停了。請重新執行啟動指令或從 Herdr 開啟桌面視窗。" : e.message);
  }
}

async function focusAgent(terminal) {
  if (isWide() && terminal) selectInspector(terminal);
  if (!terminal || data?.demo) return;
  const target = targetAgent(terminal);
  if (target && !canDo(target, 'focus')) return;
  try {
    await post("focus", { terminal });
  } catch (e) { showError(e.message); }
}

$("roster").addEventListener("input", (e) => {
  if (e.target?.id === "roster-search") { rosterQuery = e.target.value ?? ""; render(); }
});
$("roster").addEventListener("click", (e) => {
  const filter = e.target.closest('[data-roster-filter]');
  if (filter) { rosterFilter = filter.dataset.rosterFilter; render(); return; }
  const mode = e.target.closest('[data-roster-mode]');
  if (mode) return setRosterMode(mode.dataset.rosterMode);
  const group = e.target.closest('[data-roster-key]');
  if (group) { const key = group.dataset.rosterKey; if (collapsedGroups.has(key)) collapsedGroups.delete(key); else collapsedGroups.add(key); render(); return; }
  const rename = e.target.closest("[data-rename]");
  if (rename) return openActionDialog("rename", targetAgent(rename.dataset.rename));
  const row = e.target.closest(".agent");
  if (row) { focusAgent(row.dataset.addr); goTo(row.dataset.addr); }
});
$("tabs").addEventListener("click", (e) => {
  const toggleWorld = e.target.closest('[data-toggle-world]');
  if (toggleWorld) { worldMenuOpen = !worldMenuOpen; render(); return; }
  const toggleSearch = e.target.closest('[data-toggle-search]');
  if (toggleSearch) {
    rosterToolsOpen = !rosterToolsOpen;
    document.body?.classList?.toggle('roster-tools-open', rosterToolsOpen);
    render();
    if (rosterToolsOpen) $("roster-search")?.focus?.();
    return;
  }
  const world = e.target.closest('[data-style]');
  if (world) { worldMenuOpen = false; return setStyle(world.dataset.style); }
  const tab = e.target.closest(".tab");
  if (tab) {
    worldMenuOpen = false;
    if (tab.dataset.usage) { showUsage = true; showCourtyard = false; }
    else { showUsage = false; showCourtyard = !!tab.dataset.courtyard; if (!showCourtyard) floor = Number(tab.dataset.floor); }
    render();
  }
});
for (const id of ['scene', 'courtyard-scene', 'roster']) {
  $(id).addEventListener('pointerover', (event) => {
    const target = event.target.closest('.agent[data-addr], .char[data-addr]');
    if (target) highlightAgent(target.dataset.addr);
  });
  $(id).addEventListener('pointerout', (event) => {
    const next = event.relatedTarget?.closest('.agent[data-addr], .char[data-addr]');
    highlightAgent(next?.dataset.addr ?? null);
  });
}
$("header-next")?.addEventListener("click", () => {
  const addr = $("header-next")?.dataset?.next;
  if (!addr) return;
  goTo(addr);
  highlightAgent(addr);
  focusAgent(addr);
});
const statusCursor = {};
$("counts").addEventListener("click", (e) => {
  const c = e.target.closest(".count");
  if (!c || !data) return;
  const s = c.dataset.status;
  const matches = data.agents.filter((a) => a.status === s).sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0) || String(a.address).localeCompare(String(b.address)));
  if (!matches.length) return;
  const idx = (statusCursor[s] ?? 0) % matches.length;
  statusCursor[s] = (idx + 1) % matches.length;
  const target = matches[idx];
  goTo(target.address);
  highlightAgent(target.address);
  focusAgent(target.address);
});
const spaceCursor = {};
$("scene").addEventListener("click", (e) => {
  const spaceTag = e.target.closest(".tag[data-space]");
  if (spaceTag && data) {
    const sp = spaceTag.dataset.space;
    const matches = data.agents.filter((a) => a.space === sp).sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || (b.seq ?? 0) - (a.seq ?? 0));
    if (matches.length) {
      const idx = (spaceCursor[sp] ?? 0) % matches.length;
      spaceCursor[sp] = (idx + 1) % matches.length;
      const target = matches[idx];
      goTo(target.address); highlightAgent(target.address); focusAgent(target.address);
    }
    return;
  }
  const seat = e.target.closest("[data-seat]");
  if (seat) return startAt(seatLocations.get(seat.dataset.seat));
  const plate = e.target.closest(".plate[data-addr]");
  if (plate) return focusAgent(plate.dataset.addr);
  const desk = e.target.closest("#your-desk, .iso-desk-name");
  if (desk?.dataset.next) focusAgent(desk.dataset.next);
});

for (const id of ["scene", "courtyard-scene", "roster"]) $(id).addEventListener("contextmenu", (event) => {
  const seat = event.target.closest("[data-seat]");
  if (seat && seatLocations.has(seat.dataset.seat)) return openMenu(event, null, seatLocations.get(seat.dataset.seat));
  const node = event.target.closest("[data-addr]");
  const target = node && targetAgent(node.dataset.addr, node.dataset.intern === "true");
  if (target) return openMenu(event, target);
});
$("context-menu").addEventListener("click", (event) => {
  const choice = event.target.closest("[data-choice]");
  if (choice) chooseMenu(Number(choice.dataset.choice));
});
$("context-menu").addEventListener("keydown", (event) => {
  if (!currentMenu) return;
  if (event.key === "Escape") { event.preventDefault(); closeMenu(); return; }
  if (!currentMenu.items.length) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    currentMenu.index = (currentMenu.index + (event.key === "ArrowDown" ? 1 : -1) + currentMenu.items.length) % currentMenu.items.length;
    renderMenu();
  } else if (event.key === "Enter") { event.preventDefault(); chooseMenu(currentMenu.index); }
});
document.addEventListener("pointerdown", (event) => { if (currentMenu && !$("context-menu").contains(event.target)) closeMenu(); });
$("action-form").addEventListener("submit", submitAction);
$("action-input").addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.shiftKey) submitAction(event); });
$("action-cancel").addEventListener("click", () => $("action-dialog").close());
$("action-dialog").addEventListener("close", () => { actionDialog = null; if (returnFocus?.isConnected) returnFocus.focus(); });
$("history-button").addEventListener("click", () => { renderHistory(); $("history-drawer").showModal(); });
$("history-close").addEventListener("click", () => $("history-drawer").close());
$("sound-toggle")?.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(SOUND_STORAGE, soundEnabled ? '1' : '0'); } catch { /* optional */ }
  updateSoundButton();
  if (soundEnabled) playChime('done');
});
$("help-button")?.addEventListener("click", () => {
  const dlg = $("help-dialog");
  if (dlg) dlg.open ? dlg.close() : dlg.showModal();
});
$("help-close")?.addEventListener("click", () => $("help-dialog")?.close());
$("meeting-cancel")?.addEventListener("click", () => $("meeting-dialog")?.close());
$("meeting-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const topic = $("meeting-topic")?.value?.trim();
  const rounds = Number($("meeting-rounds")?.value ?? 2);
  const members = [...($("meeting-members")?.querySelectorAll?.('input:checked') ?? [])].map((el) => el.value);
  if (!topic) { $("meeting-error").textContent = "請先輸入討論題目"; return; }
  if (members.length < 2) { $("meeting-error").textContent = "請至少選擇 2 位同事參與會議"; return; }
  $("meeting-submit").disabled = true;
  $("meeting-error").textContent = "";
  try {
    await post("start-meeting", { topic, rounds, participants: members });
    $("meeting-dialog").close();
    showError(null);
  } catch (e) { $("meeting-error").textContent = e.message; }
  finally { $("meeting-submit").disabled = false; }
});
document.addEventListener("keydown", (event) => {
  const tag = event.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.ctrlKey || event.metaKey || event.altKey) return;
  if ($("action-dialog")?.open || $("meeting-dialog")?.open) return;
  if (event.key === '/') {
    rosterToolsOpen = true;
    document.body?.classList?.add('roster-tools-open');
    const input = $("roster-search");
    if (input) { event.preventDefault(); input.focus(); }
  } else if (event.key === 'm' || event.key === 'M') {
    $("sound-toggle")?.click();
  } else if (event.key === 'd' || event.key === 'D') {
    if (isWide()) { dualScene = !dualScene; render(); }
  } else if (event.key === 'b' || event.key === 'B') {
    const next = data && nextInQueue(data.agents);
    if (next) { goTo(next.address); focusAgent(next.address); }
  } else if (event.key === '?') {
    const dlg = $("help-dialog");
    if (dlg) dlg.open ? dlg.close() : dlg.showModal();
  } else if (/^[1-5]$/.test(event.key)) {
    const style = STYLES[Number(event.key) - 1];
    if (style) void setStyle(style.id);
  }
});
$("history-list").addEventListener("click", (event) => {
  const row = event.target.closest("[data-history]");
  if (!row) return;
  const entry = data?.talkHistory?.[Number(row.dataset.history)];
  if (!entry) return;
  const target = [entry.to, entry.from].find((address) => data.agents.some((a) => a.address === address));
  if (!target) return showError("這則對話的 Agent 已經收工了");
  $("history-drawer").close();
  goTo(target);
  focusAgent(target);
});

new ResizeObserver(([entry]) => {
  const w = Math.floor(entry.contentRect.width) - 2, h = Math.floor(entry.contentRect.height) - 2;
  if (w !== stageW || h !== stageH) { stageW = w; stageH = h; render(); }
}).observe($("stage"));

const isSnapshot = typeof location === "object" && /(?:^\?|&)snapshot=1(?:&|$)/.test(location.search ?? "");
const isHidden = () => typeof document !== "undefined" && !!document.hidden;

// ---------- On-Demand Procedural 2.5D Office Canvas Ambient Renderer (Web window only) ----------
// Renders ONLY while the standalone Web window is open & visible; immediately sleeps at 0fps when
// hidden/minimized and adapts frame rate (~20fps when active, ~5fps when everyone is idle).
const ambientState = { iso: true, phase: "day", rug0: RUGS[0], rug1: RUGS[1], working: 0, rect: null };
let ambientRaf = 0, ambientLastPaint = 0, ambientOff = null;

function ambientPalette(phase) {
  if (phase === "night") {
    return {
      skyTop: "#132038", skyBot: "#24395e", sun: "#7aa2d4", wallL: "#233145", wallR: "#1d293b",
      mullion: "#0e1624", treeA: "#24423a", treeSun: "#3a5c54", floor: "#283446", wood: "#333f50",
      desk: "#56687f", glass: "#2b425c", hazeTop: "rgba(15,25,40,0.44)", hazeBot: "rgba(12,20,32,0.68)",
    };
  }
  if (phase === "dusk") {
    return {
      skyTop: "#6d78aa", skyBot: "#f2ac72", sun: "#ffd88a", wallL: "#9daac0", wallR: "#8c99b0",
      mullion: "#3a4559", treeA: "#6b885b", treeSun: "#e29e56", floor: "#cbbeb0", wood: "#bda891",
      desk: "#dde4ec", glass: "#869eb5", hazeTop: "rgba(36,49,68,0.34)", hazeBot: "rgba(23,34,49,0.62)",
    };
  }
  return {
    skyTop: "#b8d6eb", skyBot: "#f6e0ba", sun: "#fff1be", wallL: "#bac8d8", wallR: "#aebecd",
    mullion: "#45556b", treeA: "#7ea86e", treeSun: "#e3bf6a", floor: "#ddd7cd", wood: "#d2c0a8",
    desk: "#f0f4f8", glass: "#9cb5c9", hazeTop: "rgba(37,54,74,0.30)", hazeBot: "rgba(26,40,56,0.58)",
  };
}

function drawPoly(ctx, pts, fill, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawLine(ctx, x1, y1, x2, y2, stroke, width, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function paintAmbientOffice(now = 0) {
  const canvas = $("ambient-canvas");
  const bgEl = $("ambient-backdrop");
  if (!canvas || !bgEl) return;
  const ctx = canvas.getContext?.("2d");
  if (!ctx || !ambientState.iso) { bgEl.classList?.remove?.("live-canvas"); return; }
  const vw = Math.max(320, Math.round(window.innerWidth || 520));
  const vh = Math.max(320, Math.round(window.innerHeight || 820));
  // Render at crisp half-resolution canvas (~260-640px) since it is soft frosted glass — ultra low GPU/CPU cost.
  const cw = Math.min(640, Math.max(320, Math.round(vw * 0.55)));
  const ch = Math.min(640, Math.max(240, Math.round(vh * 0.55)));
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  if (!ambientOff && typeof document.createElement === "function") ambientOff = document.createElement("canvas");
  const octx = ambientOff?.getContext?.("2d");
  if (!octx) return;

  const ow = 400, oh = Math.max(260, Math.round(400 * vh / vw));
  if (ambientOff.width !== ow || ambientOff.height !== oh) { ambientOff.width = ow; ambientOff.height = oh; }

  const c = ambientPalette(ambientState.phase);
  const t = isSnapshot ? 0 : now * 0.001;
  const sway = Math.sin(t * 0.7) * 2.4;
  const sunBreath = 0.78 + Math.sin(t * 0.55) * 0.08;
  const narrow = vw < 960;
  const rect = ambientState.rect;
  const topH = narrow && rect && rect.top > 20 ? Math.min(oh * 0.45, rect.top * ow / vw) : oh * 0.38;
  const botY = narrow && rect && rect.bottom > 40 ? Math.min(oh - 40, rect.bottom * ow / vw) : oh * 0.38;

  // ---- 1. Base Floor & Walls ----
  octx.fillStyle = c.floor;
  octx.fillRect(0, 0, ow, oh);

  // Upper office continuation (windows, diagonal mullions, living sunbeams, gallery frames, glass doors)
  const ty = topH;
  octx.fillStyle = c.wallL;
  octx.fillRect(0, 0, 214, ty + 8);
  octx.fillStyle = c.wallR;
  octx.fillRect(214, 0, ow - 214, ty + 8);
  drawPoly(octx, [[0, 0], [ow, 0], [ow, 22], [214, 8], [0, 28]], c.mullion, 0.24);

  const skyGrad = octx.createLinearGradient(0, 0, 0, ty);
  skyGrad.addColorStop(0, c.skyTop);
  skyGrad.addColorStop(1, c.skyBot);
  // Left window 1 (x=0..108 aligned with wall.svg)
  drawPoly(octx, [[0, Math.max(12, ty - 122)], [108, Math.max(0, ty - 166)], [108, ty], [0, ty]], skyGrad, 0.96);
  const sunR = octx.createRadialGradient(84 + sway * 0.6, ty * 0.54, 4, 84, ty * 0.54, 64);
  sunR.addColorStop(0, c.sun);
  sunR.addColorStop(1, "rgba(255,255,255,0)");
  octx.save(); octx.globalAlpha = sunBreath; octx.fillStyle = sunR; octx.fillRect(0, 0, 200, ty); octx.restore();
  drawPoly(octx, [[0, ty], [24 + sway * 0.4, ty - 34], [54 + sway * 0.5, ty - 28], [84 + sway * 0.6, ty - 48], [108, ty - 38], [108, ty]], c.treeA, 0.78);
  drawPoly(octx, [[52, ty], [78 + sway * 0.7, ty - 38], [108, ty - 30], [108, ty]], c.treeSun, 0.84);
  drawLine(octx, 0, Math.max(12, ty - 122), 108, Math.max(0, ty - 166), c.mullion, 5, 0.66);
  drawLine(octx, 36, Math.max(6, ty - 137), 36, ty, c.mullion, 4.5, 0.66);
  drawLine(octx, 72, Math.max(2, ty - 151), 72, ty, c.mullion, 4.5, 0.66);
  drawLine(octx, 108, Math.max(0, ty - 166), 108, ty, c.mullion, 5, 0.70);

  // Upper window 2 (x=122..206)
  drawPoly(octx, [[122, Math.max(0, ty - 170)], [206, 0], [206, ty], [122, ty]], skyGrad, 0.92);
  drawPoly(octx, [[122, ty], [156 + sway * 0.4, ty - 36], [186 + sway * 0.5, ty - 30], [206, ty - 38], [206, ty]], c.treeSun, 0.72);
  drawLine(octx, 122, Math.max(0, ty - 170), 122, ty, c.mullion, 4.5, 0.62);
  drawLine(octx, 164, 0, 164, ty, c.mullion, 4.2, 0.62);
  drawLine(octx, 206, 0, 206, ty, c.mullion, 4.6, 0.64);

  // Framed gallery prints on upper right wall (x=242..298)
  drawPoly(octx, [[242, ty - 74], [268, ty - 62], [268, ty - 4], [242, ty - 16]], "#f8fafc", 0.56);
  drawPoly(octx, [[246, ty - 62], [264, ty - 53], [264, ty - 12], [246, ty - 21]], "#89b8d9", 0.62);
  drawPoly(octx, [[274, ty - 58], [298, ty - 46], [298, ty], [274, ty - 8]], "#f8fafc", 0.54);
  drawPoly(octx, [[278, ty - 42], [294, ty - 34], [294, ty - 14], [278, ty - 22]], "#e89a54", 0.64);

  // Right glass partition doors (x=304..400)
  drawPoly(octx, [[304, Math.max(8, ty - 162)], [400, Math.max(20, ty - 114)], [400, ty], [304, ty]], c.glass, 0.76);
  drawPoly(octx, [[312, Math.max(14, ty - 154)], [332, Math.max(24, ty - 144)], [320, ty], [306, ty]], "#ffffff", 0.24);
  drawLine(octx, 304, Math.max(8, ty - 162), 400, Math.max(20, ty - 114), c.mullion, 4.8, 0.64);
  drawLine(octx, 304, Math.max(8, ty - 162), 304, ty, c.mullion, 4.6, 0.64);
  drawLine(octx, 336, Math.max(12, ty - 146), 336, ty, c.mullion, 4.2, 0.62);
  drawLine(octx, 368, Math.max(16, ty - 130), 368, ty, c.mullion, 4.2, 0.62);

  // Drifting warm sunlit dust motes in upper window rays
  for (let i = 0; i < 6; i++) {
    const mx = ((i * 61 + t * (5 + (i % 3) * 2)) % 210) + 12;
    const my = ((i * 29 + Math.sin(t * 0.9 + i) * 14) % Math.max(30, ty - 16)) + 8;
    octx.save();
    octx.globalAlpha = 0.28 + Math.sin(t * 1.4 + i * 2) * 0.14;
    octx.fillStyle = c.sun;
    octx.beginPath();
    octx.arc(mx, my, 2.2 + (i % 2), 0, Math.PI * 2);
    octx.fill();
    octx.restore();
  }

  // ---- 2. Lower Office Floor Continuation (Live Project Rugs + Desks + Warm Oak Planks) ----
  const by = botY;
  const bh = oh - by;
  drawPoly(octx, [[210, by], [ow, by], [ow, oh], [120, oh]], c.wood, 0.72);
  drawLine(octx, 0, by + 90, ow, by + 290, c.mullion, 2, 0.18);
  drawLine(octx, ow, by + 40, 0, by + 240, c.mullion, 2, 0.18);
  drawLine(octx, ow, by + 160, 0, by + 360, c.mullion, 2, 0.18);

  // Left & Center isometric rugs dynamically using LIVE workspace rug colors (softened for balanced roster legibility).
  drawPoly(octx, [[78, by - 18], [188, by + 36], [74, by + 98], [-22, by + 48]], ambientState.rug0, 0.62);
  drawPoly(octx, [[20, by + 16], [116, by - 32], [162, by - 8], [66, by + 40]], c.desk, 0.48);
  drawPoly(octx, [[196, by + 12], [296, by + 62], [204, by + 116], [108, by + 68]], ambientState.rug1, 0.60);
  drawPoly(octx, [[148, by + 26], [240, by - 20], [282, by + 2], [190, by + 48]], c.desk, 0.46);

  // Deeper foreground continuation rows so tall sidebars stay rich down to the bottom
  if (bh > 120) {
    drawPoly(octx, [[18, by + 175], [142, by + 113], [226, by + 155], [102, by + 217]], ambientState.rug0, 0.44);
    drawPoly(octx, [[48, by + 162], [146, by + 113], [196, by + 138], [98, by + 187]], c.desk, 0.38);
    drawPoly(octx, [[228, by + 230], [348, by + 170], [416, by + 204], [296, by + 264]], ambientState.rug1, 0.42);
    drawPoly(octx, [[254, by + 218], [352, by + 169], [398, by + 192], [300, by + 241]], c.desk, 0.38);
  }

  // Subtle living monitor-code ambient shimmer when agents are actively coding
  if (ambientState.working > 0) {
    const pulse = 0.12 + Math.sin(t * 2.1) * 0.05;
    const mg = octx.createRadialGradient(140, by + 44, 6, 140, by + 44, 90);
    mg.addColorStop(0, `rgba(56, 189, 248, ${pulse.toFixed(3)})`);
    mg.addColorStop(1, "rgba(56, 189, 248, 0)");
    octx.fillStyle = mg;
    octx.fillRect(0, by, ow, bh);
  }

  // ---- 3. Blit with ultra-light multi-tap bilinear frosted blur (zero ctx.filter GPU/Skia stall!) ----
  if (!ambientOff._blur && typeof document.createElement === "function") ambientOff._blur = document.createElement("canvas");
  const blurBuf = ambientOff._blur;
  const bctx = blurBuf?.getContext?.("2d");
  const bw = 96, bhSmall = Math.max(64, Math.round(96 * oh / ow));
  if (blurBuf && bctx) {
    if (blurBuf.width !== bw || blurBuf.height !== bhSmall) { blurBuf.width = bw; blurBuf.height = bhSmall; }
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = "high";
    bctx.clearRect(0, 0, bw, bhSmall);
    bctx.drawImage(ambientOff, 0, 0, bw, bhSmall);
  }
  ctx.save();
  ctx.clearRect(0, 0, cw, ch);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const src = bctx ? blurBuf : ambientOff;
  ctx.globalAlpha = 1;
  ctx.drawImage(src, -6, -6, cw + 12, ch + 12);
  ctx.globalAlpha = 0.28;
  ctx.drawImage(src, -12, -4, cw + 18, ch + 12);
  ctx.drawImage(src, 0, -10, cw + 12, ch + 18);
  ctx.globalAlpha = 1;
  const glaze = ctx.createLinearGradient(0, 0, 0, ch);
  glaze.addColorStop(0, c.hazeTop);
  glaze.addColorStop(0.52, c.hazeTop);
  glaze.addColorStop(1, c.hazeBot);
  ctx.fillStyle = glaze;
  ctx.fillRect(0, 0, cw, ch);
  ctx.restore();
  bgEl.classList?.add?.("live-canvas");
}

function tickAmbient(now) {
  ambientRaf = 0;
  if (isSnapshot || isHidden() || !ambientState.iso) return;
  const interval = ambientState.working > 0 ? 50 : 200; // ~20fps active, ~5fps idle
  if (now - ambientLastPaint >= interval) {
    ambientLastPaint = now;
    paintAmbientOffice(now);
  }
  ambientRaf = requestAnimationFrame(tickAmbient);
}

function updateAmbientCanvas(next) {
  Object.assign(ambientState, next);
  if (typeof requestAnimationFrame !== "function") return;
  if (!ambientState.iso) {
    if (ambientRaf) { cancelAnimationFrame(ambientRaf); ambientRaf = 0; }
    $("ambient-backdrop")?.classList?.remove?.("live-canvas");
    return;
  }
  paintAmbientOffice(performance?.now?.() ?? 0);
  if (!isSnapshot && !isHidden() && !ambientRaf) ambientRaf = requestAnimationFrame(tickAmbient);
}

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("visibilitychange", () => {
    const hidden = isHidden();
    document.body?.classList?.toggle?.("is-hidden", hidden);
    if (hidden) {
      if (ambientRaf) { cancelAnimationFrame(ambientRaf); ambientRaf = 0; }
    } else if (!isSnapshot) {
      if (pollTimer !== null) void poll();
      else render();
      if (ambientState.iso) {
        ambientLastPaint = 0;
        paintAmbientOffice(performance?.now?.() ?? 0);
        if (!ambientRaf && typeof requestAnimationFrame === "function") ambientRaf = requestAnimationFrame(tickAmbient);
      }
    }
  });
}

if (!isSnapshot) {
  setInterval(() => { if (!isHidden()) errandTick(); }, 2000);
  // The wall clock, and the sky when the hour turns.
  let flagSig = "";
  setInterval(() => {
    if (isHidden()) return;
    const c = clockText();
    const sig = badgeSignature(data?.agents ?? [], Date.now());
    if (c !== clock || sig !== flagSig) { clock = c; flagSig = sig; render(); }
  }, 10000);
}

// Stream first; a failed/unsupported EventSource uses the same polling recovery path.
let events = null, pollTimer = null;
function startPolling() {
  if (pollTimer !== null) return;
  events?.close();
  events = null;
  poll();
  let lastKeep = 0;
  pollTimer = setInterval(() => {
    if (!isHidden()) return void poll();
    // Hidden: skip heavy polling but keep the server's idle timer alive.
    if (Date.now() - lastKeep > 30000) { lastKeep = Date.now(); fetch("/api/ping").catch(() => {}); }
  }, 1500);
}
function connectEvents() {
  if (isSnapshot) {
    document.body?.classList?.add("snapshot");
    const st = $("stage");
    const rect = st?.getBoundingClientRect?.();
    if (rect && rect.width > 40 && rect.height > 40) {
      const cs = typeof getComputedStyle === "function" ? getComputedStyle(st) : null;
      const px = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
      const py = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0;
      stageW = Math.floor(rect.width - px) - 2;
      stageH = Math.floor(rect.height - py) - 2;
    }
    const raf = () => new Promise((ok) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(ok) : setTimeout(ok, 16)));
    const waitImg = (img) => new Promise((ok) => {
      const fin = () => (img.decode?.().catch(() => {}) ?? Promise.resolve()).finally(ok);
      if (img.complete && img.naturalWidth > 0) return fin();
      img.addEventListener?.("load", fin, { once: true });
      img.addEventListener?.("error", ok, { once: true });
    });
    const waitVisible = () => Promise.all(
      [...(document.images ?? [])]
        .filter((img) => img.offsetParent !== null || img.closest?.("#scene"))
        .map(waitImg),
    );
    return poll()
      .then(raf).then(raf)
      .then(waitVisible)
      .then(raf).then(raf)
      .then(waitVisible)
      .then(() => new Promise((ok) => setTimeout(ok, 400)))
      .then(raf).then(raf)
      .then(() => fetch("/api/ping").catch(() => {}));
  }
  if (typeof EventSource === "undefined") return startPolling();
  try {
    events = new EventSource("/api/events");
    events.onmessage = (event) => {
      try { data = JSON.parse(event.data); showError(null); render(); }
      catch { startPolling(); }
    };
    events.onerror = startPolling;
  } catch { startPolling(); }
}
connectEvents();
