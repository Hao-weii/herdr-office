// Record executable paths while the installer still has the person's shell PATH.
import { accessSync, constants, mkdirSync, readFileSync, statSync, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { absoluteBin, executableCandidates } from "../mods/office/bins.js";

export function setupEnv({ appDir = process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app"),
  dryRun = false, env = process.env, platform = process.platform, home = homedir(), execPath = process.execPath,
  log = console.log } = {}) {
  const file = join(appDir, "data", "office", "env.json");
  let configured = {};
  try { configured = JSON.parse(readFileSync(file, "utf8")); } catch { /* first installation */ }
  const result = { home, localAppData: env.LOCALAPPDATA ?? "" };
  for (const name of ["node", "hc"]) {
    // Installer PATH takes precedence over a previously recorded installation.
    const candidates = executableCandidates(name, { platform, home, localAppData: env.LOCALAPPDATA,
      path: (env.PATH ?? "").split(platform === "win32" ? ";" : delimiter), execPath });
    if (absoluteBin(configured[name])) candidates.push(configured[name]);
    result[name] = candidates.find((path) => {
      try { accessSync(path, platform === "win32" ? constants.F_OK : constants.X_OK); return statSync(path).isFile(); }
      catch { return false; }
    }) ?? null;
  }
  log(`[env] ${dryRun ? "would write" : "write"} ${file}: ${JSON.stringify(result)}`);
  if (!dryRun) {
    mkdirSync(join(appDir, "data", "office"), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(result, null, 2) + "\n");
    renameSync(`${file}.tmp`, file);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), index = args.indexOf("--app-dir");
  if (index >= 0 && !args[index + 1]) throw new Error("--app-dir requires a path");
  setupEnv({ dryRun: args.includes("--dry-run"), appDir: index >= 0 ? args[index + 1] : undefined });
}
