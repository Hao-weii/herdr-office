import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("GPUI shell, tool badges, roster hover links, rack halos and queue sign geometry", () => {
  execFileSync(process.execPath, ["--experimental-vm-modules", fileURLToPath(new URL("./panel-fixture.mjs", import.meta.url))], { stdio: "pipe" });
});
