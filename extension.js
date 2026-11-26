const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const { assertAllowed } = require("./agent/tools");
const crypto = require("crypto");
const {
  PROVIDERS,
  getProvider,
  keyIdOf,
  resolveBaseUrl,
  listModels,
} = require("./agent/providers");
const { runAgent } = require("./agent/loop");
const { runCommand: execCommand } = require("./agent/terminal");
const { AgentTerminal } = require("./agentTerminal");
const processes = require("./agent/processes");

const OS_NAME =
  process.platform === "win32"
    ? "Windows (commands run in cmd.exe)"
    : process.platform === "darwin"
      ? "macOS (commands run in /bin/sh)"
      : "Linux (commands run in /bin/sh)";

function activate(context) {
  console.log("[CodeAgent] activated");
  const provider = new ChatViewProvider(context);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider("codeagent.chat", provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand("codeagent.setApiKey", async () => {
      await provider.promptForKey();
    }),
  );
}

class ChatViewProvider {
  constructor(context) {
    this.context = context;
    this.pending = new Map();
    this.terminal = new AgentTerminal();
    this.processTerminals = new Map(); // name → AgentTerminal
    context.subscriptions.push({
      dispose: () => {
        processes.stopAll(); // never leave servers running after the extension stops
        this.terminal.dispose();
        this.processTerminals.forEach((t) => t.dispose());
      },
    });
    this.lastEditor = vscode.window.activeTextEditor;
    context.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor((e) => {
        if (e) this.lastEditor = e; // keep the last real editor while the chat panel has focus
      }),
    );
  }

  resolveWebviewView(view) {
    this.view = view;
    const dist = vscode.Uri.joinPath(
      this.context.extensionUri,
      "webview",
      "dist",
    );
    view.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    view.webview.html = this.getHtml(view.webview, dist);
    view.webview.onDidReceiveMessage((msg) => this.onMessage(msg));
    view.onDidDispose(() => this.denyAll());
  }
  processTerminal(name) {
    let term = this.processTerminals.get(name);
    if (!term) {
      term = new AgentTerminal(`CodeAgent: ${name}`, {
        onClose: () => processes.stop(name), // closing the tab stops the process
        onInterrupt: () => processes.stop(name), // Ctrl+C too
      });
      this.processTerminals.set(name, term);
    }
    return term;
  }

  // send a message to the React UI
  send(event, payload) {
    this.view?.webview.postMessage({ event, payload });
  }

  // handle messages coming from the React UI
  async onMessage({ event, payload }) {
    console.log("[CodeAgent] received:", event);
    switch (event) {
      case "webview:ready":
        return this.send("connect");
      case "settings:get":
        return this.sendSettings();
      case "settings:setProvider": {
        if (!getProvider(payload?.provider)) return;
        await this.context.globalState.update("provider", payload.provider);
        await this.sendSettings();
        return this.loadModels();
      }
      case "settings:saveKey": {
        const p = getProvider(payload?.provider);
        if (!p) return;
        const key = String(payload.key ?? "").trim();
        const id = keyIdOf(p);
        if (key) {
          await this.context.secrets.store(`apikey:${id}`, key);
        } else {
          await this.context.secrets.delete(`apikey:${id}`);
          if (id === "openrouter")
            await this.context.secrets.delete("openrouter-key");
        }
        await this.sendSettings();
        return this.loadModels();
      }
      case "settings:saveBaseUrl": {
        const p = getProvider(payload?.provider);
        if (!p) return;
        const urls = {
          ...this.state().baseUrls,
          [p.id]: String(payload.baseUrl ?? "").trim(),
        };
        await this.context.globalState.update("baseUrls", urls);
        await this.sendSettings();
        return this.loadModels();
      }
      case "models:list":
        return this.loadModels();
      case "models:select": {
        const s = this.state();
        await this.context.globalState.update("models", {
          ...s.models,
          [s.provider]: String(payload?.model ?? ""),
        });
        return;
      }
      case "ping:test":
        return this.send("ping:result", {
          pong: true,
          workspace:
            vscode.workspace.workspaceFolders?.[0]?.name ?? "(no folder open)",
          time: new Date().toISOString(),
        });
      case "chat:send":
        return this.chat(payload.messages, payload.model);
      case "approval:response":
        return this.resolveApproval(payload);
    }
  }
  requestApproval(req) {
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      this.pending.set(id, resolve);
      this.send("approval:request", { id, ...req });
    });
  }

  resolveApproval({ id, allow }) {
    const resolve = this.pending.get(id);
    if (resolve) {
      this.pending.delete(id);
      resolve(allow === true);
    }
    this.send("approval:done", { id });
  }

  denyAll() {
    for (const resolve of this.pending.values()) resolve(false);
    this.pending.clear();
  }
  currentEditor() {
    const ed = vscode.window.activeTextEditor;
    if (ed) return ed;
    const last = this.lastEditor;
    return last && !last.document.isClosed ? last : undefined;
  }

  // Uses the workspace folder that contains the file you are editing (helps with multi-folder workspaces)
  pickRoot() {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const ed = this.currentEditor();
    const owner = ed && vscode.workspace.getWorkspaceFolder(ed.document.uri);
    return (owner ?? folders[0])?.uri.fsPath;
  }

  // A short text describing what the user has open right now
  editorContext(root) {
    if (!root) return "";

    // path relative to the project, or null if outside it, protected (secrets) or not a real file
    const rel = (uri) => {
      if (!uri || uri.scheme !== "file") return null;
      const r = path.relative(root, uri.fsPath);
      if (!r || r.startsWith("..") || path.isAbsolute(r)) return null;
      try {
        assertAllowed(root, uri.fsPath);
      } catch {
        return null;
      }
      return r.split(path.sep).join("/");
    };

    const lines = [`Project folder: ${path.basename(root)}`];

    // top level of the project, so the model can orient itself without a list_dir call
    try {
      const SKIP = new Set([
        "node_modules",
        ".git",
        "dist",
        "out",
        ".next",
        "__pycache__",
      ]);
      const names = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((e) => !SKIP.has(e.name))
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .slice(0, 60);
      lines.push(`Top level of the project: ${names.join(", ")}`);
    } catch {
      // ignore: the model can still use list_dir
    }

    const ed = this.currentEditor();
    const activePath = ed ? rel(ed.document.uri) : null;
    if (activePath) {
      const doc = ed.document;
      lines.push(
        `Active file: ${activePath} (${doc.languageId}${doc.isDirty ? ", has UNSAVED changes" : ""})`,
      );
      lines.push(`Cursor at line ${ed.selection.active.line + 1}`);
      if (!ed.selection.isEmpty) {
        const text = doc.getText(ed.selection);
        lines.push(
          `Selected text (lines ${ed.selection.start.line + 1}-${ed.selection.end.line + 1}):\n` +
            text.slice(0, 4000) +
            (text.length > 4000 ? "\n…(selection cut)" : ""),
        );
      }
      const errors = vscode.languages
        .getDiagnostics(doc.uri)
        .filter((d) => d.severity === vscode.DiagnosticSeverity.Error)
        .slice(0, 10)
        .map((d) => `line ${d.range.start.line + 1}: ${d.message}`);
      if (errors.length)
        lines.push(
          `Errors VS Code reports in the active file:\n${errors.join("\n")}`,
        );
    } else {
      lines.push(
        "Active file: none (no editor is open, or it is a protected file)",
      );
    }

    const open = new Set();
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (tab.input instanceof vscode.TabInputText) {
          const r = rel(tab.input.uri);
          if (r && r !== activePath) open.add(r);
        }
      }
    }
    if (open.size)
      lines.push(`Other open files: ${[...open].slice(0, 20).join(", ")}`);

    return lines.join("\n");
  }
  // ---- provider settings ----
  state() {
    const gs = this.context.globalState;
    return {
      provider: gs.get("provider", "openrouter"),
      models: gs.get("models", {}),
      baseUrls: gs.get("baseUrls", {}),
    };
  }

  async getKey(provider) {
    const id = keyIdOf(provider);
    let key = await this.context.secrets.get(`apikey:${id}`);
    if (!key && id === "openrouter")
      key = await this.context.secrets.get("openrouter-key");
    return key || "";
  }

  async sendSettings() {
    const s = this.state();
    const providers = [];
    for (const p of PROVIDERS) {
      providers.push({
        id: p.id,
        name: p.name,
        needsKey: p.needsKey,
        editableUrl: !!p.editableUrl,
        keyHelp: p.keyHelp || "",
        defaultBaseUrl: p.baseUrl,
        hasKey: !!(await this.getKey(p)),
      });
    }
    const current = getProvider(s.provider) ?? PROVIDERS[0];
    this.send("settings:state", {
      providers,
      provider: current.id,
      baseUrl: s.baseUrls[current.id] || "",
      model: s.models[current.id] || "",
    });
  }

  async promptForKey() {
    const p = getProvider(this.state().provider) ?? PROVIDERS[0];
    const key = await vscode.window.showInputBox({
      prompt: `${p.name} API key`,
      password: true,
      ignoreFocusOut: true,
    });
    if (key) {
      await this.context.secrets.store(`apikey:${keyIdOf(p)}`, key.trim());
      vscode.window.showInformationMessage(
        `PromptCode: ${p.name} API key saved.`,
      );
      await this.sendSettings();
      await this.loadModels();
    }
  }

  async loadModels() {
    const s = this.state();
    const provider = getProvider(s.provider) ?? PROVIDERS[0];
    const apiKey = await this.getKey(provider);
    const baseUrl = resolveBaseUrl(provider, s.baseUrls);

    if (!baseUrl)
      return this.send(
        "models:list:error",
        "Set the base URL in settings (⚙).",
      );
    if (provider.needsKey && !provider.publicList && !apiKey) {
      return this.send(
        "models:list:error",
        `Add your ${provider.name} API key in settings (⚙) to load models.`,
      );
    }
    try {
      const models = await listModels(provider, { apiKey, baseUrl });
      const saved = s.models[provider.id];
      const preferred = provider.preferredModels?.find((id) =>
        models.some((m) => m.id === id),
      );
      const selectedModel = models.some((m) => m.id === saved)
        ? saved
        : (preferred ?? models[0]?.id ?? saved ?? "");
      this.send("models:list:result", {
        provider: provider.id,
        models,
        selectedModel,
      });
    } catch (err) {
      this.send("models:list:error", err.message);
    }
  }

  async chat(messages, selectedModel) {
    this.denyAll();
    const s = this.state();
    const provider = getProvider(s.provider) ?? PROVIDERS[0];
    const apiKey = await this.getKey(provider);
    const baseUrl = resolveBaseUrl(provider, s.baseUrls);
    const model = String(selectedModel || s.models[provider.id] || "").trim();

    if (provider.needsKey && !apiKey) {
      return this.send(
        "chat:error",
        `No ${provider.name} API key yet. Open settings (⚙) and add one.`,
      );
    }
    if (!baseUrl)
      return this.send(
        "chat:error",
        "Set the base URL for this provider in settings (⚙).",
      );
    if (!model) return this.send("chat:error", "Pick a model first.");

    const workspaceRoot = this.pickRoot();
    const editorCtx = this.editorContext(workspaceRoot);
    try {
      this.send("chat:start");
      await runAgent({
        messages: [
          {
            role: "system",
            content:
              "You are Prompt Code, a coding assistant inside VS Code. If asked who you are, say you are Prompt Code. " +
              "The user's operating system is " +
              OS_NAME +
              "; use commands that work there. " +
              "You can use list_dir, read_file, write_file, run_command, start_process and stop_process. The user approves every write, command and process. " +
              "run_command (project root, killed after 60 seconds) is for commands that finish, like installs and builds. " +
              "For dev servers and watchers (npm run dev, python app.py) ALWAYS use start_process, never run_command; it keeps running in its own terminal tab and you can stop it with stop_process. " +
              "For a subfolder pass the cwd argument (for example react-app) instead of using cd. After starting a server, tell the user the URL and stop; do not keep polling. " +
              "Never kill processes by name (taskkill /IM, killall, pkill). Stop servers only with stop_process; if it says nothing is running, tell the user instead of trying other commands. " +
              "Look at real files before answering and never guess. Paths are relative to the project root. " +
              "When asked to change a file, read it, then call write_file once per file with the complete new content, and do NOT print the code in your reply. " +
              "After the write, reply with 1 to 3 short bullet points saying which file changed and what was added, removed, or restyled. " +
              "Never paste the full file or long code blocks unless the user asks to see the code." +
              "When the user says 'this file', 'the current file', 'the open file', 'my selection' or similar, use the Editor context at the end of this message: it gives you the Active file, the cursor, the selected text and the open files. Read the Active file with read_file using its path from the context. Never say you cannot see which file is open. If the active file has UNSAVED changes, ask the user to save it before you edit it. " +
              "\n\nEditor context (what the user has open right now; it changes between messages):\n" +
              editorCtx,
          },
          ...messages,
        ],
        model,
        apiKey,
        provider,
        baseUrl,
        workspaceRoot,
        emit: (event, payload) => this.send(event, payload),
        requestApproval: (req) => this.requestApproval(req),
        runCommand: async (command, cwd) => {
          this.terminal.show();
          this.terminal.write(`\r\n\x1b[36m$ ${command}\x1b[0m\r\n`);
          const result = await execCommand(command, {
            cwd: cwd ?? workspaceRoot,
            onData: (text) => this.terminal.write(text),
          });
          this.terminal.write(
            `\r\n\x1b[90m[exit code ${result.code}${result.timedOut ? ", timed out" : ""}]\x1b[0m\r\n`,
          );
          return result;
        },
        startProcess: async (name, command, cwd) => {
          const term = this.processTerminal(name);
          term.show();
          term.write(
            `\r\n\x1b[36m$ ${command}\x1b[0m\r\n\x1b[90m(close this tab or press Ctrl+C to stop)\x1b[0m\r\n`,
          );
          const result = await processes.start(name, command, {
            cwd: cwd ?? workspaceRoot,
            onData: (text) => term.write(text),
            onExit: (code) =>
              term.write(
                `\r\n\x1b[90m[process exited with code ${code}]\x1b[0m\r\n`,
              ),
          });
          if (result.running && result.url && !result.alreadyRunning) {
            vscode.window
              .showInformationMessage(
                `${name} is running at ${result.url}`,
                "Open in browser",
              )
              .then((choice) => {
                if (choice === "Open in browser")
                  vscode.env.openExternal(vscode.Uri.parse(result.url));
              });
          }
          return result;
        },
        stopProcess: (name) => processes.stopByName(name),
      });

      this.send("chat:done");
    } catch (err) {
      this.denyAll();
      this.send("chat:error", err.message);
    }
  }

  getHtml(webview, dist) {
    const assetsDir = path.join(dist.fsPath, "assets");
    if (!fs.existsSync(assetsDir)) {
      return `<body style="font-family:sans-serif;padding:12px">
        UI not built yet. Run <code>npm run build</code> inside the
        <code>webview</code> folder, then run “Developer: Reload Webviews”.</body>`;
    }
    const files = fs.readdirSync(assetsDir);
    const js = files.find((f) => f.endsWith(".js"));
    const css = files.find((f) => f.endsWith(".css"));
    const uri = (f) =>
      webview.asWebviewUri(vscode.Uri.joinPath(dist, "assets", f));
    const nonce = crypto.randomBytes(16).toString("hex");

    return `<!doctype html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:;">
${css ? `<link rel="stylesheet" href="${uri(css)}">` : ""}
</head><body><div id="root"></div>
<script type="module" nonce="${nonce}" src="${uri(js)}"></script></body></html>`;
  }
}

module.exports = { activate, deactivate() {} };
