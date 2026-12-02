import { useEffect, useState } from "react";

// Shows what the agent is doing right now, and for how long.
// text: "Thinking…", "Running run_command npm install", ...   since: timestamp when text last changed
export default function ActivityBar({ text, since, step, max }) {
  const [now, setNow] = useState(Date.now());

  // tick every second so the seconds counter moves
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const secs = Math.max(0, Math.floor((now - since) / 1000));
  const slow = text.startsWith("Thinking") && secs >= 20;

  return (
    <div className="flex items-center gap-2 border-t border-zinc-800 bg-zinc-900 px-3 py-1 text-xs text-zinc-300">
      <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-zinc-600 border-t-blue-400" />
      <span className="min-w-0 flex-1 truncate">
        {text}
        {secs > 0 ? ` ${secs}s` : ""}
        {slow ? " (free models can be slow)" : ""}
      </span>
      {step ? (
        <span className="shrink-0 text-zinc-500">
          step {step}/{max}
        </span>
      ) : null}
    </div>
  );
}
