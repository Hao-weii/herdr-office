import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("GPUI modules, five-world controls, activity screens, rack alerts and queue sign geometry", () => {
  execFileSync(process.execPath, ["--experimental-vm-modules", fileURLToPath(new URL("./panel-fixture.mjs", import.meta.url))], { stdio: "pipe" });
});
