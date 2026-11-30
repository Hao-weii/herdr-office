import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("GPUI foreground cwd, grouped roster, twelve appearances and off-desk foot labels", () => {
  execFileSync(process.execPath, ["--experimental-vm-modules", fileURLToPath(new URL("./panel-fixture.mjs", import.meta.url))], { stdio: "pipe" });
});
