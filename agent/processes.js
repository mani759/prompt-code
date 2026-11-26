const { spawn } = require("child_process");
const { killTree } = require("./terminal");

const procs = new Map(); // name → { child, output, running, code }

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g; // terminal color codes
const URL_RE =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d+\S*/i;

function findUrl(text) {
  const match = text.replace(ANSI, "").match(URL_RE);
  return match ? match[0].replace(/[.,;)]+$/, "") : null;
}

// Starts a command and returns after waitMs, or sooner once a URL shows up.
// The process itself keeps running afterwards.
function start(
  name,
  command,
  { cwd, onData = () => {}, onExit = () => {}, waitMs = 10_000 } = {},
) {
  const existing = procs.get(name);
  if (existing?.running) {
    return Promise.resolve({
      running: true,
      code: null,
      output: existing.output.slice(-2000),
      url: findUrl(existing.output),
      alreadyRunning: true,
    });
  }

  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      detached: process.platform !== "win32",
      shell: true,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      // BROWSER=none stops tools from opening a browser tab by themselves
      env: { ...process.env, BROWSER: "none", FORCE_COLOR: "0" },
    });
    const entry = { child, output: "", running: true, code: null };
    procs.set(name, entry);

    let settled = false;
    let timer;
    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        running: entry.running,
        code: entry.code,
        output: entry.output.slice(-3000),
        url: findUrl(entry.output),
      });
    };

    const push = (chunk) => {
      const text = chunk.toString();
      entry.output = (entry.output + text).slice(-20_000);
      onData(text);
      if (!settled && findUrl(entry.output)) setTimeout(settle, 800); // URL seen: report in a moment
    };
    child.stdout.on("data", push);
    child.stderr.on("data", push);

    timer = setTimeout(settle, waitMs);

    child.on("error", (err) => {
      entry.running = false;
      entry.code = -1;
      entry.output += err.message;
      onExit(-1);
      settle();
    });
    child.on("close", (code) => {
      entry.running = false;
      entry.code = code ?? -1;
      onExit(entry.code);
      settle();
    });
  });
}

function stop(name) {
  const entry = procs.get(name);
  if (!entry?.running) return false;
  killTree(entry.child);
  return true;
}

function stopAll() {
  for (const name of procs.keys()) stop(name);
}

function running() {
  return [...procs].filter(([, e]) => e.running).map(([name]) => name);
}

// For the stop_process tool: forgiving about the name.
// "all" stops everything; a wrong or missing name stops the only running process.
function stopByName(name) {
  const names = running();
  const targets =
    name === "all"
      ? names
      : names.includes(name)
        ? [name]
        : names.length === 1
          ? names
          : [];
  targets.forEach((n) => stop(n));
  return { stopped: targets, running: names };
}

module.exports = { start, stop, stopAll, stopByName };
