// export default function ApprovalBar({ req, more, onAnswer }) {
//   const title = String(req.content ?? "").slice(0, 400);

//   return (
//     <div
//       title={title}
//       className="flex min-w-0 items-center gap-2 border-t border-zinc-800 bg-zinc-900 px-2 py-1 text-xs"
//     >
//       <span className="min-w-0 flex-1 truncate">
//         Allow write to{" "}
//         <code className="rounded bg-zinc-800 px-1">{req.path}</code>
//         {more > 0 && (
//           <span className="ml-1 text-zinc-400">(+{more} more)</span>
//         )}
//       </span>
//       <button
//         onClick={() => onAnswer(req.id, true)}
//         className="shrink-0 rounded bg-green-700 px-2 py-1 font-medium hover:bg-green-600"
//       >
//         Allow
//       </button>
//       <button
//         onClick={() => onAnswer(req.id, false)}
//         className="shrink-0 rounded bg-zinc-700 px-2 py-1 font-medium hover:bg-zinc-600"
//       >
//         Deny
//       </button>
//     </div>
//   );
// }

export default function ApprovalBar({ req, more, onAnswer }) {
  const LABELS = {
    write_file: "Allow write to",
    edit_file: "Allow edit to",
    delete_path: "Allow DELETE of",
    move_path: "Allow move of",
    run_command: "Run command",
    start_process: "Start in background",
  };
  const label = LABELS[req.tool] || "Allow";
  const isCommand = req.tool === "run_command" || req.tool === "start_process";
  const target = isCommand
    ? req.cwd
      ? `${req.cwd}: ${req.command}`
      : req.command
    : req.tool === "move_path"
      ? `${req.path} → ${req.to}`
      : req.path;
  const title = String(isCommand ? req.command : (req.content ?? target)).slice(0, 400);

  return (
    <div
      title={title}
      className="flex min-w-0 items-center gap-2 border-t border-zinc-800 bg-zinc-900 px-2 py-1 text-xs"
    >
      <span className="min-w-0 flex-1 truncate">
        {label} <code className="rounded bg-zinc-800 px-1">{target}</code>
        {more > 0 && <span className="ml-1 text-zinc-400">(+{more} more)</span>}
      </span>
      <button
        onClick={() => onAnswer(req.id, true)}
        className="shrink-0 rounded bg-green-700 px-2 py-1 font-medium hover:bg-green-600"
      >
        Allow
      </button>
      <button
        onClick={() => onAnswer(req.id, false)}
        className="shrink-0 rounded bg-zinc-700 px-2 py-1 font-medium hover:bg-zinc-600"
      >
        Deny
      </button>
    </div>
  );
}
