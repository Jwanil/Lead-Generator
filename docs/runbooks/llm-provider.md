# LLM provider runbook

All model calls go through `LlmProvider` (`packages/integrations/src/llm`). The provider is chosen by `LLM_PROVIDER` (`fake` by default, `claude-code`, or `claude-api`). Switching providers changes no prompts: the same versioned prompts in `packages/prompts/src` (`analyze-needs.v1`, `draft.v1`, `classify-reply.v1`) are used, and every draft and message records the model, provider and prompt version.

Model ids: `claude-sonnet-5-5` for `analyze_needs` and `draft`, `claude-haiku-5-5` for `classify_reply`.

## Pilot: Claude Code CLI

- Set `LLM_PROVIDER=claude-code`. `CLAUDE_CLI_PATH` defaults to `claude`.
- Sign in once on this machine with our own plan (`claude` then `/login`). This is internal use only: never expose it to other people or any public endpoint.
- The CLI runs with tools off (`--tools ""`), no MCP servers (`--strict-mcp-config`) and no saved session. The prompt is sent on stdin, never in argv.
- Plan usage limits show up as a rate-limit error; the queue waits the parsed delay (default 15 minutes) and retries. Control throughput with `LLM_BATCH_SIZE` (default 20) and `LLM_BATCH_INTERVAL_MS` (default 900000).
- Usage is recorded as `claude_code:<task>` with cost 0.

## Production: Claude API

- Set `LLM_PROVIDER=claude-api` and `ANTHROPIC_API_KEY` from the Claude Console. Startup fails with `IntegrationConfigError` if the key is missing.
- Set the monthly USD budget for `claude_api` in Settings (default 50). The budget is checked before each call; usage is recorded as `claude_api:<task>` with an estimated cost.
- Sonnet calls use server-side fallback (beta `server-side-fallback-2026-07-01`); Haiku calls do not.

## Safety

Text from websites and replies is fenced in `<untrusted_data>` and treated as data. LLM output never triggers a send, deletion or suppression change: it is validated with Zod and only stored for human approval.
