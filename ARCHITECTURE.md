# Architecture

TMS (polling) -> TMS client -> conversation engine -> customer chat / ops console -> TMS write-back

- server/tms.js, limiter.js: retries, 30 req/min limit, pagination, idempotency keys
- server/understand.js: rules first, Gemini only when rules find nothing
- server/engine.js, messages.js: fixed flows and replies in 4 languages; confirm before every write
- server/app.js: HTTP server, eval hooks, ops API, reminder, polling
- public/: ops console (index.html) and customer chat (chat.html)

## Decisions
- The LLM only classifies; code decides what is said and written.
- Node's built-in http server, no framework.
- State is in memory: a restart loses chats and the STOP list. A database is the next step.
