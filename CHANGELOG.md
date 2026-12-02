# Changelog

## 0.3.0

- Added `search_files`, `edit_file`, `delete_path`, `move_path`, and `get_problems` tools.
- Added chunked `read_file` output and helpful not-found errors.
- Added a Windows guard that prevents Unix-only grep/find-style commands.
- Added repeat-call and consecutive-failure guards with a friendly wrap-up.
- Added trimming of old tool output to keep conversations within the context budget.
- Added project instruction support for `AGENTS.md`, `.promptcode.md`, `CLAUDE.md`, and `.github/copilot-instructions.md`.
- Reworked the agent instructions for a more reliable autonomous coding workflow.
