// Remembers what was read from files, so a server that looks every second only parses what
// changed. Parsed values are kept per file until its mtime or size changes; folder scans are kept
// for a few seconds. Callers must not modify the values they get back.

const SCAN_MS = 5000;
const KEEP_MS = 60 * 60000;

export function createFileCache({ scanMs = SCAN_MS, keepMs = KEEP_MS } = {}) {
  const files = new Map(), scans = new Map();
  return {
    // `st` is a stat taken before reading: if the file grows meanwhile, the next stat differs and
    // the file is read again. Failed reads are not remembered.
    async read(kind, path, st, now, load) {
      const key = `${kind}\0${path}`, old = files.get(key);
      if (old && old.mtimeMs === st.mtimeMs && old.size === st.size) { old.usedAt = now; return old.value; }
      const value = await load();
      files.set(key, { mtimeMs: st.mtimeMs, size: st.size, usedAt: now, value });
      return value;
    },
    async scan(key, now, load, ttl = scanMs) {
      const old = scans.get(key);
      if (old && now >= old.at && now - old.at < ttl) return old.value;
      const value = await load();
      scans.set(key, { at: now, value });
      return value;
    },
    // Look at the folders again next time, e.g. when a hook reports a session that just started.
    forgetScans() { scans.clear(); },
    prune(now) {
      for (const [key, entry] of files) if (now - entry.usedAt > keepMs) files.delete(key);
      for (const [key, entry] of scans) if (now - entry.at > keepMs) scans.delete(key);
    },
    get size() { return files.size; },
  };
}
