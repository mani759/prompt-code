# PromptCode

Works on Windows, macOS and Linux. Requires VS Code 1.93 or newer.

An AI coding agent in your VS Code sidebar. It can read your project, write files, run commands and start dev servers, and it asks for your approval before anything changes.

## Setup

1. Click the **PromptCode** icon in the activity bar.
2. Open **⚙ settings**, pick a provider and paste **your own API key**.
3. Pick a model and start chatting.

Your key is stored in VS Code's encrypted secret storage on your machine and is sent only to the provider you chose.

## Providers

| Provider          | Notes                                                                 |
| ----------------- | --------------------------------------------------------------------- |
| OpenRouter        | Has free models (limited requests per day)                            |
| Google Gemini     | Free tier available through Google AI Studio; limits differ per model |
| OpenAI            | Needs prepaid API credits                                             |
| Anthropic Claude  | Needs prepaid API credits                                             |
| OpenCode Zen / Go | Some models are free; some use other endpoints and may not work       |
| Ollama (local)    | Free, runs on your computer, no key needed                            |
| Custom            | Any OpenAI-compatible server (enter its base URL)                     |

**API credits are separate from chat subscriptions.** A ChatGPT Plus or Claude.ai subscription does not include API credit. Add credits on the provider's developer site.

## What the agent can do

- Search and read project files, and edit, write, delete or move files with your approval.
- Run commands that finish and start or stop development servers in background terminals.
- Check errors and warnings reported by VS Code.
- Follow project instructions from `AGENTS.md`, `.promptcode.md`, `CLAUDE.md`, or `.github/copilot-instructions.md` in the project root.

## Privacy

- PromptCode has **no server of its own** and **no telemetry**. Nothing is sent to the extension's author.
- - Your messages, the contents of any files or command output the agent reads, and a short summary of your editor (the name of the active file, your open file names, any text you have selected, and the project's top-level folder list) are sent **directly from your computer to the provider you choose** (OpenRouter, OpenAI, Google Gemini, Anthropic, OpenCode, or your own server). That provider's privacy policy applies, and free tiers may use your data differently from paid ones, so check before using it on private code.
- Contents of project instruction files such as `AGENTS.md`, `.promptcode.md`, `CLAUDE.md`, and `.github/copilot-instructions.md` are sent to the chosen provider.
- With **Ollama (local)**, nothing leaves your machine.
- Your API keys are stored in VS Code's encrypted secret storage on your computer and are sent only to the provider they belong to.
- The agent cannot read files like `.env`, private keys or `.git`.

## Safety

- Every file write, command and background process needs your approval (Allow / Deny).
- Files like `.env`, private keys and `.git` are blocked from the agent.
- Commands that kill processes by name or wipe a drive are blocked.
- Commands run on your machine with your permissions. Read each command before you click Allow.

## Known limitations

- Free models and free tiers are rate limited and sometimes busy; some models handle multi-step tool use poorly. Try another model if one struggles.
- Dev servers started by the agent are stopped when you close the editor. After a crash, one may keep running; stop it from your own terminal.

## Troubleshooting

- **"No credits" / "quota used up":** add credits or billing with the provider, or switch to a free provider or model.
- **"Could not reach ...":** check your internet connection.
- **No models in the list:** check the key, then type a model ID manually.
