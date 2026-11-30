import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("GPUI module graph, extracted views and demand-driven timer work together", () => {
  execFileSync(process.execPath, ["--experimental-vm-modules", fileURLToPath(new URL("./panel-fixture.mjs", import.meta.url))], { stdio: "pipe" });
});
