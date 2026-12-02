import { useEffect, useRef, useState } from "react";
import { socket } from "./bridge";
import ToolCard from "./components/ToolCard";
import ApprovalBar from "./components/ApprovalBar";
import SettingsPanel from "./components/SettingsPanel";
import ActivityBar from "./components/ActivityBar";
import Markdown from "./components/Markdown";
import "./App.css";

// What the model is told when you press Stop, so it does not resume the cancelled request
const STOPPED_NOTE =
  "(I was stopped by the user before I finished the request above, so it was cancelled. I will not continue it unless the user asks me to.)";

function toApiMessages(msgs) {
  const out = [];
  const add = (role, content) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += "\n\n" + content;
    else out.push({ role, content });
  };
  for (const m of msgs) {
    if (m.role === "info" && m.stopped) add("assistant", STOPPED_NOTE);
    else if ((m.role === "user" || m.role === "assistant") && m.content)
      add(m.role, m.content);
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
  const [activity, setActivity] = useState({ text: "", since: 0 });
  const [stepInfo, setStepInfo] = useState(null);
  const toolLabelRef = useRef("");
  const bottomRef = useRef(null);
  const providerRef = useRef("");

  const addLog = (text) =>
    setLog((l) => [
      ...l.slice(-49),
      `${new Date().toLocaleTimeString()}  ${text}`,
    ]);

  useEffect(() => {
    const setStatus = (text) =>
      setActivity((a) => (a.text === text ? a : { text, since: Date.now() }));
    const clearStatus = () => {
      setActivity({ text: "", since: 0 });
      setStepInfo(null);
    };
    const onConnect = () => setConnected(true);
    const onStart = () => {
      setBusy(true);
      setApprovals({});
      setStepInfo(null);
      setStatus("Thinking…");
      setMessages((m) => [...m, { role: "assistant", content: "" }]);
    };
    const onToken = (t) => {
      // the first text after "Thinking…" means it is writing the reply
      setActivity((a) =>
        a.text.startsWith("Thinking")
          ? { text: "Writing…", since: Date.now() }
          : a,
      );
      setMessages((current) => {
        const copy = [...current];
        const lastIndex = copy.length - 1;
        const last = copy[lastIndex];
        if (last?.role !== "assistant")
          copy.push({ role: "assistant", content: t });
        else copy[lastIndex] = { ...last, content: last.content + t };
        return copy;
      });
    };
    const onDone = () => {
      setBusy(false);
      setApprovals({});
      clearStatus();
    };
    const onToolStart = ({ id, name, args }) => {
      toolLabelRef.current =
        `${name} ${args?.command ?? args?.path ?? args?.name ?? ""}`.trim();
      setStatus(`Running ${toolLabelRef.current}`);
      setMessages((current) => {
        const copy = [...current];
        const last = copy[copy.length - 1];
        if (last?.role === "assistant" && !last.content) copy.pop();
        return [...copy, { role: "tool", id, name, args, status: "running" }];
      });
    };
    const onToolResult = ({ id, ok, preview }) => {
      setStatus("Thinking…"); // the model is called again with the result
      setMessages((current) =>
        current.map((m) =>
          m.role === "tool" && m.id === id
            ? { ...m, status: ok ? "done" : "error", preview }
            : m,
        ),
      );
    };

    const onSettings = (state) => {
      providerRef.current = state.provider;
      setSettings(state);
      setModelsLoading(true);
      setSelectedModel((current) => state.model || current);
    };
    const onModels = ({
      provider,
      models: availableModels,
      selectedModel: initialModel,
    }) => {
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
      clearStatus();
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
    const onApprovalRequest = (req) => {
      setStatus("Waiting for your approval…");
      setApprovals((a) => ({ ...a, [req.id]: req }));
    };
    const onApprovalDone = ({ id }) => {
      setStatus(`Running ${toolLabelRef.current}`);
      setApprovals((a) => {
        const { [id]: _removed, ...rest } = a;
        return rest;
      });
    };
    const onStep = ({ step, max }) => {
      setStepInfo({ step, max });
      setStatus("Thinking…");
    };
    const onStopped = () => {
      setBusy(false);
      setApprovals({});
      clearStatus();
      setMessages((current) => {
        const copy = [...current];
        const last = copy[copy.length - 1];
        if (last?.role === "assistant" && !last.content) copy.pop(); // drop the empty bubble
        const marked = copy.map((m) =>
          m.role === "tool" && m.status === "running"
            ? { ...m, status: "error", preview: "Stopped" }
            : m,
        );
        return [
          ...marked,
          { role: "info", content: "Stopped.", stopped: true },
        ];
      });
    };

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
    socket.on("agent:step", onStep);
    socket.on("chat:stopped", onStopped);

    socket.onAny((event, payload) => {
      if (event === "chat:token" || event === "settings:saveKey") return;
      const extra =
        payload !== undefined ? JSON.stringify(payload).slice(0, 80) : "";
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
      socket.off("agent:step", onStep);
      socket.off("chat:stopped", onStopped);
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
  const stop = () => {
    addLog("⬆ chat:stop");
    socket.emit("chat:stop");
  };

  const currentProvider = settings.providers.find(
    (p) => p.id === settings.provider,
  );
  const needsKeyBanner = currentProvider?.needsKey && !currentProvider.hasKey;
  const freeModels = models.filter((m) => m.free);
  const otherModels = models.filter((m) => !m.free);

  return (
    <div className="flex h-screen flex-col bg-zinc-900 text-zinc-100">
      <header className="flex items-center gap-2 border-b border-zinc-800 p-2">
        <span
          className={`h-3 w-3 rounded-full ${connected ? "bg-green-500" : "bg-red-500"}`}
        />
        <span className="text-sm font-semibold">PromptCode</span>
        <button
          onClick={() => setMessages([])}
          disabled={busy}
          aria-label="New chat"
          title="New chat"
          className="ml-auto rounded px-2 py-1 text-sm hover:bg-zinc-700 disabled:opacity-50"
        >
          ＋
        </button>
        <button
          onClick={() => setSettingsOpen((open) => !open)}
          disabled={busy}
          aria-label="Settings"
          className=" rounded px-2 py-1 text-sm hover:bg-zinc-700 disabled:opacity-50"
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
        <SettingsPanel
          state={settings}
          busy={busy}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {needsKeyBanner && (
        <div className="flex items-center justify-between border-b border-amber-800 bg-amber-950 px-3 py-2 text-xs text-amber-200">
          <span>Add your {currentProvider.name} API key</span>
          <button
            onClick={() => setSettingsOpen(true)}
            className="rounded bg-amber-700 px-2 py-1 text-white"
          >
            Open settings
          </button>
        </div>
      )}

      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {messages.map((m, i) => {
          if (m.role === "tool") return <ToolCard key={i} call={m} />;
          if (m.role === "info")
            return (
              <div key={i} className="text-center text-xs text-zinc-500">
                {m.content}
              </div>
            );
          return (
            <div
              key={i}
              className={`chat-message rounded-lg px-3 py-2 text-sm ${
                m.role === "user"
                  ? "message-user ml-6 whitespace-pre-wrap bg-blue-600"
                  : m.role === "error"
                    ? "message-error whitespace-pre-wrap bg-red-900"
                    : `message-assistant mr-6 bg-zinc-800${busy && i === messages.length - 1 ? " message-streaming" : ""}`
              }`}
            >
              {m.content ? (
                m.role === "assistant" ? (
                  <Markdown text={m.content} />
                ) : (
                  m.content
                )
              ) : busy && i === messages.length - 1 ? (
                <span
                  className="typing-indicator"
                  aria-label="Waiting for reply"
                >
                  <span />
                  <span />
                  <span />
                </span>
              ) : (
                "…"
              )}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
      {busy && activity.text && (
        <ActivityBar
          text={activity.text}
          since={activity.since}
          step={stepInfo?.step}
          max={stepInfo?.max}
        />
      )}

      <details open className="border-t border-zinc-800 bg-black/30 text-xs">
        <summary className="cursor-pointer px-3 py-1 text-zinc-300">
          Event log
        </summary>
        <div className="max-h-28 overflow-y-auto px-3 pb-2 font-mono text-zinc-400">
          {log.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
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
                  <option key={model.id} value={model.id}>
                    {model.name}
                  </option>
                ))}
              </optgroup>
            )}
            {freeModels.length > 0 && otherModels.length > 0 && (
              <optgroup label="Other">
                {otherModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name}
                  </option>
                ))}
              </optgroup>
            )}
            {freeModels.length === 0 &&
              models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
          </select>
        ) : (
          <input
            value={selectedModel}
            onChange={(event) => setSelectedModel(event.target.value)}
            onBlur={(event) => selectModel(event.target.value)}
            onKeyDown={(event) =>
              event.key === "Enter" && selectModel(event.currentTarget.value)
            }
            disabled={busy}
            placeholder={modelsLoading ? "Loading models…" : "type a model ID"}
            className="model-select min-w-0 rounded bg-zinc-800 px-2 py-2 text-sm text-zinc-100 outline-none"
          />
        )}
        {modelsLoading && <span>Loading models…</span>}
        {modelsError && (
          <span className="text-red-400" role="alert">
            {modelsError}
          </span>
        )}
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
          onKeyDown={(e) => {
            if (e.key === "Enter") send();
            if (e.key === "Escape" && busy) stop();
          }}
          placeholder="Ask something…"
          className="min-w-0 flex-1 rounded bg-zinc-800 px-3 py-2 text-sm outline-none"
        />
        {busy ? (
          <button
            onClick={stop}
            className="rounded bg-red-700 px-3 py-2 text-sm font-medium hover:bg-red-600"
          >
            Stop
          </button>
        ) : (
          <button
            onClick={send}
            disabled={!selectedModel}
            className="send-button rounded bg-blue-600 px-3 py-2 text-sm disabled:opacity-50"
          >
            Send
          </button>
        )}
      </div>
    </div>
  );
}
