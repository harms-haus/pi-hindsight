#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const vp = fileURLToPath(new URL("../node_modules/.bin/vp", import.meta.url));
const result = spawnSync(vp, ["test", "test/smoke.integration.test.ts"], {
  cwd: fileURLToPath(new URL("..", import.meta.url)),
  env: { ...process.env, HINDSIGHT_SMOKE: "1" },
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
