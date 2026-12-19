import { spawn } from "node:child_process";
import path from "node:path";

const root = process.cwd();
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const children = [
  spawn(pnpm, ["run", "dev:server"], { cwd: root, stdio: "inherit", windowsHide: true }),
  spawn(pnpm, ["run", "dev:web"], { cwd: root, stdio: "inherit", windowsHide: true })
];

const shutdown = () => {
  for (const child of children) child.kill();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
for (const child of children) {
  child.once("exit", (code) => {
    if (code && code !== 0) shutdown();
  });
}
