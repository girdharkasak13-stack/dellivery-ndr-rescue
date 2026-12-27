# NDR Rescue
`npm start` (Node 22+), open http://localhost:3000. Tests: `npm test`. Eval: `node eval/run.js <samples.jsonl>`.

Env: `TMS_BASE_URL`, `TMS_API_KEY`, `ADMIN_TOKEN`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `EVAL_HOOKS=true`, `REMIND_MIN` (default 30), `AUTO_POLL_MIN` (0 = off), `LLM_COST_INR`.

Customer chat: `/chat?id=<conversation_id>`, linked from the console.

Flow: TMS → client (retry, rate limit, idempotency) → engine (rules, LLM fallback) → chat and ops console → TMS write-back.

See [discovery note](docs/discovery.md) for scope and limitations.
