// All command arguments come from validated fields or the server's own installed-tool list.
// Dependencies are injected so tests never launch or interrupt real terminals.
import { STYLES } from '../logic.js';
const addressOK = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(value);
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }

export async function dispatchText(terminal, text, hc, pause = (ms) => new Promise((ok) => setTimeout(ok, ms))) {
  const before = JSON.parse(await hc(["get", terminal, "--json"]));
  const resting = ["idle", "done"].includes(before.status?.state ?? before.status);
  await hc(["send", terminal, text]);
  if (!resting) return;
  await pause(500);
  const after = JSON.parse(await hc(["get", terminal, "--json"]));
  const state = after.status?.state ?? after.status;
  if (["idle", "done"].includes(state) && (after.turn ?? 0) <= (before.turn ?? 0)) await hc(["keys", terminal, "enter"]);
}

export function createOfficeActions({ hc, herdr, readState, knownAgents, updateShared, writeTalk, invalidate, pause, openMinutes, openFolder, startMeeting, stopMeeting }) {
  return async (action, body) => {
    if (!body || typeof body !== "object" || Array.isArray(body)) fail("bad body");
    if (action === 'set-roster-group') {
      if (!['project', 'flat'].includes(body.mode)) fail('bad roster mode');
      await updateShared((shared) => { shared['office.rosterGroup'] = body.mode; });
      invalidate();
      return { ok: true, mode: body.mode };
    }
    if (action === 'set-style') {
      if (typeof body.style !== 'string' || !STYLES.some((style) => style.id === body.style)) fail('bad style');
      await updateShared((shared) => { shared['office.style'] = body.style; });
      invalidate();
      return { ok: true, style: body.style };
    }
    if (action === "start-meeting") {
      if (!startMeeting) fail("目前模式不支援召開會議", 501);
      const state = await readState();
      if (state.demo) fail("預覽模式不會操作真的 Agent", 409);
      const topic = typeof body.topic === "string" ? body.topic.trim() : "";
      const rounds = Number(body.rounds ?? 2);
      const participants = Array.isArray(body.participants) ? [...new Set(body.participants)] : [];
      if (!topic || topic.length > 500) fail("請輸入討論題目");
      if (!Number.isInteger(rounds) || rounds < 1 || rounds > 3) fail("輪數必須是 1 到 3");
      if (participants.length < 2 || participants.length > 6 || participants.some((a) => !addressOK(a))) fail("請選擇 2 到 6 位參與同事");
      const valid = new Set(state.agents.filter((a) => a.source !== "standalone").map((a) => a.address));
      if (participants.some((a) => !valid.has(a))) fail("僅支援 Herdr 裡的同事參與會議", 400);
      await startMeeting({ topic, rounds, participants, state });
      invalidate();
      return { ok: true };
    }
    if (action === "stop-meeting") {
      if (!stopMeeting) fail("目前模式不支援結束會議", 501);
      const state = await readState();
      if (state.demo) fail("預覽模式不會操作真的 Agent", 409);
      if (!state.meeting) fail("目前沒有進行中的會議", 404);
      await stopMeeting(state.meeting);
      invalidate();
      return { ok: true };
    }
    if (action === "open-minutes" || action === "dispatch-minutes") {
      const state = await readState(), m = state.meeting;
      if (state.demo) fail("預覽模式不會操作真的 Agent", 409);
      if (!m || body.id !== m.id) fail("會議已更新，請重新開啟紀錄", 409);
      if (action === "open-minutes") { await openMinutes(m); return { ok: true }; }
      if (!Array.isArray(body.indices) || body.indices.some((i) => !Number.isInteger(i) || !m.actions?.[i])) fail("bad actions");
      const sent = [], failed = [];
      for (const i of new Set(body.indices)) {
        const a = m.actions[i];
        try {
          if (!addressOK(a.address) || !m.participants.includes(a.address) || typeof a.task !== 'string' || !a.task.trim() || a.task.length > 3000) fail('bad action');
          const target = state.agents.find((x) => x.address === a.address);
          if (!target || ['blocked', 'tired'].includes(target.status)) fail('Agent 無法接收派工');
          const live = JSON.parse(await hc(['get', a.address, '--json']));
          if (live.state !== 'live' || ['blocked', 'error'].includes(live.status?.state ?? live.status)) fail('Agent 無法接收派工');
          await dispatchText(a.address, a.task, hc, pause);
          await writeTalk({ at: Date.now(), from: 'you', to: a.address, text: a.task.slice(0, 120) });
          sent.push(i); invalidate(a.address);
        } catch (e) { failed.push({ index: i, error: e.message }); }
      }
      return { ok: failed.length === 0, sent, failed };
    }
    if (!["focus", "dispatch", "rename", "pin", "peek", "interrupt", "kill", "start-agent", "open-folder"].includes(action)) fail("not found", 404);
    const terminal = body.terminal;
    if (action !== "start-agent" && !addressOK(terminal)) fail("bad terminal");
    if (action === "dispatch" && (typeof body.text !== "string" || !body.text.trim() || body.text.length > 3000)) fail("bad text");
    if (action === "rename" && (typeof body.name !== "string" || body.name.length > 20 || /[\r\n\x00]/.test(body.name))) fail("bad name");
    if (action === "pin" && typeof body.pinned !== "boolean") fail("bad pinned");
    if (action === "start-agent" && (typeof body.space !== "string" || !body.space || body.space.length > 200
      || !Number.isInteger(body.seat) || body.seat < 0 || body.seat > 4096
      || !Number.isInteger(body.cap) || body.cap < 1 || body.cap > 24
      || (body.key !== undefined && typeof body.key !== "string")
      || (body.task !== undefined && (typeof body.task !== "string" || body.task.length > 3000)))) fail("bad start parameters");
    const state = await readState();
    if (state.demo) fail("預覽模式不會操作真的 Agent", 409);
    const agentObj = action !== "start-agent" ? state.agents.find((a) => a.address === terminal) : null;
    if (action !== "start-agent") {
      const targets = [...state.agents.map((a) => a.address), ...Object.values(state.interns ?? {}).flat().filter((x) => x.kind === "hc").map((x) => x.id)];
      if (!targets.includes(terminal)) fail("找不到這個 Agent", 404);
    }
    if (action === "open-folder") {
      if (!openFolder) fail("不支援開啟資料夾", 501);
      if (!agentObj?.cwd) fail("這個 Agent 沒有工作資料夾", 404);
      await openFolder(agentObj.cwd);
    } else if (action === "dispatch") {
      if (agentObj?.source === "standalone") fail("此同事由外部工具啟動，無法直接派工", 400);
      await dispatchText(terminal, body.text.trim(), hc, pause);
      await writeTalk({ at: Date.now(), from: "you", to: terminal, text: body.text.trim().slice(0, 120) });
    } else if (action === "rename") {
      const trimmed = body.name.trim();
      if (agentObj?.source === "standalone") {
        await updateShared((shared) => {
          const map = { ...(shared["office.names"] ?? {}) };
          if (trimmed) map[terminal] = trimmed; else delete map[terminal];
          shared["office.names"] = map;
        });
      } else await hc(["label", terminal, `office.name=${trimmed}`]);
    }
    else if (action === "interrupt") await hc(["interrupt", terminal]);
    else if (action === "focus" || action === "peek" || action === "pin" || action === "kill") {
      const verb = { focus: "agent.focus", peek: "terminal.peek", pin: "terminal.pin", kill: "terminal.kill" }[action];
      await herdr(["do", verb, "--terminal", terminal, ...(action === "pin" ? ["--pinned", String(body.pinned)] : [])]);
    } else if (action === "start-agent") {
      const space = state.spaces.find((s) => s.id === body.space);
      if (!space) fail("找不到這個 Space");
      const programs = await knownAgents(), program = body.key ? programs.find((p) => p.key === body.key) : programs[0];
      if (!program) fail("沒有可用的 Agent");
      const lease = { space: space.id, seat: body.seat, cap: body.cap, until: Date.now() + 60000 };
      await updateShared((shared) => {
        const held = (shared["office.reserved"] ?? []).filter((r) => r.until > Date.now());
        if (held.some((r) => r.cap === lease.cap && r.seat === lease.seat)) fail("這個空位已有人預約", 409);
        shared["office.reserved"] = [...held, lease];
      });
      try {
        await herdr(["do", "tab.new", "--space", space.id, ...(space.folder ? ["--folder", space.folder] : []),
          "--argv", JSON.stringify(program.run), "--focus", "true", ...(body.task?.trim() ? ["--task", body.task.trim()] : [])]);
      } catch (error) {
        await updateShared((shared) => { shared["office.reserved"] = (shared["office.reserved"] ?? []).filter((r) => !(r.space === lease.space && r.cap === lease.cap && r.seat === lease.seat && r.until === lease.until)); });
        throw error;
      }
    }
    invalidate(terminal);
    return { ok: true };
  };
}
