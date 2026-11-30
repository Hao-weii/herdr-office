import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("GPUI archetypes and independent foreground foot labels above actors and below hover cards", () => {
  execFileSync(process.execPath, ["--experimental-vm-modules", fileURLToPath(new URL("./panel-fixture.mjs", import.meta.url))], { stdio: "pipe" });
});
