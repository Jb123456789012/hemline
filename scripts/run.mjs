// Starts the Python backend and the Next.js frontend together, and stops both together.
//   node scripts/run.mjs         production build, rebuilt when the source has changed
//   node scripts/run.mjs --dev   auto-reload for both servers
//   add --no-open to skip opening the browser
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const backend = join(root, "backend");
const frontend = join(root, "frontend");
const windows = process.platform === "win32";
const mac = process.platform === "darwin";
// The installed app: already built, with its own Python and Node.js, and watched by windows/Tray.cs or mac/App.swift.
const installed = existsSync(join(frontend, "server.js"));
const python = process.env.HEMLINE_PYTHON ?? join(backend, ".venv", windows ? "Scripts/python.exe" : "bin/python");
const next = join(frontend, "node_modules", "next", "dist", "bin", "next");
const dev = process.argv.includes("--dev");
const WEB_PORT = Number(process.env.HEMLINE_PORT ?? 3000);
const API_PORT = Number(process.env.HEMLINE_API_PORT ?? 8765); // also set in frontend/next.config.ts
// Every device on the network can open the app, unless phones are switched off in the Windows app.
const HOST = process.env.HEMLINE_LOCAL === "1" ? "127.0.0.1" : "0.0.0.0";

const children = [];
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || !child.pid) continue;
    if (windows) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  }
  const alive = () => children.filter((child) => child.pid && child.exitCode === null && child.signalCode === null);
  if (windows || !alive().length) process.exit(code);
  // They get a moment to finish. The next start needs their ports, so none may stay behind.
  const began = Date.now();
  setInterval(() => {
    if (alive().length && Date.now() - began > 5000) for (const child of alive()) child.kill("SIGKILL");
    if (!alive().length) process.exit(code);
  }, 50);
}

function fail(message) {
  console.error(`\n${message}\n`);
  stop(1);
}

function start(name, command, args, cwd, env = {}) {
  if (stopping) return;
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"] });
  child.on("error", (error) => fail(`The ${name} could not start: ${error.message}`));
  child.on("exit", (code) => !stopping && fail(`The ${name} stopped unexpectedly (code ${code}). The messages above say why.`));
  children.push(child);
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "0.0.0.0");
  });
}

function newestChange(path) {
  if (!existsSync(path)) return 0;
  const info = statSync(path);
  if (!info.isDirectory()) return info.mtimeMs;
  return Math.max(0, ...readdirSync(path).map((name) => newestChange(join(path, name))));
}

function buildIfNeeded() {
  const built = newestChange(join(frontend, ".next", "BUILD_ID"));
  const sources = ["src", "public", "package-lock.json", "next.config.ts", "tsconfig.json"];
  if (built > Math.max(...sources.map((name) => newestChange(join(frontend, name))))) return;
  console.log("Building the app. This happens after an install or update.\n");
  const result = spawnSync(process.execPath, [next, "build"], { cwd: frontend, stdio: "inherit" });
  if (result.status !== 0) fail("The build failed. The messages above say why.");
}

async function answers(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}

/** Whether both servers of an earlier start are up. */
async function isRunning() {
  return (await answers(`http://127.0.0.1:${API_PORT}/api/health`)) && (await answers(`http://127.0.0.1:${WEB_PORT}/api/health`));
}

function openBrowser() {
  if (!windows || process.argv.includes("--no-open")) return;
  spawn("cmd", ["/c", "start", "", `http://localhost:${WEB_PORT}`], { stdio: "ignore", detached: true }).unref();
}

async function waitFor(url, name) {
  for (let i = 0; i < 180; i++) {
    if (await answers(url)) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  fail(`The ${name} did not answer within three minutes.`);
  await new Promise(() => {}); // until everything has stopped
}

function phoneAddresses() {
  const found = { lan: [], tailscale: [] };
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    for (const { family, internal, address } of entries ?? []) {
      if (family !== "IPv4" || internal || address.startsWith("169.254.")) continue;
      const [a, b] = address.split(".").map(Number);
      if (a === 100 && b >= 64 && b < 128) found.tailscale.push(address); // Tailscale's address range
      else if (!/vethernet|virtualbox|vmware|docker|wsl/i.test(name)) found.lan.push(address);
    }
  }
  return found;
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
process.on("SIGHUP", () => stop(0));

// A Mac doesn't end these programs when the Mac app that started them crashes, so they watch it themselves.
if (mac && process.env.HEMLINE_SETUP) {
  const parent = process.ppid;
  setInterval(() => process.ppid !== parent && stop(0), 1000).unref();
}

if (process.argv.includes("--check-closed")) {
  // Setup replaces files that a running app has open.
  if (await isRunning()) fail("Hemline is open. Close its window, then run this again.");
  process.exit(0);
}
if (!existsSync(python) || !(installed || existsSync(next))) fail(installed ? `Some of Hemline's files are missing. ${mac ? "Download Hemline again and drag it to Applications." : "Run Hemline-Setup.exe again."}` : "The app isn't installed yet. Run install.bat first.");
if (await isRunning()) {
  console.log("\nHemline is already running in another window. Opening it.\n");
  openBrowser();
  process.exit(0);
}
for (const [port, name] of [[WEB_PORT, "app"], [API_PORT, "backend"]]) {
  if (await portIsFree(port)) continue;
  fail(`Port ${port}, which the ${name} needs, is in use by another program. Close that program, or restart the computer, and try again.`);
}
if (!dev && !installed) buildIfNeeded();

start(
  "backend",
  python,
  ["-m", "uvicorn", "app.main:app", "--host", mac ? "127.0.0.1" : HOST, "--port", String(API_PORT), "--no-access-log", ...(dev ? ["--reload", "--reload-dir", "app"] : [])],
  backend,
  { PYTHONUTF8: "1" },
);
await waitFor(`http://127.0.0.1:${API_PORT}/api/health`, "backend");
if (installed) start("frontend", process.execPath, [join(frontend, "server.js")], frontend, { NODE_ENV: "production", HOSTNAME: HOST, PORT: String(WEB_PORT) });
else start("frontend", process.execPath, [next, dev ? "dev" : "start", "-H", HOST, "-p", String(WEB_PORT)], frontend);
await waitFor(`http://127.0.0.1:${WEB_PORT}/api/health`, "frontend");

const { lan, tailscale } = phoneAddresses();
const line = "-".repeat(60);
console.log(`\n${line}\nHemline is running.\n`);
console.log(`  On this computer:    http://localhost:${WEB_PORT}`);
if (HOST !== "127.0.0.1") for (const address of lan) console.log(`  Phone, same Wi-Fi:   http://${address}:${WEB_PORT}`);
if (HOST !== "127.0.0.1") for (const address of tailscale) console.log(`  Phone, Tailscale:    http://${address}:${WEB_PORT}`);
if (!installed) console.log(`\nKeep this window open. Press Ctrl+C or close it to stop.\n${line}\n`);

openBrowser();
