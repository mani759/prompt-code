// Registry of LLM providers. Adding a provider = adding one entry here.
// type "openai": the provider speaks the OpenAI chat-completions format.

const authHeaders = (key) => (key ? { Authorization: `Bearer ${key}` } : {});

const PROVIDERS = [
  {
    id: "openrouter",
    name: "OpenRouter",
    type: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    needsKey: true,
    publicList: true,
    keyHelp: "https://openrouter.ai/keys",
    extraHeaders: { "X-Title": "PromptCode" },
    filter: (m) => m.raw.supported_parameters?.includes("tools"),
  },
  {
    id: "openai",
    name: "OpenAI",
    type: "openai",
    baseUrl: "https://api.openai.com/v1",
    needsKey: true,
    keyHelp: "https://platform.openai.com/api-keys",
    filter: (m) =>
      /^(gpt-|o\d|chatgpt-)/.test(m.id) &&
      !/(audio|realtime|transcribe|tts|image|embedding|moderation|search|instruct|codex|-pro)/.test(m.id),
  },
  {
    id: "gemini",
    name: "Google Gemini",
    type: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    needsKey: true,
    keyHelp: "https://aistudio.google.com/apikey",
    sendToolName: true,
    listUrl: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    listHeaders: (key) => ({ "x-goog-api-key": key }),
    preferredModels: ["gemini-flash-latest", "gemini-flash-lite-latest"],
    filter: (m) =>
      /^gemini/.test(m.id) &&
      (m.raw.supportedGenerationMethods ? m.raw.supportedGenerationMethods.includes("generateContent") : true) &&
      !/(embedding|image|tts|live|audio|robotics|computer-use)/.test(m.id),
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    type: "openai",
    baseUrl: "https://api.anthropic.com/v1",
    needsKey: true,
    keyHelp: "https://platform.claude.com/settings/keys",
    maxTokens: 16000,
    listPath: "/models?limit=100",
    listHeaders: (key) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }),
    preferredModels: ["claude-sonnet-5-5"],
    fallbackModels: [
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
      { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
      { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
    ],
  },
  {
    id: "opencode-zen",
    name: "OpenCode Zen",
    type: "openai",
    baseUrl: "https://opencode.ai/zen/v1",
    keyId: "opencode",
    needsKey: true,
    publicList: true,
    keyHelp: "https://opencode.ai/zen",
  },
  {
    id: "opencode-go",
    name: "OpenCode Go",
    type: "openai",
    baseUrl: "https://opencode.ai/zen/go/v1",
    keyId: "opencode",
    needsKey: true,
    keyHelp: "https://opencode.ai/zen",
  },
  {
    id: "ollama",
    name: "Ollama (local)",
    type: "openai",
    baseUrl: "http://localhost:11434/v1",
    needsKey: false,
    publicList: true,
    editableUrl: true,
  },
  {
    id: "custom",
    name: "Custom (OpenAI-compatible)",
    type: "openai",
    baseUrl: "",
    needsKey: false,
    publicList: true,
    editableUrl: true,
  },
];

const getProvider = (id) => PROVIDERS.find((p) => p.id === id);
const keyIdOf = (p) => p.keyId || p.id;
const resolveBaseUrl = (p, overrides) =>
  String((overrides && overrides[p.id]) || p.baseUrl || "").trim().replace(/\/+$/, "");

function formatApiError(providerName, status, body) {
  let detail = "";
  try {
    const j = JSON.parse(body);
    const first = Array.isArray(j) ? j[0] : j; // Gemini wraps errors in an array
    detail = first?.error?.message || first?.message || "";
  } catch {
    detail = String(body || "");
  }
  detail = String(detail).replace(/\s+/g, " ").slice(0, 200);
  const text = detail.toLowerCase();

  if (status === 401 || status === 403)
    return `${providerName} rejected the API key. Open settings (⚙) and check it.`;
  // the account has no money on it
  if (status === 402 || /no credits|add credits|insufficient_quota|credit balance/.test(text))
    return `${providerName}: your account has no credits (or billing is not set up). Add credits with ${providerName}, or switch to a free provider or model in settings (⚙).`;
  // quota used up (free tiers have small per-model limits; some models have none)
  if (status === 429 && /quota/.test(text))
    return `${providerName}: the quota for this model is used up. Free tiers have small per-model limits (some models have none). Try another model, wait for the limit to reset, or add billing.`;
  if (status === 429)
    return `${providerName} is rate limiting you. Wait a minute and retry, or pick another model.`;
  if (status === 404)
    return `${providerName} cannot use this model (it may be retired, or not available to your account). Pick another one.${detail ? ` (${detail})` : ""}`;
  if ([500, 502, 503, 504, 529].includes(status))
    return `${providerName} is overloaded or having trouble right now (temporary). Try again in a moment or pick another model.`;
  if ((status === 400 || status === 422) && /tool/.test(text))
    return `${providerName}: this model may not support tool calling, which the agent needs. Pick another model. (${detail})`;
  return `${providerName} request failed (${status})${detail ? `: ${detail}` : ""}`;
}

function networkError(providerName, err) {
  const code = err?.cause?.code || err?.code || "";
  if (code === "ECONNREFUSED")
    return `Could not connect to ${providerName}. Is it running, and is the base URL correct?`;
  return `Could not reach ${providerName}${code ? ` (${code})` : ""}. Check your internet connection and try again.`;
}

async function listModels(provider, { apiKey, baseUrl }) {
  const headers = provider.listHeaders ? provider.listHeaders(apiKey) : authHeaders(apiKey);
  try {
    let res;
    try {
      res = await fetch(provider.listUrl || `${baseUrl}${provider.listPath || "/models"}`, {
        headers,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new Error(networkError(provider.name, err));
    }
    if (!res.ok) throw new Error(formatApiError(provider.name, res.status, await res.text()));

    const json = await res.json();
    const raw = Array.isArray(json)
      ? json
      : Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.models)
          ? json.models
          : null;
    if (!raw) throw new Error(`${provider.name} returned an unexpected model list`);

    const models = raw
      .map((m) => {
        const id = String(m.id ?? m.name ?? "").replace(/^models\//, "");
        const label =
          m.display_name ||
          m.displayName ||
          (typeof m.name === "string" && !m.name.startsWith("models/") ? m.name : id);
        const free = m.pricing
          ? Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0
          : /(:free|-free)$/.test(id);
        return { id, name: label, free, raw: m };
      })
      .filter((m) => m.id && (!provider.filter || provider.filter(m)))
      .sort((a, b) => Number(b.free) - Number(a.free) || a.name.localeCompare(b.name))
      .map(({ id, name, free }) => ({ id, name, free }));

    if (!models.length) throw new Error(`${provider.name} returned no usable models`);
    return models;
  } catch (err) {
    if (provider.fallbackModels) return provider.fallbackModels.map((m) => ({ ...m, free: false }));
    throw err;
  }
}

module.exports = { PROVIDERS, getProvider, keyIdOf, resolveBaseUrl, listModels, formatApiError, networkError };
