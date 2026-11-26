const { streamChat } = require("./llm");
const { toolSchemas, runTool } = require("./tools");

const MAX_STEPS = 8; // safety cap so a confused model can't loop forever

// emit(event, payload) sends events to the UI
async function runAgent({
  messages,
  model,
  apiKey,
  provider,
  baseUrl,
  workspaceRoot,
  emit,
  requestApproval,
  runCommand,
  startProcess,
  stopProcess,
}) {
  const convo = [...messages]; // local copy: tool messages live only for this turn
  const tools = workspaceRoot ? toolSchemas : undefined;
  const turn = Date.now().toString(36); // NEW: makes card ids unique across questions
  let failures = 0; // tool errors in a row

  for (let step = 0; step < MAX_STEPS; step++) {
    const { content, toolCalls } = await streamChat({
      provider,
      baseUrl,
      messages: convo,
      model,
      apiKey,
      tools,
      onToken: (t) => emit("chat:token", t),
    });

    if (!toolCalls.length) return; // no tool requested → the answer is final

    // the model's message that contains the tool requests
    convo.push({
      role: "assistant",
      content: content || null,
      tool_calls: toolCalls,
    });

    for (const [i, call] of toolCalls.entries()) {
      const uiId = `${turn}-${step}-${i}`; // CHANGED: includes the turn id
      const name = call.function.name;

      let args;
      let result;
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        args = {};
        result = "Error: the tool arguments were not valid JSON";
      }

      emit("tool:start", { id: uiId, name, args });
      result ??= await runTool(name, args, workspaceRoot, {
        requestApproval,
        runCommand, // CHANGED: terminal is passed to the tools
        startProcess,
        stopProcess,
      });
      emit("tool:result", {
        id: uiId,
        ok: !result.startsWith("Error:"),
        preview: result.slice(0, 400),
      });

      convo.push({ role: "tool", tool_call_id: call.id, name, content: result });
      failures = result.startsWith("Error:") ? failures + 1 : 0;
      if (failures >= 3) {
        throw new Error(
          "Stopped: 3 tool calls failed in a row. Expand the red cards to see why, then give a more specific instruction.",
        );
      }
    }
  }

  throw new Error(
    `Stopped after ${MAX_STEPS} tool rounds without a final answer. Try a more specific question.`,
  );
}

module.exports = { runAgent };
