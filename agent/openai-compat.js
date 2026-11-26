const { formatApiError, networkError } = require("./providers");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504, 529]);

// Retries short-lived failures (overload, rate limit, dropped connection) up to 2 times.
// Never retries when the account is out of credits or quota.
async function fetchWithRetry(url, init, provider) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, init);
    } catch (err) {
      if (init.signal?.aborted) throw err;
      if (attempt < 2) {
        await sleep([1500, 4000][attempt]);
        continue;
      }
      throw new Error(networkError(provider.name, err));
    }
    if (res.ok) return res;

    const body = await res.text();
    const outOfQuota = /quota|no credits|add credits|insufficient_quota|credit balance/i.test(body);
    if (attempt < 2 && RETRY_STATUSES.has(res.status) && !outOfQuota) {
      const retryAfter = Number(res.headers.get("retry-after")) * 1000;
      await sleep(Math.min(retryAfter || [2000, 5000][attempt], 10_000));
      continue;
    }
    throw new Error(formatApiError(provider.name, res.status, body));
  }
}

function toWire(messages, provider) {
  return messages.map((m) => {
    if (m.role !== "tool") return m;
    const wire = { role: "tool", tool_call_id: m.tool_call_id, content: m.content };
    if (provider.sendToolName && m.name) wire.name = m.name;
    return wire;
  });
}

async function streamChat({ provider, baseUrl, apiKey, messages, model, tools, onToken, signal }) {
  const body = { model, messages: toWire(messages, provider), stream: true };
  if (tools?.length) body.tools = tools;
  if (provider.maxTokens) body.max_tokens = provider.maxTokens;

  const res = await fetchWithRetry(
    `${baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...(provider.extraHeaders || {}),
      },
      body: JSON.stringify(body),
      signal,
    },
    provider,
  );

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  const calls = [];

  const finish = () => ({
    content,
    toolCalls: calls
      .filter(Boolean)
      .map((c, i) => ({ ...c, id: c.id || `call_${i}` })),
  });

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return finish();

      let chunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk.error) {
        const status = Number(chunk.error.code) || res.status;
        throw new Error(formatApiError(provider.name, status, JSON.stringify({ error: chunk.error })));
      }

      const delta = chunk.choices?.[0]?.delta;
      if (delta?.content) {
        content += delta.content;
        onToken(delta.content);
      }

      for (const tc of delta?.tool_calls ?? []) {
        let i = tc.index;
        if (i === undefined) {
          i = tc.id || tc.function?.name ? calls.length : Math.max(0, calls.length - 1);
        }
        calls[i] ??= { id: "", type: "function", function: { name: "", arguments: "" } };
        if (tc.id) calls[i].id = tc.id;
        if (tc.extra_content) calls[i].extra_content = tc.extra_content;
        if (tc.function?.name && !calls[i].function.name) calls[i].function.name = tc.function.name;
        const args = tc.function?.arguments;
        if (args) calls[i].function.arguments += typeof args === "string" ? args : JSON.stringify(args);
      }
    }
  }
  return finish();
}

module.exports = { streamChat };
