import { memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { socket } from "../bridge";

// `backend/index.js` or `src/app.js:42` -> clickable file link
const FILE_RE =
  /^([\w@.\-\/\\]+\.(?:jsx?|tsx?|mjs|cjs|json|md|css|scss|html|vue|svelte|py|java|go|rs|c|cpp|h|cs|php|rb|sql|ya?ml|toml|xml|sh|txt|gradle|ini|cfg|lock))(?::(\d+))?$/i;

const textOf = (n) =>
  !n
    ? ""
    : n.type === "text"
      ? n.value
      : (n.children || []).map(textOf).join("");

function FileLink({ path, line }) {
  return (
    <button
      type="button"
      title="Open in editor"
      onClick={() => socket.emit("file:open", { path, line })}
      className="rounded bg-zinc-900 px-1 py-0.5 font-mono text-[0.85em] text-sky-300 underline decoration-dotted underline-offset-2 hover:bg-zinc-700"
    >
      {path}
      {line ? `:${line}` : ""}
    </button>
  );
}

function CodeBlock({ language, text, children }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    socket.emit("clipboard:copy", { text });
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="my-2 overflow-hidden rounded-md border border-zinc-700 bg-zinc-950">
      <div className="flex items-center justify-between bg-zinc-800 px-2 py-1 text-[11px] text-zinc-400">
        <span>{language || "code"}</span>
        <button
          type="button"
          onClick={copy}
          className="rounded px-1.5 py-0.5 hover:bg-zinc-700 hover:text-zinc-100"
        >
          {copied ? "Copied ✓" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-2 text-xs leading-relaxed">
        {children}
      </pre>
    </div>
  );
}

const components = {
  h1: ({ children }) => (
    <h3 className="mb-1 mt-3 text-base font-semibold text-zinc-50">
      {children}
    </h3>
  ),
  h2: ({ children }) => (
    <h3 className="mb-1 mt-3 text-sm font-semibold text-zinc-50">{children}</h3>
  ),
  h3: ({ children }) => (
    <h4 className="mb-1 mt-2 text-sm font-semibold text-zinc-100">
      {children}
    </h4>
  ),
  h4: ({ children }) => (
    <h4 className="mb-1 mt-2 text-sm font-medium text-zinc-100">{children}</h4>
  ),
  p: ({ children }) => <p className="my-1.5 leading-relaxed">{children}</p>,
  strong: ({ children }) => (
    <strong className="font-semibold text-zinc-50">{children}</strong>
  ),
  ul: ({ children }) => (
    <ul className="my-1.5 list-disc space-y-0.5 pl-5">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1.5 list-decimal space-y-0.5 pl-5">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  a: ({ href, children }) => (
    <a href={href} className="text-blue-400 underline hover:text-blue-300">
      {children}
    </a>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-zinc-600 pl-3 text-zinc-400">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-zinc-700" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="min-w-full border-collapse text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-zinc-700 bg-zinc-800 px-2 py-1 text-left font-semibold">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-zinc-700 px-2 py-1">{children}</td>
  ),

  // fenced code blocks: <pre><code>
  pre: ({ node, children }) => {
    const codeEl = node?.children?.find((c) => c.tagName === "code");
    const classes = codeEl?.properties?.className;
    const cls = Array.isArray(classes)
      ? classes.join(" ")
      : String(classes || "");
    const language = /language-([\w-]+)/.exec(cls)?.[1] || "";
    return (
      <CodeBlock
        language={language}
        text={textOf(codeEl || node).replace(/\n$/, "")}
      >
        {children}
      </CodeBlock>
    );
  },

  // inline code (blocks are handled by `pre` above)
  code: ({ className, children }) => {
    const text = String(children);
    const isBlock = /language-/.test(className || "") || text.includes("\n");
    if (isBlock)
      return <code className={`font-mono ${className || ""}`}>{children}</code>;

    const m = FILE_RE.exec(text.trim());
    if (m)
      return <FileLink path={m[1]} line={m[2] ? Number(m[2]) : undefined} />;

    return (
      <code className="rounded bg-zinc-900 px-1 py-0.5 font-mono text-[0.85em] text-amber-200">
        {children}
      </code>
    );
  },
};

function Markdown({ text }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {text}
    </ReactMarkdown>
  );
}

export default memo(Markdown);
