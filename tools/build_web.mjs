import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const localTsc = resolve(root, "node_modules", ".bin", "tsc");

if (!existsSync(localTsc)) {
  console.error("TypeScript is not installed yet.");
  console.error("Run `npm install` in the project root, then run `npm run build:web` again.");
  process.exit(1);
}

const result = spawnSync(localTsc, ["--project", "web/tsconfig.json"], {
  cwd: root,
  stdio: "inherit",
});

process.exit(result.status ?? 1);
