const { streamChat } = require("./llm");
const { toolSchemas, runTool } = require("./tools");

const READ_ONLY = new Set(["list_dir", "read_file", "search_files", "get_problems"]);
const CONTEXT_BUDGET_CHARS = 160_000;

function checkStop(signal) {
  if (signal?.aborted) {
    const err = new Error("Stopped");
    err.name = "AbortError";
    throw err;
  }
}

function compact(convo) {
  const size = (m) =>
    (typeof m.content === "string" ? m.content.length : 0) +
    (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0);
  let total = convo.reduce((n, m) => n + size(m), 0);
  if (total <= CONTEXT_BUDGET_CHARS) return;
  const toolIdx = convo.map((m, i) => (m.role === "tool" ? i : -1)).filter((i) => i >= 0);
  for (const i of toolIdx.slice(0, -6)) {
    if (total <= CONTEXT_BUDGET_CHARS) break;
    const before = convo[i].content.length;
    if (before > 200) {
      convo[i] = {
        ...convo[i],
        content: "[earlier output omitted to save space; call the tool again if you need it]",
      };
      total -= before - convo[i].content.length;
    }
  }
}

async function runAgent({
  messages,
  model,
  apiKey,
  workspaceRoot,
  emit,
  requestApproval,
  runCommand,
  startProcess,
  stopProcess,
  getProblems,
  provider,
  baseUrl,
  signal,
  maxSteps = 25,
}) {
  const convo = [...messages];
  const tools = workspaceRoot ? toolSchemas : undefined;
  const turn = Date.now().toString(36);
  const onToken = (t) => emit("chat:token", t);
  const seen = new Map();
  let failures = 0;

  const callModel = () => {
    compact(convo);
    return streamChat({ provider, baseUrl, apiKey, messages: convo, model, tools, onToken, signal });
  };

  const wrapUp = async (instruction, fallback) => {
    checkStop(signal);
    convo.push({ role: "user", content: instruction });
    const { content } = await callModel();
    if (!content.trim()) onToken(fallback);
  };

  for (let step = 0; step < maxSteps; step++) {
    checkStop(signal);
    emit("agent:step", { step: step + 1, max: maxSteps });

    const { content, toolCalls } = await callModel();
    if (!toolCalls.length) return;

    convo.push({ role: "assistant", content: content || null, tool_calls: toolCalls });

    let giveUp = false;
    for (const [i, call] of toolCalls.entries()) {
      checkStop(signal);
      const name = call.function.name;

      if (giveUp) {
        convo.push({ role: "tool", tool_call_id: call.id, name, content: "Skipped: too many failures in a row." });
        continue;
      }

      const uiId = `${turn}-${step}-${i}`;
      let args;
      let result;
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        args = {};
        result = "Error: the tool arguments were not valid JSON";
      }

      if (result === undefined && READ_ONLY.has(name)) {
        const sig = `${name}|${call.function.arguments || ""}`;
        const times = (seen.get(sig) ?? 0) + 1;
        seen.set(sig, times);
        if (times > 2) {
          result = "Error: you already made this exact call twice and nothing has changed since. Use what you learned, try something different, or tell the user what is blocking you.";
        }
      }

      emit("tool:start", { id: uiId, name, args });
      result ??= await runTool(name, args, workspaceRoot, {
        requestApproval,
        runCommand,
        startProcess,
        stopProcess,
        getProblems,
      });
      if (!READ_ONLY.has(name)) seen.clear();
      emit("tool:result", {
        id: uiId,
        ok: !result.startsWith("Error:"),
        preview: result.slice(0, 400),
      });

      convo.push({ role: "tool", tool_call_id: call.id, name, content: result });

      failures = result.startsWith("Error:") ? failures + 1 : 0;
      if (failures >= 3) giveUp = true;
    }

    if (giveUp) {
      return wrapUp(
        "Several tool calls failed in a row. Do NOT call any tools now. In 2 to 4 short bullet points say what you were trying to do, what went wrong, and what you suggest next (for example a more specific instruction from the user).",
        "Several steps failed in a row. Expand the red cards to see why, then give a more specific instruction.",
      );
    }
  }

  emit("agent:step", { step: maxSteps, max: maxSteps, limit: true });
  return wrapUp(
    "You have reached the step limit for this turn. Do NOT call any tools. In 2 to 4 short bullet points say what you finished and what is still left, and tell me to reply 'continue' to keep going.",
    "I reached the step limit for one turn. Reply “continue” to keep going.",
  );
}

module.exports = { runAgent };
