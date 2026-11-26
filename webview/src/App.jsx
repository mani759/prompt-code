import { useEffect, useRef, useState } from "react";
import { socket } from "./bridge";
import ToolCard from "./components/ToolCard";
import ApprovalBar from "./components/ApprovalBar";
import SettingsPanel from "./components/SettingsPanel";
import "./App.css";

function toApiMessages(msgs) {
  const out = [];
  for (const m of msgs) {
    if ((m.role !== "user" && m.role !== "assistant") || !m.content) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += "\n\n" + m.content;
    else out.push({ role: m.role, content: m.content });
  }
  return out;
}

export default function App() {
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState([]);
  const [models, setModels] = useState([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState("");
  const [modelProvider, setModelProvider] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState({
    providers: [],
    provider: "",
    baseUrl: "",
    model: "",
  });
  const [approvals, setApprovals] = useState({});
  const bottomRef = useRef(null);
  const providerRef = useRef("");

  const addLog = (text) =>
    setLog((l) => [
      ...l.slice(-49),
      `${new Date().toLocaleTimeString()}  ${text}`,
    ]);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onStart = () => {
      setBusy(true);
      setApprovals({});
      setMessages((m) => [...m, { role: "assistant", content: "" }]);
    };
    const onToken = (t) =>
      setMessages((current) => {
        const copy = [...current];
        const lastIndex = copy.length - 1;
        const last = copy[lastIndex];
        if (last?.role !== "assistant") copy.push({ role: "assistant", content: t });
        else copy[lastIndex] = { ...last, content: last.content + t };
        return copy;
      });
    const onDone = () => {
      setBusy(false);
      setApprovals({});
    };
    const onToolStart = ({ id, name, args }) =>
      setMessages((current) => {
        const copy = [...current];
        const last = copy[copy.length - 1];
        if (last?.role === "assistant" && !last.content) copy.pop();
        return [...copy, { role: "tool", id, name, args, status: "running" }];
      });
    const onToolResult = ({ id, ok, preview }) =>
      setMessages((current) =>
        current.map((m) =>
          m.role === "tool" && m.id === id
            ? { ...m, status: ok ? "done" : "error", preview }
            : m,
        ),
      );

    const onSettings = (state) => {
      providerRef.current = state.provider;
      setSettings(state);
      setModelsLoading(true);
      setSelectedModel((current) => state.model || current);
    };
    const onModels = ({ provider, models: availableModels, selectedModel: initialModel }) => {
      if (provider !== providerRef.current) return;
      setModelProvider(provider);
      setModels(availableModels);
      setSelectedModel(initialModel || "");
      setModelsLoading(false);
      setModelsError("");
    };
    const onModelsError = (message) => {
      setModelsLoading(false);
      setModelsError(message);
      setModels([]);
    };
    const onError = (e) => {
      setBusy(false);
      setApprovals({});
      setMessages((current) => {
        const copy = [...current];
        const lastIndex = copy.length - 1;
        if (copy[lastIndex]?.role === "assistant" && !copy[lastIndex].content) {
          copy[lastIndex] = { role: "error", content: e };
          return copy;
        }
        return [...copy, { role: "error", content: e }];
      });
    };
    const onApprovalRequest = (req) =>
      setApprovals((a) => ({ ...a, [req.id]: req }));
    const onApprovalDone = ({ id }) =>
      setApprovals((a) => {
        const { [id]: _removed, ...rest } = a;
        return rest;
      });

    socket.on("connect", onConnect);
    socket.on("chat:start", onStart);
    socket.on("chat:token", onToken);
    socket.on("chat:done", onDone);
    socket.on("chat:error", onError);
    socket.on("settings:state", onSettings);
    socket.on("models:list:result", onModels);
    socket.on("models:list:error", onModelsError);
    socket.on("tool:start", onToolStart);
    socket.on("tool:result", onToolResult);
    socket.on("approval:request", onApprovalRequest);
    socket.on("approval:done", onApprovalDone);

    socket.onAny((event, payload) => {
      if (event === "chat:token" || event === "settings:saveKey") return;
      const extra = payload !== undefined ? JSON.stringify(payload).slice(0, 80) : "";
      addLog(`⬇ ${event} ${extra}`);
    });

    socket.emit("webview:ready");
    socket.emit("settings:get");
    socket.emit("models:list");

    return () => {
      socket.off("connect", onConnect);
      socket.off("chat:start", onStart);
      socket.off("chat:token", onToken);
      socket.off("chat:done", onDone);
      socket.off("chat:error", onError);
      socket.off("settings:state", onSettings);
      socket.off("models:list:result", onModels);
      socket.off("models:list:error", onModelsError);
      socket.offAny();
      socket.off("tool:start", onToolStart);
      socket.off("tool:result", onToolResult);
      socket.off("approval:request", onApprovalRequest);
      socket.off("approval:done", onApprovalDone);
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, approvals]);

  const testPing = () => {
    addLog("⬆ ping:test");
    socket.emit("ping:test");
  };
  const answer = (id, allow) => {
    socket.emit("approval:response", { id, allow });
    setApprovals((a) => {
      const { [id]: _removed, ...rest } = a;
      return rest;
    });
  };
  const selectModel = (model) => {
    if (busy) return;
    setSelectedModel(model);
    socket.emit("models:select", { model });
  };
  const send = () => {
    if (!input.trim() || busy || !selectedModel) return;
    const next = [...messages, { role: "user", content: input }];
    setMessages(next);
    setInput("");
    addLog("⬆ chat:send");
    socket.emit("chat:send", {
      messages: toApiMessages(next),
      model: selectedModel,
    });
  };

  const currentProvider = settings.providers.find((p) => p.id === settings.provider);
  const needsKeyBanner =
    currentProvider?.needsKey && !currentProvider.hasKey;
  const freeModels = models.filter((m) => m.free);
  const otherModels = models.filter((m) => !m.free);

  return (
    <div className="flex h-screen flex-col bg-zinc-900 text-zinc-100">
      <header className="flex items-center gap-2 border-b border-zinc-800 p-2">
        <span className={`h-3 w-3 rounded-full ${connected ? "bg-green-500" : "bg-red-500"}`} />
        <span className="text-sm font-semibold">PromptCode</span>
        <button
          onClick={() => setSettingsOpen((open) => !open)}
          disabled={busy}
          aria-label="Settings"
          className="ml-auto rounded px-2 py-1 text-sm hover:bg-zinc-700 disabled:opacity-50"
        >
          ⚙
        </button>
        <button
          onClick={testPing}
          className="rounded bg-zinc-700 px-2 py-1 text-xs hover:bg-zinc-600"
        >
          Test ping
        </button>
      </header>

      {settingsOpen && (
        <SettingsPanel state={settings} busy={busy} onClose={() => setSettingsOpen(false)} />
      )}

      {needsKeyBanner && (
        <div className="flex items-center justify-between border-b border-amber-800 bg-amber-950 px-3 py-2 text-xs text-amber-200">
          <span>Add your {currentProvider.name} API key</span>
          <button onClick={() => setSettingsOpen(true)} className="rounded bg-amber-700 px-2 py-1 text-white">
            Open settings
          </button>
        </div>
      )}

      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {messages.map((m, i) => {
          if (m.role === "tool") return <ToolCard key={i} call={m} />;
          return (
            <div
              key={i}
              className={`chat-message whitespace-pre-wrap rounded-lg px-3 py-2 text-sm ${
                m.role === "user"
                  ? "message-user ml-6 bg-blue-600"
                  : m.role === "error"
                    ? "message-error bg-red-900"
                    : `message-assistant mr-6 bg-zinc-800${busy && i === messages.length - 1 ? " message-streaming" : ""}`
              }`}
            >
              {m.content ||
                (busy && i === messages.length - 1 ? (
                  <span className="typing-indicator" aria-label="Waiting for reply">
                    <span /><span /><span />
                  </span>
                ) : "…")}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <details open className="border-t border-zinc-800 bg-black/30 text-xs">
        <summary className="cursor-pointer px-3 py-1 text-zinc-300">Event log</summary>
        <div className="max-h-28 overflow-y-auto px-3 pb-2 font-mono text-zinc-400">
          {log.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      </details>

      <label className="model-picker flex flex-col gap-1 border-t border-zinc-800 px-2 pt-2 text-xs text-zinc-400">
        Model - {currentProvider?.name || "Provider"}
        {models.length > 0 ? (
          <select
            aria-label="Model"
            className="model-select min-w-0 rounded bg-zinc-800 px-2 py-2 text-sm text-zinc-100 outline-none"
            disabled={modelsLoading || busy}
            onChange={(event) => selectModel(event.target.value)}
            value={selectedModel}
          >
            {freeModels.length > 0 && (
              <optgroup label="Free">
                {freeModels.map((model) => (
                  <option key={model.id} value={model.id}>{model.name}</option>
                ))}
              </optgroup>
            )}
            {freeModels.length > 0 && otherModels.length > 0 && (
              <optgroup label="Other">
                {otherModels.map((model) => (
                  <option key={model.id} value={model.id}>{model.name}</option>
                ))}
              </optgroup>
            )}
            {freeModels.length === 0 && models.map((model) => (
              <option key={model.id} value={model.id}>{model.name}</option>
            ))}
          </select>
        ) : (
          <input
            value={selectedModel}
            onChange={(event) => setSelectedModel(event.target.value)}
            onBlur={(event) => selectModel(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && selectModel(event.currentTarget.value)}
            disabled={busy}
            placeholder={modelsLoading ? "Loading models…" : "type a model ID"}
            className="model-select min-w-0 rounded bg-zinc-800 px-2 py-2 text-sm text-zinc-100 outline-none"
          />
        )}
        {modelsLoading && <span>Loading models…</span>}
        {modelsError && <span className="text-red-400" role="alert">{modelsError}</span>}
      </label>

      {Object.values(approvals).length > 0 && (
        <ApprovalBar
          req={Object.values(approvals)[0]}
          more={Object.values(approvals).length - 1}
          onAnswer={answer}
        />
      )}
      <div className="flex gap-2 border-t border-zinc-800 p-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          placeholder="Ask something…"
          className="min-w-0 flex-1 rounded bg-zinc-800 px-3 py-2 text-sm outline-none"
        />
        <button
          onClick={send}
          disabled={busy || !selectedModel}
          className="send-button rounded bg-blue-600 px-3 py-2 text-sm disabled:opacity-50"
        >
          {busy ? "…" : "Send"}
        </button>
      </div>
    </div>
  );
}
