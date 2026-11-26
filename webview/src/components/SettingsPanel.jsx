import { useEffect, useState } from "react";
import { socket } from "../bridge";

export default function SettingsPanel({ state, busy, onClose }) {
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(state.baseUrl || "");

  useEffect(() => {
    setBaseUrl(state.baseUrl || "");
  }, [state.baseUrl, state.provider]);

  const current = state.providers.find((p) => p.id === state.provider);
  if (!current) return null;

  const changeProvider = (provider) => {
    if (!busy) socket.emit("settings:setProvider", { provider });
  };

  const saveKey = () => {
    socket.emit("settings:saveKey", { provider: current.id, key });
    setKey("");
  };

  const removeKey = () => {
    socket.emit("settings:saveKey", { provider: current.id, key: "" });
    setKey("");
  };

  const saveBaseUrl = () => {
    socket.emit("settings:saveBaseUrl", {
      provider: current.id,
      baseUrl,
    });
  };

  return (
    <div className="border-b border-zinc-800 bg-zinc-950 p-3 text-xs">
      <div className="mb-3 flex items-center justify-between">
        <span className="font-semibold text-zinc-200">Settings</span>
        <button onClick={onClose} className="rounded px-2 py-1 text-zinc-400 hover:bg-zinc-800" disabled={busy}>
          Close
        </button>
      </div>

      <label className="flex flex-col gap-1 text-zinc-400">
        Provider
        <select
          value={current.id}
          onChange={(e) => changeProvider(e.target.value)}
          disabled={busy}
          className="rounded border border-zinc-700 bg-zinc-800 px-2 py-2 text-zinc-100"
        >
          {state.providers.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>

      <div className="mt-3 flex flex-col gap-1">
        <label className="text-zinc-400">
          API key {!current.needsKey && "(optional)"}
        </label>
        <div className="flex gap-2">
          <input
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            disabled={busy}
            className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-800 px-2 py-2 text-zinc-100"
          />
          <button onClick={saveKey} disabled={busy} className="rounded bg-blue-600 px-2 py-1 text-zinc-100 disabled:opacity-50">
            Save
          </button>
          {current.hasKey && (
            <button onClick={removeKey} disabled={busy} className="rounded border border-zinc-700 px-2 py-1 text-zinc-300">
              Remove
            </button>
          )}
        </div>
        {current.hasKey ? (
          <span className="text-green-400">Key saved</span>
        ) : null}
        {current.keyHelp && (
          <a href={current.keyHelp} className="text-blue-400 underline" target="_blank" rel="noreferrer">
            Get a key
          </a>
        )}
      </div>

      {current.editableUrl && (
        <div className="mt-3 flex flex-col gap-1">
          <label className="text-zinc-400">Base URL</label>
          <div className="flex gap-2">
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={current.defaultBaseUrl}
              disabled={busy}
              className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-800 px-2 py-2 text-zinc-100"
            />
            <button onClick={saveBaseUrl} disabled={busy} className="rounded bg-blue-600 px-2 py-1 text-zinc-100 disabled:opacity-50">
              Save
            </button>
          </div>
          <span className="text-zinc-500">The URL should include /v1 (for example http://localhost:11434/v1).</span>
        </div>
      )}
    </div>
  );
}
