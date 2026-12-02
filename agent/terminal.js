// const { spawn } = require("child_process");

// function killTree(child) {
//   if (process.platform === "win32") {
//     spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
//       windowsHide: true,
//     });
//   } else {
//     try {
//       process.kill(-child.pid, "SIGKILL"); // the whole process group, not just the shell
//     } catch {
//       child.kill("SIGKILL");
//     }
//   }
// }
// function runCommand(
//   command,
//   { cwd, timeoutMs = 300_000, onData = () => {} } = {},
// ) {
//   return new Promise((resolve) => {
//     // stdin "ignore": commands that wait for typed input end instead of hanging
//     const child = spawn(command, {
//       cwd,
//       detached: process.platform !== "win32",
//       shell: true,
//       windowsHide: true,
//       stdio: ["ignore", "pipe", "pipe"],
//     });
//     let output = "";
//     let timedOut = false;

//     const push = (chunk) => {
//       const text = chunk.toString();
//       output += text;
//       onData(text);
//     };
//     child.stdout.on("data", push);
//     child.stderr.on("data", push);

//     const timer = setTimeout(() => {
//       timedOut = true;
//       killTree(child);
//     }, timeoutMs);

//     child.on("error", (err) => {
//       clearTimeout(timer);
//       resolve({ code: -1, output: output + err.message, timedOut });
//     });
//     child.on("close", (code) => {
//       clearTimeout(timer);
//       resolve({ code: code ?? -1, output, timedOut });
//     });
//   });
// }

// module.exports = { runCommand, killTree };

const { spawn } = require("child_process");

function killTree(child) {
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
      windowsHide: true,
    });
  } else {
    try {
      process.kill(-child.pid, "SIGKILL"); // the whole process group, not just the shell
    } catch {
      child.kill("SIGKILL");
    }
  }
}

function runCommand(
  command,
  { cwd, timeoutMs = 60_000, onData = () => {}, signal } = {},
) {
  return new Promise((resolve) => {
    // stdin "ignore": commands that wait for typed input end instead of hanging
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let timedOut = false;
    let aborted = false;

    const push = (chunk) => {
      const text = chunk.toString();
      output += text;
      onData(text);
    };
    child.stdout.on("data", push);
    child.stderr.on("data", push);

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);

    // NEW: the Stop button cancels the command through this signal
    const onAbort = () => {
      aborted = true;
      killTree(child);
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });

    const finish = (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ code, output, timedOut, aborted });
    };
    child.on("error", (err) => {
      output += err.message;
      finish(-1);
    });
    child.on("close", (code) => finish(code ?? -1));
  });
}

module.exports = { runCommand, killTree };
