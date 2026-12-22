// The office's pure logic: scene geometry, where each agent goes, which layout fits, and
// text formatting. No Herdr or GPUI imports, so tests run it with plain node (tests/).

// Scene units: each art piece is 200 wide; everything scales to fit the stage.
export const SCENE_W = 200, WALL_H = 48, LOUNGE_H = 132, FILL_H = 76;
// An open-plan floor of islands (pods): four seats each, two backs to us (south side, their
// screens toward us) and two facing us from behind their monitors (north side). Two pods a row.
export const POD_W = 96, POD_H = 84, PODS_PER_ROW = 2, SEATS_PER_POD = 4;
export const POD_X = [3, 101];
export const SEAT_X = [26, 70]; // pod-local middle of the left and right seat
// Where new agents come in: the glass door in the middle of the wall.
export const DOOR = [100, 26];
// Room under the last row of pods, so its nameplates are not cut off.
export const DESK_PAD = 8;
// Spots in the lower room, relative to its top left: [x of the middle, y of the sprite's top, pose].
export const LOUNGE_SPOTS = [
  [42, 34, "sofa"], [70, 34, "sofa"], [98, 34, "sofa"],
  [42, 84, "back"], [70, 84, "back"], [98, 84, "back"],
  [18, 58, "stand"], [124, 62, "stand"], [124, 96, "stand"],
];
// The queues at your desk: waiting agents on the left, finished ones on the right.
export const QUEUE_X = { blocked: 157, done: 184 };
export const QUEUE_Y = [34, 65, 96];
export const RACK = { x: 16, y: 11, w: 11, h: 16, ledX: 24, ledY: 14 };
export function rackStatus(agents) {
  const blocked = agents.filter((a) => a.status === 'blocked').length;
  const tired = agents.filter((a) => a.status === 'tired').length;
  return { alert: blocked + tired > 0, blocked, tired, color: blocked + tired ? '#f16d65' : '#79c99a',
    text: blocked + tired ? `${blocked} 位需要處理 · ${tired} 位額度耗盡` : '全員正常運作' };
}
// Pixel-sized signs keep readable text while the scene itself scales. Offset the two
// queue heads vertically, and clamp each sign to the lounge's right edge.
export function queueLabel(status, place, lo, scale) {
  if (!['blocked', 'done'].includes(status) || !['wave', 'cheer'].includes(place[2])) return null;
  const width = status === 'blocked' ? 80 : 70, center = place[0] * scale;
  const x = Math.max(lo.x * scale + 4, Math.min(center - width / 2, (lo.x + SCENE_W) * scale - width - 4));
  return { show: place[1] === lo.y + QUEUE_Y[0], top: status === 'blocked' ? -20 : -38, x, width };
}

const ACTIVITIES = {
  cmd: { kind: 'cmd', label: '執行指令', bg: '#21170e', colors: ['#ffbd69', '#e59b46', '#ffe0a3', '#d68135', '#f6cc86', '#ffa657', '#ffd6a0', '#d6b17b'] },
  read: { kind: 'read', label: '檢索分析', bg: '#0c2029', colors: ['#69d4ed', '#8be3ff', '#4299b9', '#c1f3ff', '#67b7ce', '#8cd9e9', '#42b5ce', '#caeef6'] },
  plan: { kind: 'plan', label: '架構規劃', bg: '#21162f', colors: ['#c6a0f6', '#a883dc', '#e1c6ff', '#926bc1', '#d7b7ee', '#bf9aef', '#eacfff', '#b28bcf'] },
  code: { kind: 'code', label: '撰寫程式', bg: '#0d1d24', colors: ['#7ee7b5', '#79c0ff', '#9ddcc9', '#58bfae', '#c9e9df', '#79c0ff', '#7ee7b5', '#b9d8e7'] },
};
export function inferActivity(agent) {
  const text = [agent.title, agent.tab_name, agent.status_msg].filter(Boolean).join(' ');
  const kind = /test|build|bash|run|npm|git|ci|check|驗證|測試/i.test(text) ? 'cmd'
    : /read|search|grep|find|review|inspect|盤點|檢查|審核/i.test(text) ? 'read'
    : /plan|design|spec|roadmap|規劃|架構/i.test(text) ? 'plan' : 'code';
  return { ...ACTIVITIES[kind], colors: [...ACTIVITIES[kind].colors] };
}
// The meeting room (only while a meeting runs): seats north (facing us) and south (backs to us).
export const MEET_H = 64;
export const MEET_SEATS = [[64, 5, "sofa"], [100, 5, "sofa"], [136, 5, "sofa"], [64, 32, "back"], [100, 32, "back"], [136, 32, "back"]];
// How long a message keeps its sender standing by the receiver.
export const TALK_MS = 10000;
export const TOOL_NAMES = { "claude-code": "Claude Code", claude: "Claude Code", codex: "Codex", antigravity: "agy", agy: "agy" };
export const toolOf = (a) => TOOL_NAMES[a.app] ?? TOOL_NAMES[a.program?.key] ?? a.program?.name ?? a.app ?? "Agent";
export const meetingOn = (m) => !!m && (m.status === "running" || m.status === "summarizing") && Date.now() - (m.updated_at ?? 0) < 40 * 60000;
export const POSE_H = { stand: 21, standBack: 21, wave: 21, waveA: 21, waveB: 21, cheer: 21, sofa: 19, back: 16, type: 16, typeA: 16, typeB: 16, typeFront: 16, slumpFront: 16, slumpBack: 16 };
// Seen walking toward us, away, or sideways; the 2.5D cast is drawn at an angle, so its back view
// has a side too. Each is two frames, A and B.
export const WALK_FACES = ["", "Up", "Left", "Right"], ISO_WALK_FACES = ["", "Left", "Right", "UpLeft", "UpRight"];
for (const face of new Set([...WALK_FACES, ...ISO_WALK_FACES])) for (const frame of ["", "A", "B"]) POSE_H[`walk${face}${frame}`] = 21;
export const PALETTES = 12;
export const DOCKS = [
  { id: 'left', label: '左' },
  { id: 'right', label: '右' },
  { id: 'top', label: '上' },
  { id: 'bottom', label: '下' },
];

function findPanelHost(node) {
  if (!node || typeof node !== 'object' || !Array.isArray(node.children)) return null;
  const hasMain = node.children.some((c) => c?.id === 'main');
  const hasPanel = node.children.some((c) => c?.id === 'panel');
  if (hasMain && hasPanel) return node;
  for (const child of node.children) {
    const found = findPanelHost(child);
    if (found) return found;
  }
  return null;
}

export function detectPanelDock(tree) {
  const host = findPanelHost(tree);
  if (!host) return 'right';
  const mainIdx = host.children.findIndex((c) => c?.id === 'main');
  const panelIdx = host.children.findIndex((c) => c?.id === 'panel');
  const before = panelIdx < mainIdx;
  if (host.type === 'column') return before ? 'top' : 'bottom';
  return before ? 'left' : 'right';
}

export function repositionPanelLayout(tree, dock) {
  if (!tree || typeof tree !== 'object' || !DOCKS.some((d) => d.id === dock)) return null;
  const next = JSON.parse(JSON.stringify(tree));
  const host = findPanelHost(next);
  if (!host) return null;
  const panelIdx = host.children.findIndex((c) => c?.id === 'panel');
  const [panel] = host.children.splice(panelIdx, 1);
  const mainIdx = host.children.findIndex((c) => c?.id === 'main');
  const vertical = dock === 'top' || dock === 'bottom';
  const before = dock === 'left' || dock === 'top';
  host.type = vertical ? 'column' : 'row';
  panel.size = { px: vertical ? 360 : 400 };
  panel.min = vertical ? 240 : 280;
  panel.max = vertical ? 720 : 900;
  panel.hidden = false;
  host.children.splice(before ? mainIdx : mainIdx + 1, 0, panel);
  return next;
}

export const ARCHETYPES = ['耳機積木偶', '毛球帽偶', '貓耳積木偶', '鴨舌帽偶', '嫩芽積木偶', '貝雷帽偶', '兜帽駭客偶', '護目鏡偶', '小皇冠偶', '蝴蝶結偶', '光環積木偶', '雙丸子偶'];
export const INTERN_ARCHETYPES = ['轉生史萊姆', '栗子毛球精', '黑魔導法師', '暖爐火惡魔', '閃電雷氣鼠', '紫影壞壞鬼', '粉紅星噗噗', '楓葉菇菇精', '假面無臉靈', '森林灰毛怪', '九尾小靈狐', '金角小神龍'];
export const DEFAULT_NAMES = [
  '小羅', '小新', '阿明', '小安', '小宇', '小晴', '阿哲', '小可',
  '小諾', '小麥', '阿凱', '小夏', '小悠', '小齊', '小禾', '小森',
  '小嵐', '小辰', '小希', '阿樂', '小柚', '小楓', '小豆', '小杉',
];

// Assign a stable, short default nickname (e.g. 小羅, 小新) to every unnamed agent without
// colliding inside the same office; explicit user-set names always take precedence.
export function assignDefaultNames(list, customNames = {}) {
  const out = { ...customNames };
  const used = new Set(Object.values(out).filter(Boolean));
  const ordered = [...(list ?? [])].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || String(a.address).localeCompare(String(b.address)));
  for (const a of ordered) {
    if (!a?.address || out[a.address]) continue;
    let h = 2166136261;
    for (const c of String(a.address)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    const start = (h >>> 0) % DEFAULT_NAMES.length;
    let chosen = null;
    for (let i = 0; i < DEFAULT_NAMES.length; i++) {
      const cand = DEFAULT_NAMES[(start + i) % DEFAULT_NAMES.length];
      if (!used.has(cand)) { chosen = cand; break; }
    }
    if (!chosen) {
      const base = DEFAULT_NAMES[start];
      let n = 2;
      while (used.has(`${base}${n}`)) n++;
      chosen = `${base}${n}`;
    }
    out[a.address] = chosen;
    used.add(chosen);
  }
  return out;
}
export function footLabelBox({ place, poseH, scale, minX, maxX, width = 62 }) {
  const cx = place[0] * scale;
  return { left: Math.max(minX + 3, Math.min(cx - width / 2, maxX - width - 3)), top: Math.round((place[1] + poseH) * scale) + 1, width };
}

export function footLabelWidth(text, maxWidth = 58) {
  const measured = [...String(text ?? '')].reduce((n, ch) => n + (/[^\x00-\x7f]/u.test(ch) ? 9.6 : 5.6), 12);
  return Math.max(0, Math.min(maxWidth, Math.max(24, measured)));
}

export function layoutFootLabels(items, { maxY = Infinity, tagH = 16, gapX = 3, gapY = 2, obstacles = [] } = {}) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  const rows = items.map((a) => ({ ...a, minX:a.minX ?? 0, maxX:a.maxX ?? Infinity, minY:a.minY ?? 0,
    cx:Math.round(a.place[0]*a.scale), anchorTop:Math.round((a.place[1]+a.poseH)*a.scale)+1, headTop:Math.round(a.place[1]*a.scale),
    width:Math.max(0,Math.min(footLabelWidth(a.text), (a.maxX ?? Infinity)-(a.minX ?? 0)-6)) }))
    .sort((a,b)=>a.anchorTop-b.anchorTop||a.cx-b.cx||String(a.key).localeCompare(String(b.key)));
  const boxes = [], result = [];
  const fixed = obstacles.map((r)=>({left:r.left ?? r.x, top:r.top ?? r.y, width:r.width ?? r.w, height:r.height ?? r.h}));
  const area = (a,b,gx=0,gy=0) => Math.max(0,Math.min(a.left+a.width+gx,b.left+b.width)-Math.max(a.left-gx,b.left))
    * Math.max(0,Math.min(a.top+a.height+gy,b.top+b.height)-Math.max(a.top-gy,b.top));
  for (const a of rows) {
    const minY=a.minY+2, bottom=maxY-tagH-2;
    const left = (x) => clamp(x,a.minX+3,a.maxX-a.width-3);
    const bodyArea = (box) => rows.reduce((n,b)=> b===a ? n : n+area(box,{left:b.cx-8*b.scale,top:b.headTop,width:16*b.scale,height:b.poseH*b.scale}),0);
    const candidates = [];
    const add = (top,tier,offsets) => {
      if(top<minY||top>bottom) return;
      const base=left(a.cx-a.width/2);
      for(const dx of offsets) {
        const x=left(base+dx);
        if(Math.abs(x+a.width/2-a.cx)>20 && Math.abs(base+a.width/2-a.cx)<=20)continue;
        candidates.push({left:x,top,width:a.width,height:tagH,tier});
      }
    };
    add(a.anchorTop,0,[0,-4,4,-8,8,-12,12,-16,16]);
    add(a.anchorTop+tagH+gapY,1,[0,-6,6,-12,12,-18,18]);
    if(!a.hasTopSign)add(a.headTop-tagH-2,2,[0,-6,6,-12,12]);
    add(a.anchorTop+2*(tagH+gapY),3,[0,-6,6,-12,12,-18,18]);
    const collision = (box) => [...boxes,...fixed].reduce((n,r)=>n+area(box,r,gapX,gapY),0);
    let chosen=candidates.find((box)=>!collision(box)&&!bodyArea(box));
    if(!chosen) chosen=candidates.filter((box)=>!collision(box)).sort((x,y)=>bodyArea(x)-bodyArea(y)||x.tier-y.tier)[0];
    // When all near-anchor tiers are occupied, search remaining bounded gaps before
    // accepting overlap. This keeps six long queue names readable in a narrow zone.
    if(!chosen) {
      const ceiling=Number.isFinite(bottom)?bottom:Math.max(a.anchorTop+4*(tagH+gapY),...boxes.map(b=>b.top+b.height+tagH+gapY));
      const ys=new Set([minY,...boxes.flatMap(b=>[b.top-tagH-gapY,b.top+b.height+gapY])]);
      for(let y=minY;y<=ceiling;y+=tagH+gapY)ys.add(y);
      for(const y of [...ys].filter(y=>y>=minY&&y<=ceiling).sort((x,y)=>Math.abs(x-a.anchorTop)-Math.abs(y-a.anchorTop))) {
        add(y,3,[0,-6,6,-12,12,-18,18]);
        chosen=candidates.find(box=>!collision(box)&&!bodyArea(box)) ?? candidates.find(box=>!collision(box));
        if(chosen)break;
      }
    }
    if(!chosen) chosen=candidates.sort((x,y)=>collision(x)-collision(y)||bodyArea(x)-bodyArea(y)||x.tier-y.tier)[0]
      ?? {left:left(a.cx-a.width/2),top:Math.max(minY,Math.min(a.anchorTop,bottom)),width:a.width,height:tagH,tier:3};
    const leader=chosen.top>a.anchorTop ? {x:clamp(a.cx,chosen.left+5,chosen.left+a.width-5),top:a.anchorTop,height:chosen.top-a.anchorTop} : null;
    boxes.push(chosen); result.push([a.key,{...chosen,leader}]);
  }
  return Object.fromEntries(result);
}

export const STYLES = [
  { id: "modern", label: "現代", ui: { label: "#ffffffe6", labelBorder: "#d1d1d6", text: "#3a3a3c", plate: "#ffffff", wall: "#d6e8efd9", wallBorder: "#a7adb4" } },
  { id: "cozy", label: "木質", glow: true, ui: { label: "#fffaf0e6", labelBorder: "#3b2a1e", text: "#5b4330", plate: "#fffaf0", wall: "#a8794e", wallBorder: "#3b2a1e" } },
  { id: "night", label: "夜間", ui: { label: "#1c1c1ee6", labelBorder: "#4a4f5a", text: "#d8d8dc", plate: "#2c2c2e", wall: "#2a3a55d9", wallBorder: "#4a4f5a" } },
  { id: "guild", label: "公會", floorKind: "stone", glow: true, ui: { label: "#f5e6cbef", labelBorder: "#9b7845", text: "#453323", plate: "#e8d4ac", wall: "#76634de6", wallBorder: "#43382b" } },
  { id: "space", label: "星際", floorKind: "hull", stars: true, ui: { label: "#182d43ef", labelBorder: "#438caa", text: "#c8f3ff", plate: "#20394e", wall: "#35465de6", wallBorder: "#15283c" } },
];
// Shared renderer decisions keep world-specific art from falling back to a day-world sky.
export const seasonalWorld = (id) => id === "modern" || id === "cozy";
export const skySuffix = (id, phase) => seasonalWorld(id) && phase !== "day" ? `-${phase}` : "";
export const worldArt = (id, phase) => seasonalWorld(id) && phase === "night" ? "night" : id;

// Project accent colors chosen to stay distinct from status colors (red blocked, blue done, amber working, green ok).
export const RUGS = ["#8b7fd6", "#3fb5b0", "#c47bb0", "#7a9a4a", "#b08a5e", "#5f8fb3"];

// ---------- 2.5D Isometric scene geometry (used by the redesigned "modern" style) ----------
export const ISO_W = 400, ISO_H = 264;
export const ISO_POD_W = 148, ISO_POD_H = 112;
export const ISO_CHAR_SCALE = 1.65;
export const ISO_DOOR = [338, 86];
export const ISO_RACK = { x: 146, y: 66, w: 18, h: 24, ledX: 158, ledY: 72 };
export const ISO_DESK_CARD = { x: 264, y: 124, w: 128, h: 132 };
// Two parallel isometric 4-seat islands matching the architectural layout (left-front & center-back).
// Additional pods (if a floor has >2) flow cleanly downward/right in isometric rhythm.
export const ISO_POD_ORIGINS = [
  { x: 10, y: 138, tagX: 18, tagY: 222 },
  { x: 108, y: 94, tagX: 148, tagY: 192 },
  { x: 10, y: 214, tagX: 18, tagY: 238 },
  { x: 108, y: 178, tagX: 148, tagY: 238 },
];
// Relative to pod origin: k=0,1 are south seats (3/4 back to viewer inside chairs); k=2,3 are north seats (3/4 facing SE).
// Calibrated for ISO_CHAR_SCALE=1.65 with pod.svg chair cushions and podfront.svg backrests.
const ISO_SEAT_REL = [
  { dx: 74, dy: 55, sx: 62, sy: 42, plateX: 74, plateY: 86, north: false },
  { dx: 112, dy: 36, sx: 100, sy: 23, plateX: 112, plateY: 67, north: false },
  { dx: 42, dy: 15, sx: 50, sy: 32, plateX: 38, plateY: 42, north: true },
  { dx: 80, dy: -4, sx: 88, sy: 13, plateX: 76, plateY: 23, north: true },
];
// The sofas first, then free floor: by the coffee machine, the windows, the door, and below the islands.
export const ISO_LOUNGE_SPOTS = [
  [232, 57, "sofa"], [198, 62, "sofa"], [131, 76, "stand"],
  [214, 186, "stand"], [294, 90, "stand"], [86, 104, "stand"],
  [318, 82, "stand"], [240, 202, "stand"], [128, 206, "stand"],
];
// Aligned with your-desk.svg chair at (264+80=344, 124+62=186) so the protagonist sits inside the swivel chair.
export const ISO_QUEUE_SPOTS = {
  blocked: [[344, 166, "wave"], [286, 190, "wave"], [366, 190, "wave"]],
  done: [[344, 166, "cheer"], [286, 190, "cheer"], [366, 190, "cheer"]],
};

// Isometric aisle offsets for subagent interns so they stand beside the parent's chair, never on top of desks.
export function isoInternOffset(parentPlace, index) {
  const pose = parentPlace[2];
  const north = pose === "typeFront" || pose === "slumpFront";
  const south = pose === "type" || pose === "slumpBack";
  const OFF = north
    ? [[-18, -6], [-26, 2], [18, -10], [26, -4]]
    : south
    ? [[18, 10], [-18, 10], [28, 16], [-28, 16]]
    : [[-18, 4], [18, 4], [-26, 10], [26, 10]];
  return OFF[index % OFF.length];
}
export const ISO_MEET_SEATS = [
  [216, 76, "sofa"], [242, 86, "sofa"], [268, 96, "sofa"],
  [200, 96, "back"], [226, 106, "back"], [252, 116, "back"],
];
export const isIsoStyle = (id) => id === "modern";

export function isoPodRect(pod) {
  const base = ISO_POD_ORIGINS[pod % ISO_POD_ORIGINS.length];
  return { x: base.x, y: base.y, w: ISO_POD_W, h: ISO_POD_H, tagX: base.tagX, tagY: base.tagY };
}

export function isoSeatAt(seat) {
  const pod = Math.floor(seat / SEATS_PER_POD), k = seat % SEATS_PER_POD;
  const r = isoPodRect(pod), rel = ISO_SEAT_REL[k];
  return {
    pod, k, north: rel.north,
    x: r.x + rel.dx, y: r.y + rel.dy,
    sx: r.x + rel.sx, sy: r.y + rel.sy,
    plateX: r.x + rel.plateX, plateY: r.y + rel.plateY,
  };
}

export function isoSpot(a, seat, n, hasBlocked = false) {
  if (a.status === "working") {
    const p = isoSeatAt(seat);
    return [p.x, p.y, p.north ? "typeFront" : "type"];
  }
  if (a.status === "tired") {
    const p = isoSeatAt(seat);
    return [p.x, p.y, p.north ? "slumpFront" : "slumpBack"];
  }
  if (a.status === "blocked" || a.status === "done") {
    const list = ISO_QUEUE_SPOTS[a.status];
    // When both blocked and done exist, let blocked take the center desk seat and done stand beside it.
    const idx = a.status === "done" && hasBlocked ? Math.min(n + 1, list.length - 1) : n % list.length;
    const lap = Math.floor(n / list.length);
    const [x, y, pose] = list[idx];
    return [x - lap * 4, y + lap * 3, pose];
  }
  const [x, y, pose] = ISO_LOUNGE_SPOTS[n % ISO_LOUNGE_SPOTS.length];
  const lap = Math.floor(n / ISO_LOUNGE_SPOTS.length);
  return [x + lap * 5, y + lap * 3, pose];
}

export function isoErrandSpot(kind, n = 0, target = null) {
  if (kind === "water") return [170, 74, "standBack"];
  if (kind === "window") return [84 + (n % 2) * 26, 108 - (n % 2) * 12, "standBack"];
  if (kind === "cat") return [282, 92, "stand"];
  if (kind === "chat" && target) return [Math.min(target[0] + 22, ISO_W - 18), target[1] - 2, "stand"];
  return null;
}

export function isoQueueLabel(status, place, scale, isHead) {
  if (!["blocked", "done"].includes(status) || !["wave", "cheer"].includes(place[2])) return null;
  const width = status === "blocked" ? 80 : 70;
  const center = place[0] * scale;
  const x = Math.max(4, Math.min(center - width / 2, ISO_W * scale - width - 4));
  return { show: !!isHead, top: status === "blocked" ? -20 : -38, x, width };
}

export function isoSceneFootLabels(people, { scale, maxX, maxY, names = {}, walking = {} }) {
  const cs = ISO_CHAR_SCALE;
  const items = people.filter((p) => offDesk(p.place[2]) && !walking[p.a.address]).map(({ a, place, ...p }) => {
    const inDesk = ["blocked", "done"].includes(a.status) && !p.meeting;
    return {
      key: a.address, place, poseH: (POSE_H[place[2]] ?? 21) * cs,
      text: footText(a, names[a.address]), scale,
      minX: inDesk ? (ISO_DESK_CARD.x + 4) * scale : 4,
      maxX: inDesk ? (ISO_DESK_CARD.x + ISO_DESK_CARD.w - 4) * scale : maxX - 4,
      minY: inDesk ? (ISO_DESK_CARD.y + 18) * scale : 4,
      hasTopSign: !!p.meeting || !!p.talk || !!p.errand || inDesk,
    };
  });
  const obstacles = [
    { left: ISO_DESK_CARD.x * scale, top: (ISO_DESK_CARD.y + ISO_DESK_CARD.h - 26) * scale, width: ISO_DESK_CARD.w * scale, height: 26 * scale },
    { left: 16 * scale, top: 218 * scale, width: 112 * scale, height: 24 * scale },
    { left: 146 * scale, top: 188 * scale, width: 100 * scale, height: 24 * scale },
  ];
  return layoutFootLabels(items, { maxY: maxY - 4, gapX: 6, gapY: 4, obstacles });
}

export const FRUIT_NAMES = { apple: "蘋果", apricot: "杏", pear: "梨", plum: "李", cherry: "櫻桃" };

export function agoText(at, now) {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return "";
  const elapsed = Math.max(0, now - at);
  if (elapsed < 60000) return "剛剛";
  if (elapsed < 3600000) return `${Math.floor(elapsed / 60000)} 分鐘前`;
  if (elapsed < 86400000) return `${Math.floor(elapsed / 3600000)} 小時前`;
  const date = new Date(at), pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// The talk log's two files as one (see talk-log.mjs), also when the newer was put away between reading them.
export const joinTalk = (old, now) => ((old ?? "").endsWith(now ?? "") ? old ?? "" : `${old ?? ""}${now}`);

export function parseTalkHistory(text, limit = 30) {
  return String(text ?? "").split("\n").flatMap((line) => {
    try {
      const value = JSON.parse(line);
      return value && Number.isFinite(value.at) && typeof value.to === "string" && typeof value.text === "string"
        && (typeof value.from === "string" || value.from === null) ? [value] : [];
    } catch { return []; }
  }).sort((a, b) => b.at - a.at).slice(0, limit);
}

// Deterministic with supplied time/randomness. Return new state maps without mutating
// the input; `changed` means a visible errand changed, rather than just a rest timestamp.
export function stepErrands({ agents, errands: previousErrands, rested: previousRested, officeOf = {}, now, rng = Math.random }) {
  const errands = { ...previousErrands }, rested = { ...previousRested };
  const byAddress = Object.fromEntries(agents.map((a) => [a.address, a]));
  let changed = false;
  for (const [key, e] of Object.entries(errands)) {
    if (e.until > now && byAddress[key]?.status === "idle") continue;
    delete errands[key];
    rested[key] = now;
    changed = true;
  }
  for (const key of Object.keys(rested)) if (byAddress[key]?.status !== "idle") delete rested[key];
  const idle = agents.filter((a) => a.status === "idle");
  for (const a of idle) rested[a.address] ??= now;
  if (Object.keys(errands).length < Math.max(1, Math.ceil(idle.length / 3)) && rng() < 0.3) {
    const pick = (xs) => xs[Math.floor(rng() * xs.length)];
    const ready = idle.filter((a) => !errands[a.address] && now - rested[a.address] > ERRAND_MS.rest);
    const who = ready.length ? pick(ready) : null;
    const office = (a) => officeOf[a.address] ?? 0;
    const working = who ? agents.filter((a) => a.status === "working" && office(a) === office(who)) : [];
    const taken = new Set(Object.entries(errands).filter(([key]) => byAddress[key] && who && office(byAddress[key]) === office(who)).map(([, e]) => e.kind));
    const kinds = ["water", "window", "cat", "chat", "chat", "courtyard"].filter((k) => k === "window" || (k === "chat" ? working.length > 0 : !taken.has(k)));
    if (who && kinds.length) {
      const kind = pick(kinds);
      if (kind === "courtyard") {
        const route = courtyardRoute(pick(["walk", "walk", "terrace", "pond", "meadow", "tree"]), who.seq);
        errands[who.address] = { kind, route, since: now, until: now + route.reduce((sum, step) => sum + step.duration, 0) };
      } else {
        errands[who.address] = { kind, with: kind === "chat" ? pick(working).address : null,
          until: now + WALK.longest + ERRAND_MS.min + rng() * (ERRAND_MS.max - ERRAND_MS.min) };
      }
      changed = true;
    }
  }
  return { changed, errands, rested };
}

// What differs between the flat rooms and the 2.5D one: where people sit, queue, meet and go.
const flatPlan = (L) => ({
  unit: 1, seatAt, door: DOOR, net: flatNet(L),
  meetSeats: MEET_SEATS.map(([x, y, pose]) => [L.mo.x + x, L.mo.y + y, pose]),
  spot: (a, seat, n) => spot(a, seat, n, L.lo),
  errand: (kind, n, target) => { const place = errandSpot(kind, L.lo, n, target); return place && [Math.min(place[0], L.w - 9), place[1], place[2]]; },
  beside: ([x, y, pose]) => [Math.min(x + 17, L.w - 9), y - (pose === "type" ? 2 : 3), "stand"],
});
const isoPlan = (hasBlocked) => ({
  unit: ISO_CHAR_SCALE, seatAt: isoSeatAt, door: ISO_DOOR, net: ISO_NET, meetSeats: ISO_MEET_SEATS,
  spot: (a, seat, n) => isoSpot(a, seat, n, hasBlocked),
  errand: isoErrandSpot,
  beside: ([x, y]) => [Math.min(x + 22, ISO_W - 18), y - 2, "stand"],
});

// Compose one floor independently of either renderer. Keep outside agents in `placed` for
// their vacant desk plates; only `inside` contains actors to draw indoors. Later rules win:
// status, then a talk, an errand, and the doorway for someone coming in or going out.
export function buildSceneFrame({ all, floor = 0, per, cap, seatsMap, ownerMap, meeting = null, iso = false,
  trips = {}, talks = [], errands = {}, entering = {}, stageW, stageH, pref = "auto" }) {
  const base = floor * per;
  const officeOf = Object.fromEntries(all.map((a) => [a.address, Math.floor(seatsMap[a.address] / per)]));
  const meets = (a) => !!meeting && meeting.participants.includes(a.address);
  const list = all.filter((a) => meets(a) ? floor === 0 : officeOf[a.address] === floor);
  const owner = {};
  for (const [pod, space] of Object.entries(ownerMap)) if (Math.floor(Number(pod) / cap) === floor) owner[Number(pod) - floor * cap] = space;
  const rows = Math.max(1, Math.ceil(Math.max(0, ...Object.keys(owner).map((p) => Number(p) + 1)) / PODS_PER_ROW));
  const chairs = meeting ? meeting.participants.filter((id) => list.some((a) => a.address === id)) : [];
  const L = iso
    ? { iso, wide: false, meet: chairs.length > 0, w: ISO_W, h: ISO_H, lo: { x: 0, y: 0 }, mo: { x: 200, y: 74 }, s: Math.max(0.55, Math.min(stageW / ISO_W, stageH / ISO_H)) }
    : pickLayout({ stageW, stageH, rows, meet: chairs.length > 0, pref });
  const G = iso ? isoPlan(list.some((a) => a.status === "blocked")) : flatPlan(L);
  // Who is where among those with the same status; the queues go by how long someone has waited.
  const line = {};
  for (const a of list) if (!chairs.includes(a.address)) (line[a.status in STATUS ? a.status : "idle"] ??= []).push(a);
  line.blocked?.sort(byWait);
  line.done?.sort(byWait);
  const placed = list.map((a) => {
    const seat = officeOf[a.address] === floor ? seatsMap[a.address] - base : null;
    const chair = chairs.indexOf(a.address);
    if (chair >= 0) return { a, seat, meeting: true, place: meetSeat(G.meetSeats, chair) };
    const status = a.status in STATUS ? a.status : "idle", n = line[status].indexOf(a), trip = trips[a.address];
    return { a, seat, trip, isQueueHead: n === 0 && (status === "blocked" || status === "done"),
      place: trip ? [...G.door, "stand"] : G.spot({ ...a, status }, seat, n) };
  });
  const inside = placed.filter((p) => !p.trip?.place);
  const at = Object.fromEntries(inside.map((p) => [p.a.address, p]));
  const talkOf = Object.fromEntries(talks.map((x) => [x.from, x]));
  for (const p of inside) {
    const talk = talkOf[p.a.address], to = talk && at[talk.to];
    if (!to || p.meeting || to === p) continue;
    p.talk = talk;
    p.place = G.beside(to.place);
  }
  let atWindow = 0;
  for (const p of inside) {
    const e = errands[p.a.address];
    if (!e || e.kind === "courtyard" || p.meeting || p.talk || p.a.status !== "idle") continue;
    const place = G.errand(e.kind, e.kind === "window" ? atWindow++ : 0, e.with ? at[e.with]?.place : null);
    if (!place) continue;
    p.place = place;
    p.errand = e;
  }
  for (const p of inside) if (entering[p.a.address] != null && !p.meeting) p.place = [...G.door, "stand"];
  const farPlates = placed.filter((p) => p.seat != null && G.seatAt(p.seat).north && !["typeFront", "slumpFront"].includes(p.place[2]));
  const colors = {}, counts = {};
  for (const a of all) colors[a.space] ??= RUGS[Object.keys(colors).length % RUGS.length];
  for (const a of list) counts[a.space] = (counts[a.space] ?? 0) + 1;
  const legend = [...new Map(list.map((a) => [a.space, a.space_name])).entries()];
  const spaceNames = Object.fromEntries(all.map((a) => [a.space, a.space_name]));
  return { list, owner, rows, L, placed, inside, farPlates, colors, counts, legend, spaceNames, at, base, net: G.net, unit: G.unit,
    gateOpen: placed.some((p) => p.trip) };
}

// More people than chairs: the rest stand behind them.
function meetSeat(seats, i) {
  const [x, y, pose] = seats[i % seats.length], lap = Math.floor(i / seats.length);
  return lap ? [x + 9 * lap, y - 6, "stand"] : [x, y, pose];
}

// ---------- walking ----------
// People keep to the aisles and an even pace. A net is a floor's waypoints and which of them
// connect, as the feet go; a walk is its legs from one waypoint to the next. The renderers slide
// a walker along one leg at a time and wake up when it ends (walkDue).
export const WALK = { speed: 85, longest: 3200 }; // scene units a second; a long way is hurried to fit
export const STROLL = { speed: 30, longest: Infinity }; // in the courtyard
const STEP_OVER = 22; // this near, people just step across

const gap = ([x1, y1], [x2, y2]) => Math.hypot(x2 - x1, y2 - y1);
const feetOf = ([x, y, pose], unit = 1) => [x, y + (POSE_H[pose] ?? 21) * unit];
const chain = (...ids) => ids.slice(1).map((id, i) => [ids[i], id]);
const netOf = (nodes, edges) => ({ nodes, edges });

// The flat rooms: an aisle above and below every row of islands, joined between the islands where
// the door is; from there round the lounge's furniture and into the space before your desk.
export function flatNet({ wide, meet, lo, mo }) {
  const nodes = { door: [100, DOOR[1] + 21] }, edges = [];
  const rows = Math.round((mo.y - WALL_H - DESK_PAD) / POD_H);
  for (let r = 0; r <= rows; r++) {
    const y = r ? WALL_H + r * POD_H - 4 : WALL_H + 2;
    Object.assign(nodes, { [`w${r}`]: [12, y], [`m${r}`]: [100, y], [`e${r}`]: [188, y] });
    edges.push(...chain(`w${r}`, `m${r}`, `e${r}`), [r ? `m${r - 1}` : "door", `m${r}`]);
  }
  const put = (o, spots) => { for (const [id, [x, y]] of Object.entries(spots)) nodes[id] = [o.x + x, o.y + y]; };
  let out = `m${rows}`;
  if (meet) {
    // In by the glass door, then round the table on the right.
    put(mo, { mw: [40, 8], mm: [100, 8], me: [176, 8], msw: [40, 58], msm: [100, 58], mse: [176, 58] });
    edges.push([out, "mm"], ...chain("mw", "mm", "me", "mse", "msm", "msw"));
    out = "msm";
  }
  put(lo, { gate: [100, 12], lamp: [127, 12], sofa: [127, 57], sofaW: [16, 57], table: [127, 86], tableW: [16, 86], desk: [141, 12], deskS: [141, 46], queue: [170, 46], queueS: [170, 118] });
  edges.push(...chain("gate", "lamp", "sofa", "sofaW"), ...chain("sofa", "table", "tableW", "sofaW"), ...chain("lamp", "desk", "deskS", "queue", "queueS"));
  if (wide) { nodes.pass = [200, WALL_H + 80]; edges.push(["e1", "pass"], ["pass", "tableW"]); }
  else edges.push([out, "gate"]);
  return netOf(nodes, edges);
}

// The 2.5D room: from the door past the lounge, along the front of both islands or behind them,
// and round to the front of your desk.
export const ISO_NET = netOf({
  door: [338, 121], hall: [300, 126], mid: [262, 134],
  gap: [244, 124], corner: [222, 110], back1: [203, 98], back2: [180, 98], coffee: [160, 111], back3: [138, 121], back4: [116, 129], back5: [80, 147], back6: [44, 165], sofa: [212, 88],
  front1: [252, 158], front2: [228, 172], front3: [192, 190], front4: [160, 206], front5: [132, 220], front6: [94, 238],
  open1: [254, 200], open2: [270, 228], desk: [330, 226],
}, [
  ...chain("door", "hall", "mid", "gap", "corner", "back1", "back2", "coffee", "back3", "back4", "back5", "back6"), ["back1", "sofa"],
  ...chain("mid", "front1", "front2", "front3", "front4", "front5", "front6"), ...chain("front1", "open1", "open2", "desk"),
]);

function nearestOnNet(net, p) {
  let best = null;
  for (const edge of net.edges) {
    const [a, b] = edge.map((id) => net.nodes[id]), dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const point = [a[0] + dx * t, a[1] + dy * t], d = gap(p, point);
    if (!best || d < best.d) best = { edge, point, d };
  }
  return best;
}

// The way from one spot to another: onto the net at the nearest point, the shortest way along it,
// and off again.
export function walkPath(net, from, to) {
  if (!net || gap(from, to) < STEP_OVER) return [from, to];
  const a = nearestOnNet(net, from), b = nearestOnNet(net, to);
  let way = [];
  if (a.edge !== b.edge) {
    const cost = {}, prev = {}, open = new Set(a.edge);
    for (const id of a.edge) cost[id] = gap(a.point, net.nodes[id]);
    while (open.size) {
      const id = [...open].reduce((x, y) => cost[y] < cost[x] ? y : x);
      open.delete(id);
      for (const edge of net.edges) {
        if (!edge.includes(id)) continue;
        const next = edge[0] === id ? edge[1] : edge[0], c = cost[id] + gap(net.nodes[id], net.nodes[next]);
        if (c < (cost[next] ?? Infinity)) { cost[next] = c; prev[next] = id; open.add(next); }
      }
    }
    const total = (id) => (cost[id] ?? Infinity) + gap(net.nodes[id], b.point);
    const end = total(b.edge[0]) <= total(b.edge[1]) ? b.edge[0] : b.edge[1];
    if (cost[end] === undefined) return [from, to];
    for (let id = end; id !== undefined; id = prev[id]) way.unshift(net.nodes[id]);
  }
  // Drop waypoints that don't turn.
  return [from, a.point, ...way, b.point, to].reduce((path, p) => {
    if (path.length && gap(path.at(-1), p) < 1) return path;
    if (path.length > 1) {
      const [o, q] = path.slice(-2), turn = (q[0] - o[0]) * (p[1] - q[1]) - (q[1] - o[1]) * (p[0] - q[0]);
      const on = (q[0] - o[0]) * (p[0] - q[0]) + (q[1] - o[1]) * (p[1] - q[1]) > 0;
      if (on && Math.abs(turn) < 1) path.pop();
    }
    path.push(p);
    return path;
  }, []);
}
export const pathLength = (path) => path.slice(1).reduce((sum, p, i) => sum + gap(path[i], p), 0);

export function walkFace(dx, dy, iso = false) {
  const side = dx < 0 ? "Left" : "Right", level = Math.abs(dx), up = -dy;
  if (iso) return up > level * 0.25 ? `Up${side}` : -up > level * 5 ? "" : side;
  return level >= Math.abs(dy) ? side : up > 0 ? "Up" : "";
}

function planWalk(net, from, to, now, { iso, pace: { speed, longest } }) {
  const path = walkPath(net, from, to), total = pathLength(path);
  if (total < 1) return null;
  const perUnit = Math.min(1000 / speed, longest / total);
  let at = now;
  const legs = path.slice(1).map((p, i) => {
    const o = path[i], ms = gap(o, p) * perUnit, leg = { at, ms, from: o, to: p, face: walkFace(p[0] - o[0], p[1] - o[1], iso) };
    at += ms;
    return leg;
  });
  return { legs, until: at };
}
const legAt = (walk, now) => walk && now < walk.until ? walk.legs.find((leg) => now < leg.at + leg.ms) ?? null : null;

// Sends whoever belongs somewhere else than at the last render on their way. `tracks`: address ->
// { view, feet, walk }, handed back next time. Someone new in this `view` (another floor, another
// size) is simply there; someone called back halfway turns round where they are. `still`: no walks.
export function trackWalks(tracks, people, { view, net = null, unit = 1, iso = false, pace = WALK, now, still = false }) {
  const next = { ...tracks };
  for (const { a, place } of people) {
    const old = tracks[a.address]?.view === view ? tracks[a.address] : null, feet = feetOf(place, unit);
    const leg = legAt(old?.walk, now);
    let walk = leg ? old.walk : null;
    if (old && !still && gap(old.feet, feet) >= 1) {
      const t = leg ? (now - leg.at) / leg.ms : 0;
      const from = leg ? [leg.from[0] + (leg.to[0] - leg.from[0]) * t, leg.from[1] + (leg.to[1] - leg.from[1]) * t] : old.feet;
      walk = planWalk(net, from, feet, now, { iso, pace: { ...pace, speed: pace.speed * unit } });
    }
    next[a.address] = { view, feet, walk };
  }
  return next;
}

// Where to slide a walker now: { place: [x, y, pose] at the end of the leg, ms: how long the leg
// takes }, or null when they have arrived.
export function walkStep(track, now, unit = 1) {
  const leg = legAt(track?.walk, now);
  return leg && { place: [leg.to[0], leg.to[1] - 21 * unit, `walk${leg.face}`], ms: Math.round(leg.ms) };
}
// When the next leg ends (Infinity: nobody walks).
export const walkDue = (tracks, now) => Math.min(Infinity, ...Object.values(tracks).map(({ walk }) => { const leg = legAt(walk, now); return leg ? leg.at + leg.ms : Infinity; }));

// In the 2.5D room the monitors and chair backs are drawn over people at or behind the islands,
// but not over those who walk or stand in front of them. Your own desk's chair works the same.
export function isoBehindPods(place) {
  if (!offDesk(place[2]) || ["wave", "cheer"].includes(place[2])) return true;
  const [x, y] = feetOf(place, ISO_CHAR_SCALE);
  return [0, 1].some((pod) => {
    const r = isoPodRect(pod), [sx, sy] = feetOf([r.x + ISO_SEAT_REL[0].dx, r.y + ISO_SEAT_REL[0].dy, "type"], ISO_CHAR_SCALE);
    return x > r.x - 6 && x < r.x + r.w && y < sy - (x - sx) / 2 + 3;
  });
}

export const STATUS = {
  blocked: { label: "等你回覆", mark: "!" },
  done: { label: "做完了", mark: "✓" },
  working: { label: "工作中" },
  tired: { label: "沒精神" },
  idle: { label: "閒置" },
};
export const ORDER = { blocked: 0, done: 1, working: 2, tired: 3, idle: 4 };

// Whether a terminal's hc status report is a quota/rate limit error rather than a prompt for the person.
export function isQuotaError(term) {
  if (!term) return false;
  const state = term.status?.state ?? term.status;
  if (state !== "error") return false;
  const msg = term.report?.msg ?? term.status?.msg ?? "";
  return /\b(limit|quota|rate.?limit|resets?|429)\b|額度|上限/i.test(msg);
}

export function paletteOf(address) {
  let h = 0;
  for (const ch of address) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % PALETTES;
}

export function assignPalettes(list) {
  const used = new Set();
  return Object.fromEntries([...list].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || String(a.address).localeCompare(String(b.address))).map((a) => {
    const start = paletteOf(a.address);
    let index = start;
    for (let k = 0; k < PALETTES; k++) if (!used.has((start + k) % PALETTES)) { index = (start + k) % PALETTES; break; }
    used.add(index);
    return [a.address, index];
  }));
}

export const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").trim();

// What the agent is on: a named tab, else its own title when it says something.
export function task(a) {
  const defaults = /^(?:claude(?: code)?|codex|antigravity|agy)$/i;
  const tab = a.tab_name?.trim();
  if (tab && !/^\d+$/.test(tab) && !defaults.test(tab)) return tab;
  const live = clean(a.title);
  const path = /^[~/\\]|^[A-Za-z]:[\\/]/.test(String(a.title ?? "").trim()) || /^[A-Za-z]:[\\/]/.test(live);
  const shell = /^(?:powershell|pwsh|cmd|bash|zsh|sh|fish|nu)(?:\.exe)?$/i.test(live);
  return live && !path && !shell && !defaults.test(live) && live !== a.address && live.toLowerCase() !== a.program?.name?.toLowerCase() ? live : "";
}

export function projectGroupOf(a) {
  const path = String(a.cwd ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  const dir = !path || /^[A-Za-z]:$/.test(path) ? '' : path.split('/').at(-1);
  if (dir && dir.toLowerCase() !== (a.space_name ?? '').toLowerCase()) return {
    key: `${a.space ?? ''}:${dir.toLowerCase()}`, label: dir, space: a.space, spaceName: a.space_name ?? '',
  };
  return { key: `space:${a.space ?? a.space_name ?? ''}`, label: a.space_name || dir || '未分類', space: a.space, spaceName: a.space_name ?? '' };
}

export function groupRoster(list, colors = {}) {
  const groups = new Map();
  for (const a of list) {
    const g = projectGroupOf(a);
    if (!groups.has(g.key)) groups.set(g.key, { key: g.key, label: g.label, spaceName: g.spaceName, color: colors[g.space], agents: [] });
    groups.get(g.key).agents.push(a);
  }
  return [...groups.values()];
}

export const offDesk = (pose) => !['type', 'typeFront', 'slumpFront', 'slumpBack'].includes(pose);
export const footText = (a, name) => [...String(name || task(a) || projectGroupOf(a).label)].slice(0, 10).join('');

// Someone walking gets a name tag again on arrival, so tags never slide over each other.
export function sceneFootLabels(people, { scale, maxX, maxY, lo, names = {}, walking = {} }) {
  const items=people.filter(p=>offDesk(p.place[2])&&!walking[p.a.address]).map(({a,place,...p})=>{
    const queue=lo && place[0]>=lo.x+141;
    return {key:a.address,place,poseH:POSE_H[place[2]]??21,text:footText(a,names[a.address]),scale,
      minX:queue?(lo.x+141)*scale:0,maxX:queue?(lo.x+SCENE_W)*scale:maxX,minY:queue?lo.y*scale:0,
      hasTopSign:!!p.meeting||!!p.talk||!!p.errand||['blocked','done'].includes(a.status)};
  });
  const obstacles=lo ? [{left:(lo.x+8)*scale,top:(lo.y+112)*scale,width:50,height:17},
    {left:(lo.x+144)*scale,top:(lo.y+114)*scale,width:62,height:17}] : [];
  return layoutFootLabels(items,{maxY,obstacles});
}

// ---------- seats ----------
// A seat number, within one office: pod * 4 + k; k 0 and 1 are the south (back to us) seats,
// 2 and 3 the north ones. Where it is, in scene units.
export function seatAt(seat) {
  const pod = Math.floor(seat / SEATS_PER_POD), k = seat % SEATS_PER_POD;
  const row = Math.floor(pod / PODS_PER_ROW), col = pod % PODS_PER_ROW;
  const top = WALL_H + row * POD_H;
  return { pod, k, row, col, top, x: POD_X[col] + SEAT_X[k % 2], north: k >= 2 };
}

// Where someone working at a seat sits: [x, y of the sprite's top, pose].
export function seatPlace(seat) {
  const p = seatAt(seat);
  return p.north ? [p.x, p.top + 3, "typeFront"] : [p.x, p.top + 51, "type"];
}

// A pod's rectangle (its rug), in scene units.
export function podRect(pod) {
  const row = Math.floor(pod / PODS_PER_ROW), col = pod % PODS_PER_ROW;
  return { x: POD_X[col], y: WALL_H + row * POD_H + 1, w: POD_W, h: POD_H - 2 };
}

// Who sits where. An agent keeps its seat (`prev`, address -> seat) for as long as it lives; a
// newcomer takes a free seat on its own space's pod, else an empty pod (a pod belongs to the space
// of whoever sits at it), else a new pod. `cap`: pods per office; a space stays in one office
// where it can, and the next office opens when one is full. `reserve`: seats someone clicked to
// start an agent in ({ space, seat }), kept for that space. Seat numbers run across offices:
// office = floor(pod / cap).
export function assignSeats(list, prev = {}, cap = Infinity, reserve = []) {
  const spaceOf = (a) => a.space ?? a.space_name ?? "";
  const seats = {}, owner = {}, used = new Set(), held = new Set(reserve.map((r) => r.seat));
  const podOf = (s) => Math.floor(s / SEATS_PER_POD);
  const take = (a, s) => { seats[a.address] = s; used.add(s); owner[podOf(s)] = spaceOf(a); };
  for (const a of list) {
    const s = prev[a.address];
    if (s == null || used.has(s) || (owner[podOf(s)] ?? spaceOf(a)) !== spaceOf(a)) continue;
    take(a, s);
  }
  // Reserved seats count as their space's.
  for (const r of reserve) owner[podOf(r.seat)] ??= r.space;
  const officeOf = (pod) => (Number.isFinite(cap) ? Math.floor(pod / cap) : 0);
  const free = (pod) => {
    for (let k = 0; k < SEATS_PER_POD; k++) { const s = pod * SEATS_PER_POD + k; if (!used.has(s) && !held.has(s)) return s; }
    return null;
  };
  const emptyPod = (from, to) => { for (let q = from; q < to; q++) if (owner[q] == null) return q; return null; };
  const left = [...reserve];
  for (const a of list) {
    if (seats[a.address] != null) continue;
    const sp = spaceOf(a);
    const r = left.findIndex((x) => x.space === sp && !used.has(x.seat));
    if (r >= 0) { take(a, left[r].seat); left.splice(r, 1); continue; }
    const mine = Object.keys(owner).map(Number).filter((p) => owner[p] === sp).sort((x, y) => x - y);
    const room = mine.map(free).find((s) => s != null);
    if (room != null) { take(a, room); continue; }
    let q = null;
    if (Number.isFinite(cap)) for (const o of [...new Set(mine.map(officeOf))]) { q = emptyPod(o * cap, (o + 1) * cap); if (q != null) break; }
    q ??= emptyPod(0, Infinity);
    take(a, free(q));
  }
  const pods = Math.max(0, ...Object.keys(owner).map((p) => Number(p) + 1));
  return { seats, owner, pods, offices: Math.max(1, Number.isFinite(cap) ? Math.ceil(pods / cap) : 1) };
}

// Where the agent goes, in scene units: [x of its middle, y of the sprite's top, pose].
// `seat` its seat in this office; `n` its place among agents of the same status; `lo` the lower
// room's top left.
export function spot(a, seat, n, lo) {
  if (a.status === "working") return seatPlace(seat);
  if (a.status === "tired") {
    const p = seatAt(seat);
    return p.north ? [p.x, p.top + 3, "slumpFront"] : [p.x, p.top + 47, "slumpBack"];
  }
  if (a.status === "blocked" || a.status === "done") {
    const lap = Math.floor(n / QUEUE_Y.length);
    return [lo.x + QUEUE_X[a.status] - lap * 5, lo.y + QUEUE_Y[n % QUEUE_Y.length] + lap * 3, a.status === "blocked" ? "wave" : "cheer"];
  }
  const [x, y, pose] = LOUNGE_SPOTS[n % LOUNGE_SPOTS.length];
  const lap = Math.floor(n / LOUNGE_SPOTS.length);
  return [lo.x + x + lap * 6, lo.y + y + lap * 4, pose];
}

// ---------- actions ----------
// The right-click menu for an agent, by its status: the likeliest thing first, the ones that
// stop work (`danger`) last. A blocked agent gets no "send": it may be waiting on a permission
// prompt that pasted text would answer wrong.
export function menuItems({ status, pinned = false, intern = false }) {
  const pin = { id: "pin", label: pinned ? "取消釘選" : "釘選" };
  const rename = { id: "rename", label: "取名…" };
  const kill = { id: "kill", label: "收工…", danger: true };
  if (intern) return [{ id: "peek", label: "偷看一下" }, { id: "focus", label: "前往" }, kill];
  if (status === "blocked") return [{ id: "focus", label: "前往回覆" }, { id: "peek", label: "偷看一下" }, pin, rename];
  if (status === "tired") return [{ id: "focus", label: "前往" }, { id: "peek", label: "偷看一下" }, pin, rename, kill];
  if (status === "done") return [{ id: "focus", label: "前往驗收" }, { id: "dispatch", label: "交代下一件事…" }, rename, kill];
  if (status === "working") return [{ id: "peek", label: "偷看一下" }, { id: "dispatch", label: "補充交代…" }, { id: "focus", label: "前往" }, rename, { id: "interrupt", label: "喊停…", danger: true }, kill];
  return [{ id: "dispatch", label: "派工…" }, { id: "focus", label: "前往" }, pin, rename, kill];
}
// The send dialog's title, by the agent's status.
export const DISPATCH_TITLE = { idle: "派工", done: "交代下一件事", working: "補充交代" };

// Longest in its status first.
const byWait = (x, y) => (x.since ?? x.seq ?? 0) - (y.since ?? y.seq ?? 0);
// Who waits at the person's desk next: the longest-waiting blocked agent, else a finished one.
export function nextInQueue(list) {
  const by = (s) => list.filter((a) => a.status === s).sort(byWait)[0];
  return by("blocked") ?? by("done") ?? null;
}

// The spaces' tags on the wall: about how wide one is in px (CJK about 10 px a character, other
// text about 6), and how many fit in `lines` lines of `width` px. When not all fit, the last line
// keeps room for a "+N" chip (`more` px).
export const tagWidth = (name) => 14 + [...(name ?? "")].reduce((w, ch) => w + (ch.codePointAt(0) >= 0x2e80 ? 10 : 6.2), 0);
export function packTags(widths, width, lines = 2, gap = 4, more = 30) {
  const fits = (ws) => {
    let line = 1, x = 0;
    for (const w0 of ws) {
      const w = Math.min(w0, width);
      if (x > 0 && x + gap + w > width) { line++; x = w; } else x += (x > 0 ? gap : 0) + w;
    }
    return line <= lines;
  };
  if (fits(widths)) return widths.length;
  for (let k = widths.length - 1; k >= 0; k--) if (fits([...widths.slice(0, k), more])) return k;
  return 0;
}

// ---------- errands ----------
// Now and then an idle agent gets up: a glass of water at the cooler, a look out of the window,
// the cat, or a chat at a working coworker's desk. Then it walks back to its sofa.
export const ERRANDS = {
  water: { label: "倒水" },
  window: { label: null }, // seen from behind at the glass; a label would cover the space tags
  cat: { label: "摸貓" },
  chat: { label: "聊天" },
};
export const WINDOW_X = [67, 133];
export const ERRAND_MS = { rest: 15000, min: 6000, max: 14000 };

// Where an errand takes the agent: [x of its middle, y of the sprite's top, pose]. `n` spreads
// several agents at the window; `target` is the coworker's place for a chat (null: no errand).
export function errandSpot(kind, lo, n = 0, target = null) {
  if (kind === "water") return [lo.x + 9, lo.y + 22, "standBack"];
  if (kind === "window") return [WINDOW_X[n % WINDOW_X.length] + Math.floor(n / WINDOW_X.length) * 8, WALL_H - 24, "standBack"];
  if (kind === "cat") return [lo.x + 121, lo.y + 56, "stand"];
  if (kind === "chat" && target) return [target[0] + 15, target[1] - (target[2] === "type" ? 2 : 3), "stand"];
  return null;
}

// ---------- time of day ----------
// The window follows the clock: day from 6, sunset from 17, night from 19.
export function phaseAt(date = new Date()) {
  const h = date.getHours();
  if (h >= 6 && h < 17) return "day";
  if (h >= 17 && h < 19) return "dusk";
  return "night";
}
export const clockText = (date = new Date()) => `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

// A made-up office for `herdr-app check` and for previews (data/office/demo): `n` agents over
// a few spaces (nine over three by default; "agents=30" in the demo file for a crowd).
const DEMO_ROWS = [
  ["web", "working", "fix login"], ["web", "blocked", "migrate db"], ["web", "idle", "docs"], ["web", "working", "refactor api"],
  ["api", "done", "write tests"], ["api", "idle", "triage"], ["api", "working", "perf pass"],
  ["infra", "idle", "standup"], ["infra", "idle", "coffee"],
];
const DEMO_MORE = ["mobile", "data", "design", "ops", "billing", "search", "auth", "docs"];
const DEMO_STATUS = ["working", "working", "idle", "done", "working", "blocked", "idle"];
export function demoAgents(n = DEMO_ROWS.length) {
  return Array.from({ length: n }, (_, i) => {
    const [space, status, tab_name] = DEMO_ROWS[i] ?? [DEMO_MORE[Math.floor((i - DEMO_ROWS.length) / 3) % DEMO_MORE.length], DEMO_STATUS[i % DEMO_STATUS.length], `task ${i}`];
    return {
      address: `demo${i}`, pane: `demo${i}`, space, space_name: space, tab: `${space}-${i}`, tab_index: i, tab_name, status,
      app: i % 3 ? "claude-code" : "codex", program: { key: "agent", name: "Agent" }, title: "", seq: i, pinned: false, focused: i === 0,
    };
  });
}
export const DEMO = demoAgents();

// "每週" for a week-long window, "5 小時" for five hours.
export function windowName(minutes) {
  if (minutes >= 10000) return "每週";
  if (minutes >= 1440) return `${Math.round(minutes / 1440)} 天`;
  return `${Math.round(minutes / 60)} 小時`;
}

// 371027 -> "371K", 1111396 -> "1.1M".
export function tokens(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

export function resetsIn(epochSeconds) {
  const ms = epochSeconds * 1000 - Date.now();
  if (!(ms > 0)) return "已重置";
  const h = Math.floor(ms / 3600000);
  if (h >= 24) return `${Math.floor(h / 24)} 天 ${h % 24} 小時後重置`;
  if (h >= 1) return `${h} 小時後重置`;
  return `${Math.max(1, Math.round(ms / 60000))} 分鐘後重置`;
}

// Usage is a percentage; reset timestamps use epoch seconds, now uses milliseconds.
export function quotaPacing({ used, minutes, resetsAt, now = Date.now() }) {
  if (![used, minutes, resetsAt, now].every(Number.isFinite) || used <= 0 || used >= 100 || minutes <= 0) return '';
  const remaining = (resetsAt * 1000 - now) / 60000, elapsed = minutes - remaining;
  if (remaining <= 0 || elapsed < 5 || elapsed > minutes || used / 100 <= elapsed / minutes * 1.3) return '';
  const untilFull = elapsed * (100 - used) / used;
  return remaining - untilFull > 10 ? `依目前速度約 ${Math.max(1, Math.round(untilFull))} 分鐘後達上限` : '';
}

export function recoveryText(agent, usage, now = Date.now()) {
  const provider = { 'Claude Code': 'claude', Codex: 'codex', agy: 'agy' }[toolOf(agent)];
  const times = (usage?.providers ?? []).filter((p) => p.id === provider).flatMap((p) => p.windows ?? [])
    .map((w) => w.resets_at * 1000).filter((at) => Number.isFinite(at) && at > now);
  if (times.length) return `預計 ${clockText(new Date(Math.min(...times)))} 恢復`;
  const msg = agent.status_msg ?? '';
  const relative = msg.match(/(?:in|約|剩餘)\s*(\d+)\s*(minutes?|mins?|分鐘|hours?|hrs?|小時)/i);
  if (relative) return `預計 ${clockText(new Date(now + Number(relative[1]) * (/hour|hr|小時/i.test(relative[2]) ? 3600000 : 60000)))} 恢復`;
  const time = msg.match(/(?:resets?|恢復|重置)[^\d]*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!time) return '';
  let h = Number(time[1]), m = Number(time[2] ?? 0);
  if (time[3]) h = h % 12 + (time[3].toLowerCase() === 'pm' ? 12 : 0);
  return h < 24 && m < 60 ? `預計 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} 恢復` : '';
}

// Stacked (desks above, lounge below) or side by side (desks left, lounge right), with the
// meeting room under the desks while a meeting runs. `pref`: "auto" picks whichever lets the
// room be drawn bigger in a stage of stageW x stageH pixels. `s` is the scale, at least 0.6.
export function pickLayout({ stageW, stageH, rows, meet, pref = "auto" }) {
  const deskH = WALL_H + rows * POD_H + DESK_PAD, meetH = meet ? MEET_H : 0, mo = { x: 0, y: deskH };
  const tall = { wide: false, meet, mo, w: SCENE_W, h: deskH + meetH + LOUNGE_H, lo: { x: 0, y: deskH + meetH } };
  const wide = { wide: true, meet, mo, w: SCENE_W * 2, h: Math.max(deskH + meetH, WALL_H + LOUNGE_H), lo: { x: SCENE_W, y: WALL_H } };
  const fit = (l) => Math.min(stageW / l.w, stageH / l.h);
  const pick = pref === "wide" ? wide : pref === "tall" ? tall : fit(wide) > fit(tall) ? wide : tall;
  return { ...pick, s: Math.max(0.6, fit(pick)) };
}

// How many pods one office holds in this stage: as many rows as fit while the room is still drawn
// at least READABLE times its art size (at least one row). More than that opens another office.
export const READABLE = 1;
export function podsPerOffice({ stageW, stageH, pref = "auto" }) {
  let rows = 1;
  while (rows < 12 && pickLayout({ stageW, stageH, rows: rows + 1, meet: false, pref }).s >= READABLE) rows++;
  return rows * PODS_PER_ROW;
}

// The command that opens a file with its default app. `platform` is Herdr's window().platform.
export function openFileCommand(platform, dir, name) {
  if (platform === "windows") return ["cmd", ["/c", "start", "", `${dir.replace(/[\\/]+$/, "")}\\${name}`]];
  const path = `${dir.replace(/\/+$/, "")}/${name}`;
  return platform === "macos" ? ["open", [path]] : ["xdg-open", [path]];
}

// ---------- courtyard ----------
// Courtyard scene width in scene units (matching SCENE_W).
export const COURT_W = 200;
// Courtyard scene height in scene units (top-down garden outside the office).
export const COURT_H = 280;
// Where agents enter and leave the courtyard: [x of the middle, y of the sprite's top, pose].
export const COURT_DOOR = [100, 246, "stand"];
// Winding path waypoints from the glass door through the garden: [x, y].
export const COURT_PATH = [
  [100, 246], [100, 214], [86, 190], [92, 166], [118, 150],
  [140, 128], [128, 104], [104, 92], [96, 70], [118, 82],
];
// Orchard trees in the west half of the courtyard: [center x, sprite top y, fruit kind].
export const ORCHARD = [
  [28, 52, "apple"], [62, 58, "apricot"], [24, 92, "pear"],
  [58, 98, "plum"], [30, 134, "cherry"], [64, 140, "apple"],
];
// Spots where idle agents rest in the courtyard, grouped by area: [x, y of sprite top, pose].
export const COURT_SPOTS = {
  terrace: [40, 100, 160].flatMap((x) => [
    [x - 10, 210, "sofa"], [x + 10, 210, "sofa"],
    [x - 10, 226, "back"], [x + 10, 226, "back"],
  ]),
  pond: [[146, 80, "standBack"], [166, 84, "standBack"], [182, 74, "standBack"]],
  meadow: [[130, 170, "stand"], [160, 160, "sofa"], [176, 182, "stand"]],
  tree: ORCHARD.map(([x, y]) => [x + 10, y + 28 + 4, "stand"]),
};
// The nth spot of a courtyard area (wrapping around), or null when the area is unknown.
export function courtSpot(kind, n = 0) {
  if (!Object.hasOwn(COURT_SPOTS, kind)) return null;
  const list = COURT_SPOTS[kind];
  return list[n % list.length];
}
// The path waypoint for step i: 0..9 in order, then looping across indices 2..9.
export function pathPoint(i) {
  return COURT_PATH[i < 2 ? i : 2 + ((i - 2) % (COURT_PATH.length - 2))];
}

export const COURT_NET = netOf(Object.fromEntries(COURT_PATH.map(([x, y], i) => [i, [x, y + 21]])), chain(...COURT_PATH.keys()));

// The stops of a trip: { place, duration }, each lasting as long as strolling there takes.
export function courtyardRoute(area, index) {
  const stop = courtSpot(area, index);
  // First through the office to the door, however far that is.
  const route = [{ place: null, duration: WALK.longest + 200 }, { place: COURT_DOOR, duration: 400 }];
  const go = (place, rest = 0) => {
    const way = pathLength(walkPath(COURT_NET, feetOf(route.at(-1).place), feetOf(place)));
    route.push({ place, duration: Math.round(way / STROLL.speed * 1000) + rest });
  };
  const walkTo = (points) => { for (const [x, y] of points) go([x, y, "stand"]); };
  if (stop) {
    // Leave the path at the point nearest the resting spot, then return the same way.
    const distance = ([x, y]) => Math.hypot(x - stop[0], y - stop[1]);
    const nearest = COURT_PATH.reduce((best, point, i) => distance(point) < distance(COURT_PATH[best]) ? i : best, 0);
    const approach = COURT_PATH.slice(0, nearest + 1);
    walkTo(approach.slice(1));
    go(stop, ERRAND_MS.min);
    walkTo(approach.reverse());
  } else {
    // Complete the loop once, then follow the first two waypoints back to the door.
    walkTo(Array.from({ length: COURT_PATH.length }, (_, i) => pathPoint(i + 1)));
    walkTo(COURT_PATH.slice(0, 2).reverse());
  }
  route.push({ place: null, duration: 700 });
  return route;
}

// A null place means the agent is at the indoor side of the door. A null step means the trip ended.
export function courtyardStep(route, elapsed) {
  let end = 0;
  for (const step of route) {
    end += step.duration;
    if (elapsed < end) return { place: step.place, end };
  }
  return null;
}

// Turn raw terminal / transcript peek lines into readable activity cards for the web inspector.
const PEEK_RULE_RE = /^[\s─━═┄┅┈┉╭╮╰╯│┃┌┐└┘├┤┬┴┼\-_=·•]+$/;
const PEEK_NOISE_RE = /^(?:\(ctrl\+[a-z][^)]*\)|(?:[└⎿L]\s*)?Allowed by auto mode|(?:shift\+tab|ctrl\+[a-z]|esc to|tab to|enter to|\? for shortcuts|Press Ctrl)\b|[←→↑↓<>\/\s·•]+(?:tabs|select|close|copy all))/i;
const PEEK_TOOL_CALL_RE = /^[•●⏺✓✗⚡]\s*([A-Z][A-Za-z0-9_.-]{1,30})\s*\((.*)$/;
const PEEK_CODEX_TOOL_RE = /^(Ran|Read|Edited|Updated|Created|Searched)\s+(.+)$/;
const PEEK_ALERT_RE = /^(?:⚠|⚠️|Error:|ERROR\b|Heads up,|Permission\b|Rate limit|Usage limit|You have less than)/i;
const PEEK_TREE_RE = /^(?:[└├⎿│]\s*|L\s+(?=\d+:|Running|Shell|Allowed|Error|Exit))/;

export function parsePeekItems(lines) {
  if (!Array.isArray(lines) || !lines.length) return [];
  const items = [];
  const push = (item) => items.push(item);

  for (const raw of lines) {
    const str = String(raw ?? "");
    const trimmed = str.trim();
    if (!trimmed || PEEK_RULE_RE.test(trimmed) || PEEK_NOISE_RE.test(trimmed)) continue;

    if (trimmed.startsWith("[你] ")) {
      push({ kind: "user", title: "你", body: trimmed.slice(4).trim(), details: [] });
      continue;
    }
    if (trimmed.startsWith("[工具] ")) {
      const rest = trimmed.slice(5).trim();
      const sp = rest.indexOf(" ");
      const title = sp > 0 ? rest.slice(0, sp) : rest;
      const body = sp > 0 ? rest.slice(sp + 1).trim() : "";
      push({ kind: "tool", title, body, details: [] });
      continue;
    }
    if (trimmed.startsWith("[助理] ")) {
      push({ kind: "assistant", title: "助理", body: trimmed.slice(5).trim(), details: [] });
      continue;
    }
    if (/^[❯›]\s+\S/.test(trimmed)) {
      push({ kind: "user", title: "你", body: trimmed.replace(/^[❯›]\s+/, ""), details: [] });
      continue;
    }

    const toolMatch = trimmed.match(PEEK_TOOL_CALL_RE);
    if (toolMatch) {
      const body = toolMatch[2].replace(/\)\s*$/, "").trim();
      push({ kind: "tool", title: toolMatch[1], body, details: [] });
      continue;
    }
    const codexTool = trimmed.match(PEEK_CODEX_TOOL_RE);
    if (codexTool) {
      push({ kind: "tool", title: codexTool[1], body: codexTool[2].trim(), details: [] });
      continue;
    }
    if (PEEK_ALERT_RE.test(trimmed)) {
      push({ kind: "alert", title: "提示", body: trimmed.replace(/^⚠\uFE0F?\s*/, ""), details: [] });
      continue;
    }

    const prev = items[items.length - 1];
    const isTreeOrIndented = PEEK_TREE_RE.test(trimmed) || (/^\s{2,}/.test(str) && prev?.kind === "tool");
    if (isTreeOrIndented && prev?.kind === "tool") {
      const clean = trimmed.replace(PEEK_TREE_RE, "").trim();
      if (clean && !PEEK_NOISE_RE.test(clean)) prev.details.push(clean);
      continue;
    }

    const text = trimmed.replace(/^[•●⏺]\s+/, "");
    if (prev?.kind === "assistant" && prev.details.length === 0 && prev._lines < 5) {
      prev.body += `\n${text}`;
      prev._lines++;
    } else {
      push({ kind: "assistant", title: "輸出", body: text, details: [], _lines: 1 });
    }
  }

  return items.slice(-16).map(({ kind, title, body, details }) => {
    const shown = details.slice(0, 3);
    if (details.length > 3) shown.push(`…還有 ${details.length - 3} 行`);
    return { kind, title, body, details: shown };
  });
}

// ---------- status over time ----------
export const STATUS_TIME = { blockedAlarm: 5 * 60e3, overtime: 30 * 60e3, overtimeHeavy: 60 * 60e3, nap: 10 * 60e3 };
// The least time a status shows, so nobody turns round halfway across the room.
export const STATUS_DWELL = 4000;

// Turns reported statuses into the ones to show. Someone who starts or stops waiting for the
// person changes at once; any other change waits until the shown status has had its time.
// Each agent also gets `since`, when its status began: the host's own time when it reports one,
// else when we first saw it. `tracks` goes back in as `prev` next time; `nextAt` is when a change
// held back now is due (Infinity: none).
export function settleStatuses(prev, agents, now, dwell = STATUS_DWELL) {
  const tracks = {};
  let nextAt = Infinity;
  const settled = agents.map((a) => {
    const old = prev?.[a.address];
    const urgent = a.status === "blocked" || old?.status === "blocked";
    if (old && old.status !== a.status && !urgent && now - old.shownAt < dwell) {
      tracks[a.address] = old;
      nextAt = Math.min(nextAt, old.shownAt + dwell);
      return { ...a, status: old.status, since: old.since };
    }
    const same = old?.status === a.status;
    // A host may stamp every report, also of an unchanged status: keep the earliest time.
    const reported = Number.isFinite(a.since) && a.since <= now ? a.since : now;
    const track = same ? { ...old, since: Math.min(old.since, reported) } : { status: a.status, since: reported, shownAt: old ? now : -Infinity };
    tracks[a.address] = track;
    return { ...a, since: track.since };
  });
  return { tracks, agents: settled, nextAt };
}

// Derived flags for one agent. `alarm` = blocked for over 5 min; `overtime` is 0/1/2 for working
// over 30/60 min; `nap` = idle over 10 min.
export function timeFlags(status, since, now) {
  const age = Number.isFinite(since) && Number.isFinite(now) ? Math.max(0, now - since) : 0;
  return {
    age,
    alarm: status === "blocked" && age >= STATUS_TIME.blockedAlarm,
    overtime: status === "working" ? (age >= STATUS_TIME.overtimeHeavy ? 2 : age >= STATUS_TIME.overtime ? 1 : 0) : 0,
    nap: status === "idle" && age >= STATUS_TIME.nap,
  };
}

export function waitText(ms) {
  if (!Number.isFinite(ms) || ms < 60e3) return "";
  const m = Math.floor(ms / 60e3);
  return m < 60 ? `${m} 分鐘` : `${Math.floor(m / 60)} 小時 ${m % 60} 分`;
}

// The roster's mark for a status that has lasted long, or null: { kind, text, tip }. It shares a
// narrow row with a name and a task, so it is short; the tip says it in full.
export function timeBadge(a, now) {
  const f = timeFlags(a.status, a.since, now), t = waitText(f.age), m = Math.floor(f.age / 60e3);
  const short = m < 100 ? `${m} 分` : `${Math.floor(m / 60)} 小時`;
  if (f.alarm) return { kind: "alarm", text: short, tip: `已等待 ${t}` };
  if (f.overtime) return { kind: "overtime", text: short, tip: `加班中，已連續工作 ${t}` };
  if (f.nap) return { kind: "nap", text: "zZz", tip: `打盹中，已閒置 ${t}` };
  return null;
}
// Changes when any mark does, so a clock tick only redraws when there is something new to read.
export const badgeSignature = (agents, now) => agents.map((a) => timeBadge(a, now)?.text ?? "").join("|");
