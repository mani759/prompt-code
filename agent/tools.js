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
const MAX_READ_LINES = 400;
const MAX_READ_BYTES = 60_000;
const MAX_LIST_ENTRIES = 300;

const toPosix = (p) => String(p).replace(/\\/g, "/");

const UNIX_ONLY =
  /(^|[|&;]\s*)(grep|egrep|ls|cat|sed|awk|xargs|head|tail|which|touch|rm|cp|mv|chmod|wc|uniq)(\s|$)|\bfind\s+\S+\s+-(name|iname|type)\b/i;
function assertShellSupported(command) {
  if (process.platform === "win32" && UNIX_ONLY.test(command)) {
    throw new Error(
      "this runs on Windows (cmd.exe), where grep, find, ls, cat, sed and similar Unix commands do not exist. Use the search_files, list_dir and read_file tools to look at the project; use delete_path and move_path to delete or move files; for other tasks use Windows commands.",
    );
  }
}

async function notFoundMessage(root, abs, rel) {
  const rootPath = path.resolve(root);
  let dir = path.dirname(abs);
  while (dir.startsWith(rootPath)) {
    try {
      const names = (await fs.readdir(dir, { withFileTypes: true }))
        .filter((e) => !IGNORED.has(e.name))
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .slice(0, 40);
      const shown = toPosix(path.relative(rootPath, dir)) || ".";
      return `"${rel}" does not exist. "${shown}" contains: ${names.join(", ")}. Use search_files to locate the file.`;
    } catch {
      if (dir === rootPath) break;
      dir = path.dirname(dir);
    }
  }
  return `"${rel}" does not exist. Use search_files or list_dir to find the right path.`;
}

const BLOCKED = [
  /(^|[\\/])\.env(\..*)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /id_rsa/i,
  /(^|[\\/])\.git([\\/]|$)/,
];

function assertAllowed(root, file) {
  const rel = path.relative(path.resolve(root), file);
  if (BLOCKED.some((pattern) => pattern.test(rel))) {
    throw new Error(`Access to "${rel}" is blocked (secrets / git internals)`);
  }
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`"${rel}" is outside the project folder`);
  }
}

const DANGEROUS = [
  /\btaskkill\b[^&|]*(\/im\b|\/fi\b)/i,
  /\bkillall\b/i,
  /\bpkill\b/i,
  /\bformat\s+[a-z]:/i,
  /\brm\s+-\w*r\w*\s+(\/|~)(\s|$)/i,
];
function assertCommandAllowed(command) {
  if (DANGEROUS.some((re) => re.test(command))) {
    throw new Error(
      "This command is blocked for safety (it kills processes by name or can wipe a drive). Use stop_process to stop servers you started.",
    );
  }
}

function safeResolve(root, rel = ".") {
  const rootPath = path.resolve(root);
  const full = path.resolve(rootPath, rel);
  const relative = path.relative(rootPath, full);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`"${rel}" is outside the project folder`);
  }
  return full;
}

async function resolveCwd(root, cwd) {
  if (!cwd) return root;
  const dir = safeResolve(root, cwd);
  const stat = await fs.stat(dir);
  if (!stat.isDirectory()) throw new Error(`"${cwd}" is not a folder`);
  return dir;
}

const fn = (name, description, properties, required = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});
const str = (description) => ({ type: "string", description });
const int = (description) => ({ type: "integer", description });
const bool = (description) => ({ type: "boolean", description });

const toolSchemas = [
  fn("list_dir", 'List files and folders in a directory of the user\'s project. Paths are relative to the project root.', {
    path: str('Directory to list, e.g. "src". Use "." for the project root.'),
  }),
  fn("read_file", "Read a text file of the user's project. Large files come back in chunks of about 400 lines: use start_line and end_line (1-based) to read other parts. Path is relative to the project root.", {
    path: str('File to read, e.g. "package.json" or "src/index.js".'),
    start_line: int("First line to read (1-based). Optional."),
    end_line: int("Last line to read. Optional."),
  }, ["path"]),
  fn("search_files", "Search the user's project. Use query to find text inside files (like grep), and/or name to find files by part of their file name (like find). Skips node_modules, .git and build folders. Works the same on every operating system, so ALWAYS prefer it over shell commands like grep or find.", {
    query: str("Text to look for inside files (case-insensitive)."),
    regex: bool("Treat query as a regular expression. Default false."),
    name: str('Part of a file name, for example ".css" or "Hero".'),
    path: str('Folder to search, relative to the project root. Default ".".'),
    include: str('Only search files with this extension, for example "jsx".'),
  }),
  fn("write_file", "Create a NEW file, or completely rewrite a small file, with the full content. To change part of an existing file use edit_file instead. The user must approve each write.", {
    path: str('File to write, e.g. "src/new.js".'),
    content: str("The complete content of the file."),
  }, ["path", "content"]),
  fn("edit_file", "Replace one exact piece of text in an existing file. old_string must match the file exactly (including indentation) and must be unique in the file unless replace_all is true. Read the file first and copy the text exactly. Prefer this over write_file when changing an existing file. The user must approve each edit.", {
    path: str("File to edit, relative to the project root."),
    old_string: str("The exact existing text to replace."),
    new_string: str("The text to put in its place."),
    replace_all: bool("Replace every occurrence instead of requiring a unique match."),
  }, ["path", "old_string", "new_string"]),
  fn("delete_path", "Delete a file or a folder (with everything inside it). The user must approve each delete.", {
    path: str("File or folder to delete, relative to the project root."),
  }, ["path"]),
  fn("move_path", "Move or rename a file or folder inside the project. The user must approve each move.", {
    from: str("Current path."),
    to: str("New path."),
  }, ["from", "to"]),
  fn("get_problems", "Get the errors and warnings VS Code currently reports (syntax errors, type errors, lint). Use it after editing code to check your work. Pass a path for one file, or leave it empty for the whole project.", {
    path: str("Optional file, relative to the project root."),
  }),
  fn("run_command", "Run a shell command to completion in the project root (or in cwd). It uses the system shell: cmd.exe on Windows, so never use grep, find, ls, cat or sed there. The user must approve every command. It is killed after 60 seconds, so use start_process for servers and watchers. Not for searching or reading files: use search_files, read_file and list_dir.", {
    command: str('The command, for example "npm test".'),
    cwd: str('Optional folder to run in, relative to the project root, e.g. "react-app". Use this instead of "cd".'),
  }, ["command"]),
  fn("start_process", "Start a long-running command (dev server, watcher, e.g. 'npm run dev') in the background in its own terminal tab. It keeps running after this call returns. The user must approve it. Use the cwd argument for subfolders.", {
    name: str('Short label for this process, e.g. "dev".'),
    command: str('The command, e.g. "npm run dev".'),
    cwd: str('Optional folder to run in, relative to the project root, e.g. "react-app".'),
  }, ["name", "command"]),
  fn("stop_process", "Stop a background process that was started with start_process.", {
    name: str('The label used in start_process, e.g. "dev".'),
  }),
];

async function listDir(root, args) {
  const dir = safeResolve(root, args.path || ".");
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") throw new Error(await notFoundMessage(root, dir, args.path || "."));
    throw err;
  }
  const lines = entries
    .filter((e) => !IGNORED.has(e.name))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
  if (!lines.length) return "(empty directory)";
  return lines.slice(0, MAX_LIST_ENTRIES).join("\n") +
    (lines.length > MAX_LIST_ENTRIES ? `\n…(${lines.length - MAX_LIST_ENTRIES} more)` : "");
}

async function readFile(root, args) {
  if (!args.path) throw new Error("path is required");
  const file = safeResolve(root, args.path);
  assertAllowed(root, file);
  let stat;
  try {
    stat = await fs.stat(file);
  } catch (err) {
    if (err.code === "ENOENT") throw new Error(await notFoundMessage(root, file, args.path));
    throw err;
  }
  if (stat.isDirectory()) throw new Error(`"${args.path}" is a directory, use list_dir`);
  if (stat.size > 2_000_000)
    throw new Error(`"${args.path}" is too large to read (${stat.size} bytes). Use search_files to find the part you need.`);

  const text = await fs.readFile(file, "utf8");
  if (text.includes("\u0000")) throw new Error("This looks like a binary file");

  const lines = text.split(/\r?\n/);
  const total = lines.length;
  const from = Math.max(1, Number.parseInt(args.start_line, 10) || 1);
  const wanted = Number.parseInt(args.end_line, 10);
  let to = Number.isFinite(wanted) && wanted >= from
    ? Math.min(wanted, total)
    : Math.min(total, from + MAX_READ_LINES - 1);
  let body = lines.slice(from - 1, to).join("\n");
  if (body.length > MAX_READ_BYTES) {
    body = body.slice(0, MAX_READ_BYTES);
    to = from + body.split("\n").length - 1;
  }
  const partial = from > 1 || to < total;
  const header = partial
    ? `[${args.path}: lines ${from}-${to} of ${total}${to < total ? "; pass start_line/end_line to read more" : ""}]\n`
    : "";
  return header + body;
}

async function writeFile(root, args, ctx) {
  const requestedPath = String(args.path || "");
  if (!requestedPath) return "Error: path is required";
  const abs = safeResolve(root, requestedPath);
  assertAllowed(root, abs);
  const rel = toPosix(path.relative(path.resolve(root), abs));
  const content = String(args.content ?? "");
  const allowed = await ctx.requestApproval({ tool: "write_file", path: rel, content });
  if (!allowed) return "Error: the user declined this write. Do not retry it; ask what they would prefer.";
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, "utf8");
  return `Wrote ${rel} (${Buffer.byteLength(content)} bytes)`;
}

const MAX_MATCHES = 60;
const MAX_FILES_VISITED = 10000;
const MAX_SEARCH_FILE_BYTES = 500_000;

async function searchFiles(root, args) {
  const query = String(args.query ?? "").trim();
  const name = String(args.name ?? "").trim().toLowerCase();
  const ext = String(args.include ?? "").trim().replace(/^\*?\.?/, "").toLowerCase();
  if (!query && !name) throw new Error("give a query (text inside files) or a name (part of a file name)");

  let matcher;
  if (query) {
    if (args.regex) {
      let re;
      try {
        re = new RegExp(query, "i");
      } catch {
        throw new Error("query is not a valid regular expression");
      }
      matcher = (line) => re.test(line);
    } else {
      const needle = query.toLowerCase();
      matcher = (line) => line.toLowerCase().includes(needle);
    }
  }

  const start = safeResolve(root, args.path || ".");
  const rootPath = path.resolve(root);
  const results = [];
  let visited = 0;
  let truncated = false;

  async function walk(dir) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (results.length >= MAX_MATCHES || visited >= MAX_FILES_VISITED) {
        truncated = true;
        return;
      }
      if (IGNORED.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!e.isFile()) continue;
      visited++;
      try {
        assertAllowed(root, full);
      } catch {
        continue;
      }
      const lower = e.name.toLowerCase();
      if (ext && !lower.endsWith("." + ext)) continue;
      if (name && !lower.includes(name)) continue;
      const rel = toPosix(path.relative(rootPath, full));
      if (!query) {
        results.push(rel);
        continue;
      }
      try {
        if ((await fs.stat(full)).size > MAX_SEARCH_FILE_BYTES) continue;
        const text = await fs.readFile(full, "utf8");
        if (text.includes("\u0000")) continue;
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (matcher(lines[i])) {
            results.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 160)}`);
            if (results.length >= MAX_MATCHES) {
              truncated = true;
              break;
            }
          }
        }
      } catch {}
    }
  }

  await walk(start);
  if (!results.length) return query ? `No matches for "${query}".` : "No files found.";
  return results.join("\n") +
    (truncated ? `\n…(stopped at ${MAX_MATCHES} results; narrow the search with path or include)` : "");
}

async function editFile(root, args, ctx) {
  const rel = String(args.path || "");
  if (!rel) return "Error: path is required";
  const oldStr = String(args.old_string ?? "");
  const newStr = String(args.new_string ?? "");
  if (!oldStr) return "Error: old_string is required (copy the exact text to replace; use write_file to create or fully rewrite a file)";
  if (oldStr === newStr) return "Error: old_string and new_string are identical";
  const abs = safeResolve(root, rel);
  assertAllowed(root, abs);
  let text;
  try {
    text = await fs.readFile(abs, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return "Error: " + (await notFoundMessage(root, abs, rel));
    throw err;
  }
  const crlf = text.includes("\r\n");
  const fit = (s) => (crlf ? s.replace(/\r?\n/g, "\r\n") : s);
  const from = fit(oldStr);
  const to = fit(newStr);
  const count = text.split(from).length - 1;
  if (count === 0) return `Error: old_string was not found in "${rel}". Read the file (read_file) and copy the text exactly, including indentation.`;
  if (count > 1 && !args.replace_all) return `Error: old_string appears ${count} times in "${rel}". Include more surrounding lines to make it unique, or set replace_all to true.`;
  const allowed = await ctx.requestApproval({
    tool: "edit_file",
    path: toPosix(path.relative(path.resolve(root), abs)),
    content: `- ${oldStr.split("\n").join("\n- ")}\n+ ${newStr.split("\n").join("\n+ ")}`,
  });
  if (!allowed) return "Error: the user declined this edit. Do not retry it; ask what they would prefer.";
  const updated = args.replace_all ? text.split(from).join(to) : text.replace(from, () => to);
  await fs.writeFile(abs, updated, "utf8");
  return `Edited ${rel}${args.replace_all && count > 1 ? ` (${count} replacements)` : ""}`;
}

async function deletePath(root, args, ctx) {
  const rel = String(args.path || "");
  if (!rel) return "Error: path is required";
  const abs = safeResolve(root, rel);
  if (abs === path.resolve(root)) return "Error: refusing to delete the project folder";
  assertAllowed(root, abs);
  try {
    await fs.stat(abs);
  } catch (err) {
    if (err.code === "ENOENT") return "Error: " + (await notFoundMessage(root, abs, rel));
    throw err;
  }
  const ok = await ctx.requestApproval({ tool: "delete_path", path: toPosix(rel) });
  if (!ok) return "Error: the user declined this delete. Do not retry it.";
  await fs.rm(abs, { recursive: true, force: true });
  return `Deleted ${rel}`;
}

async function movePath(root, args, ctx) {
  const fromRel = String(args.from || "");
  const toRel = String(args.to || "");
  if (!fromRel || !toRel) return "Error: from and to are required";
  const from = safeResolve(root, fromRel);
  const to = safeResolve(root, toRel);
  if (from === path.resolve(root)) return "Error: refusing to move the project folder";
  assertAllowed(root, from);
  assertAllowed(root, to);
  try {
    await fs.stat(from);
  } catch (err) {
    if (err.code === "ENOENT") return "Error: " + (await notFoundMessage(root, from, fromRel));
    throw err;
  }
  const exists = await fs.stat(to).then(() => true, () => false);
  if (exists) return `Error: "${toRel}" already exists. Choose another destination.`;
  const ok = await ctx.requestApproval({ tool: "move_path", path: toPosix(fromRel), to: toPosix(toRel) });
  if (!ok) return "Error: the user declined this move. Do not retry it.";
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rename(from, to);
  return `Moved ${fromRel} to ${toRel}`;
}

async function getProblemsTool(root, args, ctx) {
  if (!ctx.getProblems) return "Error: problems are not available";
  if (args.path) assertAllowed(root, safeResolve(root, String(args.path)));
  return ctx.getProblems(args.path ? String(args.path) : "");
}

async function runCommandTool(root, args, ctx) {
  const command = String(args.command || "").trim();
  if (!command) return "Error: command is required";
  assertCommandAllowed(command);
  assertShellSupported(command);
  if (!ctx.runCommand) return "Error: the terminal is not available";
  const dir = await resolveCwd(root, args.cwd);
  const allowed = await ctx.requestApproval({ tool: "run_command", command, cwd: args.cwd || "" });
  if (!allowed) return "Error: the user declined to run this command. Do not retry it; ask what they would prefer.";
  const { code, output, timedOut } = await ctx.runCommand(command, dir);
  const tail = output.length > 8000 ? "…(earlier output cut)…\n" + output.slice(-8000) : output;
  const header = timedOut
    ? "Error: command timed out after 60s and was killed"
    : code === 0 ? "exit code 0" : `Error: command failed with exit code ${code}`;
  return `${header}\n${tail || "(no output)"}`;
}

function cleanName(value) {
  return String(value || "dev").replace(/[^\w-]/g, "").slice(0, 30) || "dev";
}

async function startProcessTool(root, args, ctx) {
  const name = cleanName(args.name);
  const command = String(args.command || "").trim();
  if (!command) return "Error: command is required";
  assertCommandAllowed(command);
  assertShellSupported(command);
  if (!ctx.startProcess) return "Error: background processes are not available";
  const dir = await resolveCwd(root, args.cwd);
  const allowed = await ctx.requestApproval({ tool: "start_process", name, command, cwd: args.cwd || "" });
  if (!allowed) return "Error: the user declined to start this process. Do not retry it; ask what they would prefer.";
  const r = await ctx.startProcess(name, command, dir);
  const out = r.output.slice(-3000);
  if (r.alreadyRunning) return `Process "${name}" is already running${r.url ? ` at ${r.url}` : ""}. Use stop_process first if it needs a restart.`;
  if (!r.running) return `${r.code === 0 ? "" : "Error: "}process "${name}" exited with code ${r.code}\n${out}`;
  return `Process "${name}" is running${r.url ? ` at ${r.url}` : " (no URL detected yet, it may still be starting)"}. It keeps running in its own terminal tab.\n${out}`;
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
  search_files: searchFiles,
  write_file: writeFile,
  edit_file: editFile,
  delete_path: deletePath,
  move_path: movePath,
  get_problems: getProblemsTool,
  run_command: runCommandTool,
  start_process: startProcessTool,
  stop_process: stopProcessTool,
};

async function runTool(name, args, root, ctx) {
  const fn = implementations[name];
  if (!fn) return `Error: unknown tool "${name}"`;
  try {
    return await fn(root, args, ctx);
  } catch (err) {
    return `Error: ${err.message}`;
  }
}

module.exports = { toolSchemas, runTool, assertAllowed, safeResolve };
