import { spawn } from "node:child_process";
import dotenv from "dotenv";

const mode = process.argv[2] === "start" ? "start" : "dev";
const port = process.argv[3] || "3007";

const loaded = dotenv.config({ path: ".env.reunion.local", override: true });
if (loaded.error) {
  console.error(
    "[reunion] No se encontró .env.reunion.local. Copie .env.reunion.example a .env.reunion.local primero."
  );
  process.exit(1);
}

const isWin = process.platform === "win32";
const child = spawn(
  isWin ? "npx.cmd" : "npx",
  ["next", mode, "-p", port, "-H", "127.0.0.1"],
  {
    cwd: process.cwd(),
    stdio: "inherit",
    shell: isWin,
    env: {
      ...process.env,
      ...loaded.parsed,
    },
  }
);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
