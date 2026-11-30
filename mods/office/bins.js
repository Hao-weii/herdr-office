// No Node imports: usable by both the embedded GPUI runtime and the desktop server.
export const absoluteBin = (path) => typeof path === "string" && (/^\//.test(path) || /^[A-Za-z]:[\\/]/.test(path));

export function executableCandidates(name, { configured = {}, platform = "", home = "", localAppData = "", path = [], execPath } = {}) {
  const windows = /win/i.test(platform), file = windows ? `${name}.exe` : name;
  const join = (dir, base) => `${dir.replace(/[\\/]$/, "")}/${base}`;
  const dirs = [...path, ...(windows
    ? [
        localAppData && join(localAppData, "Programs/herdr-core"),
        localAppData && join(localAppData, "Programs/herdr-app"),
        localAppData && join(localAppData, "Programs/nodejs"),
        home && join(home, "AppData/Local/Programs/herdr-core"),
        home && join(home, "AppData/Local/Programs/herdr-app"),
        "C:/Program Files/nodejs",
      ]
    : [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        home && join(home, ".local/bin"),
        home && join(home, ".volta/bin"),
        home && join(home, ".fnm/current/bin"),
        home && join(home, ".nvm/current/bin"),
        "/Applications/Herdr.app/Contents/MacOS",
      ])];
  return [...new Set([configured[name], name === "node" ? execPath : null, ...dirs.filter(Boolean).map((dir) => join(dir, file))].filter(absoluteBin))];
}

// Cache configuration and resolved commands for this runtime. Failed config reads fall back
// to well-known install directories and finally PATH command lookup.
export function createBinResolver({ readConfig, exists, ...options }) {
  let config;
  const resolved = new Map();
  return (name) => {
    if (!resolved.has(name)) resolved.set(name, (async () => {
      config ??= Promise.resolve().then(readConfig).catch(() => ({}));
      const value = (await config) ?? {};
      for (const candidate of executableCandidates(name, { ...options, home: options.home || value.home, localAppData: options.localAppData || value.localAppData, configured: value })) {
        try { if (await exists(candidate)) return candidate; } catch { /* next candidate */ }
      }
      return name;
    })());
    return resolved.get(name);
  };
}
