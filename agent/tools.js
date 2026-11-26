const fs = require("fs/promises");
const path = require("path");

const IGNORED = new Set([
  "node_modules",
  ".git",
  "dist",
  "out",
  ".next",
  "__pycache__",
]);
const MAX_READ_BYTES = 100_000;

// Files the model may never read or write.
// If a file's path matches any pattern below, the tool refuses.
const BLOCKED = [
  /(^|[\\/])\.env(\..*)?$/i, // .env, .env.local, ...
  /\.pem$/i, // certificates and private keys
  /\.key$/i,
  /id_rsa/i, // SSH keys
  /(^|[\\/])\.git([\\/]|$)/, // git internals
];

function assertAllowed(root, file) {
  const rel = path.relative(path.resolve(root), file);
  if (BLOCKED.some((pattern) => pattern.test(rel))) {
    throw new Error(`Access to "${rel}" is blocked (secrets / git internals)`);
  }
}

// Commands that kill things by name or wipe a drive. This is a safety net, not a sandbox:
// the user's approval is the real protection.
const DANGEROUS = [
  /\btaskkill\b[^&|]*(\/im\b|\/fi\b)/i, // kills EVERY process with that name, e.g. all of node.exe
  /\bkillall\b/i,
  /\bpkill\b/i,
  /\bformat\s+[a-z]:/i,
  /\brm\s+-\w*r\w*\s+(\/|~)(\s|$)/i, // rm -rf / or ~
];
function assertCommandAllowed(command) {
  if (DANGEROUS.some((re) => re.test(command))) {
    throw new Error(
      "This command is blocked for safety (it kills processes by name or can wipe a drive). Use stop_process to stop servers you started.",
    );
  }
}

// Optional working folder for commands, checked like any other path
async function resolveCwd(root, cwd) {
  if (!cwd) return root;
  const dir = safeResolve(root, cwd);
  const stat = await fs.stat(dir);
  if (!stat.isDirectory()) throw new Error(`"${cwd}" is not a folder`);
  return dir;
}

// What the model is told it can call
const toolSchemas = [
  {
    type: "function",
    function: {
      name: "list_dir",
      description:
        "List files and folders in a directory of the user's project. Paths are relative to the project root.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description:
              'Directory to list, e.g. "src". Use "." for the project root.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read the text contents of a file in the user's project. Path is relative to the project root.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: 'File to read, e.g. "package.json" or "src/index.js".',
          },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Create or overwrite a file in the user's project with the full new content. Path is relative to the project root. Read the file first before changing it, and always send the complete file content, not a partial snippet.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: 'File to write, e.g. "index.html" or "src/index.js".',
          },
          content: {
            type: "string",
            description: "The complete new content of the file.",
          },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description:
        "Run a shell command in the project root using the system shell. The user must approve every command. Commands are killed after 5 minutes, so never start dev servers or watchers. For dev servers or watchers use start_process instead.",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: 'The command, e.g. "npm test"',
          },
          cwd: {
            type: "string",
            description:
              'Optional folder to run in, relative to the project root, e.g. "react-app". Use this instead of "cd".',
          },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "start_process",
      description:
        "Start a long-running command (dev server, watcher, e.g. 'npm run dev') in the background in its own terminal tab. It keeps running after this call returns. The user must approve it. Commands start in the project root. Use the cwd argument for subfolders.",
      parameters: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: 'Short label for this process, e.g. "dev"',
          },
          command: {
            type: "string",
            description: 'The command, e.g. "npm run dev"',
          },
          cwd: {
            type: "string",
            description:
              'Optional folder to run in, relative to the project root, e.g. "react-app". Use this instead of "cd".',
          },
        },
        required: ["name", "command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "stop_process",
      description:
        "Stop a background process that was started with start_process.",
      parameters: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: 'The label used in start_process, e.g. "dev"',
          },
        },
        required: [],
      },
    },
  },
];

// Blocks "../../something" and absolute paths outside the project
function safeResolve(root, rel = ".") {
  const rootPath = path.resolve(root);
  const full = path.resolve(rootPath, rel);
  const relative = path.relative(rootPath, full);
  if (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`"${rel}" is outside the project folder`);
  }
  return full;
}

async function listDir(root, args) {
  const dir = safeResolve(root, args.path || ".");
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const lines = entries
    .filter((e) => !IGNORED.has(e.name))
    .sort(
      (a, b) =>
        Number(b.isDirectory()) - Number(a.isDirectory()) ||
        a.name.localeCompare(b.name),
    )
    .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
  return lines.length ? lines.join("\n") : "(empty directory)";
}

async function readFile(root, args) {
  if (!args.path) throw new Error("path is required");
  const file = safeResolve(root, args.path);
  assertAllowed(root, file); // replaces your old .env check
  const stat = await fs.stat(file);
  if (stat.isDirectory())
    throw new Error(`"${args.path}" is a directory, use list_dir`);

  const handle = await fs.open(file, "r");
  try {
    const buf = Buffer.alloc(Math.min(stat.size, MAX_READ_BYTES));
    await handle.read(buf, 0, buf.length, 0);
    let text = buf.toString("utf8");
    if (text.includes("\u0000"))
      throw new Error("This looks like a binary file");
    if (stat.size > MAX_READ_BYTES)
      text += `\n\n[truncated: showing first ${MAX_READ_BYTES} of ${stat.size} bytes]`;
    return text;
  } finally {
    await handle.close();
  }
}

async function writeFile(root, args, ctx) {
  const requestedPath = String(args.path || "");
  if (!requestedPath) return "Error: path is required";
  const abs = safeResolve(root, requestedPath);
  assertAllowed(root, abs); // replaces your old .env check

  const rel = path.relative(path.resolve(root), abs);
  const content = String(args.content ?? "");
  const allowed = await ctx.requestApproval({
    tool: "write_file",
    path: rel,
    content,
  });
  // starts with "Error:" so the card turns red
  if (!allowed)
    return "Error: the user declined this write. Do not retry it; ask what they would prefer.";

  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, "utf8");
  return `Wrote ${rel} (${Buffer.byteLength(content)} bytes)`;
}

async function runCommandTool(root, args, ctx) {
  const command = String(args.command || "").trim();
  if (!command) return "Error: command is required";
  assertCommandAllowed(command);
  if (!ctx.runCommand) return "Error: the terminal is not available";
  const dir = await resolveCwd(root, args.cwd);

  const allowed = await ctx.requestApproval({
    tool: "run_command",
    command,
    cwd: args.cwd || "",
  });
  if (!allowed)
    return "Error: the user declined to run this command. Do not retry it; ask what they would prefer.";

  const { code, output, timedOut } = await ctx.runCommand(command, dir);
  const tail =
    output.length > 8000
      ? "…(earlier output cut)…\n" + output.slice(-8000)
      : output;
  const header = timedOut
    ? "Error: command timed out after 60s and was killed"
    : code === 0
      ? "exit code 0"
      : `Error: command failed with exit code ${code}`;
  return `${header}\n${tail || "(no output)"}`;
}
function cleanName(value) {
  return (
    String(value || "dev")
      .replace(/[^\w-]/g, "")
      .slice(0, 30) || "dev"
  );
}

async function startProcessTool(root, args, ctx) {
  const name = cleanName(args.name);
  const command = String(args.command || "").trim();
  if (!command) return "Error: command is required";
  assertCommandAllowed(command);
  if (!ctx.startProcess) return "Error: background processes are not available";
  const dir = await resolveCwd(root, args.cwd);

  const allowed = await ctx.requestApproval({
    tool: "start_process",
    name,
    command,
    cwd: args.cwd || "",
  });
  if (!allowed)
    return "Error: the user declined to start this process. Do not retry it; ask what they would prefer.";

  const r = await ctx.startProcess(name, command, dir);
  const out = r.output.slice(-3000);
  if (r.alreadyRunning)
    return `Process "${name}" is already running${r.url ? ` at ${r.url}` : ""}. Use stop_process first if it needs a restart.`;
  if (!r.running)
    return `${r.code === 0 ? "" : "Error: "}process "${name}" exited with code ${r.code}\n${out}`;
  return (
    `Process "${name}" is running${r.url ? ` at ${r.url}` : " (no URL detected yet, it may still be starting)"}. ` +
    `It keeps running in its own terminal tab.\n${out}`
  );
}

async function stopProcessTool(root, args, ctx) {
  if (!ctx.stopProcess) return "Error: background processes are not available";
  const raw = String(args.name ?? "").trim();
  const { stopped, running } = ctx.stopProcess(raw);
  if (stopped.length) return `Stopped: ${stopped.join(", ")}`;
  return running.length
    ? `Error: no process named "${raw}". Running processes: ${running.join(", ")}`
    : "Error: nothing is running that I started. If a server is still up from an earlier session, tell the user to close its terminal tab or stop it themselves. Do not try to kill processes with other commands.";
}

const implementations = {
  list_dir: listDir,
  read_file: readFile,
  write_file: writeFile,
  run_command: runCommandTool,
  start_process: startProcessTool,
  stop_process: stopProcessTool,
};

// Always returns a string. Errors become text so the model can read them and recover.
async function runTool(name, args, root, ctx) {
  const fn = implementations[name];
  if (!fn) return `Error: unknown tool "${name}"`;
  try {
    return await fn(root, args, ctx);
  } catch (err) {
    return `Error: ${err.message}`;
  }
}

module.exports = { toolSchemas, runTool, assertAllowed };
