// const ICONS = { list_dir: "📁", read_file: "📄", write_file: "📝" };
const ICONS = {
  list_dir: "📁",
  read_file: "📄",
  write_file: "📝",
  search_files: "🔍",
  edit_file: "✏️",
  delete_path: "🗑️",
  move_path: "➡️",
  get_problems: "🩺",
  run_command: "⌨️",
  start_process: "🚀",
  stop_process: "🛑",
};

export default function ToolCard({ call }) {
  const border =
    call.status === "error"
      ? "border-red-700"
      : call.status === "done"
        ? "border-green-700"
        : "border-yellow-600";
  const badge =
    call.status === "running" ? "⏳" : call.status === "done" ? "✓" : "✗";

  return (
    <details
      className={`mr-6 rounded-lg border bg-zinc-950 px-3 py-2 text-xs ${border}`}
    >
      <summary className="cursor-pointer select-none">
        {ICONS[call.name] ?? "🔧"} {call.name}{" "}
        <span className="text-zinc-400">
          {call.args?.command ?? call.args?.path ?? call.args?.from ?? call.args?.query ?? call.args?.name ?? "."}
        </span>
        <span className="float-right">{badge}</span>
      </summary>
      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-zinc-400">
        {call.preview ?? "running…"}
      </pre>
    </details>
  );
}
