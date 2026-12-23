# My Night Shift

## Run

Start Omega Studio with `omega dev`; `omega.studio.json` loads the SDK workflow and its custom FCC-native model provider.
To run a request directly and continue the persisted CLI conversation, use:

```powershell
npm run night-shift -- "Summarize the plan for tonight."
```

The app uses FCC at `http://127.0.0.1:8082` through `POST /v1beta/models/{resource}:generateContent`,
with model `gemini/models/gemini-3.1-flash-lite`. `FCC_BASE_URL` can change the port or local path but is
restricted to loopback addresses. If FCC fails, Omega tries `GEMINI_API_KEY_2` and
`GEMINI_API_KEY_3`, then two tested OpenRouter keys using `deepseek/deepseek-v4.1-flash-1214` with
reasoning disabled. `GEMINI_API_KEY` is excluded after a live 403; DeepSeek, Kimi, Anthropic, and
OpenAI are excluded after live quota/authentication failures. These fallbacks can incur provider
charges and send the request and context to those providers. HF is not enabled because there is no
approved model/endpoint mapping. If all active routes fail, the run still fails.

## Shared local environment

The tracked `fcc-gemini-provider.ts`, `omega.agent.json`, and `.env.example` preserve the FCC
loopback endpoint and the fallback order (Gemini keys 2/3, then OpenRouter keys 1/2). Copy
`.env.example` to the ignored `.env` for local credentials; never commit `.env` or real key values.
The ignored project `.env` is loaded in-process by the Omega Studio workflow module and CLI before
provider setup. Launch Claude/FCC CLI or Tyrion with `npm run launch:claude` or `npm run launch:tirion`
so the child process inherits the same environment; exit an already-running instance first, since a
running process cannot receive environment changes. `npm run check:shared-env` reports requested
variable names and presence only. Tyrion's Google profile uses the launcher-provided
`TIRION_GOOGLE_KEY` alias (mapped to the tested `GEMINI_API_KEY_2`) and its default build model is
Gemini 3.1 Flash Lite; the Gemma 4
profiles are removed from its model list. Tyrion's schema does not expose a general multi-key runtime
rotation for Google profiles, so Omega's tested rotation must not be interpreted as Tyrion failover.

The local FCC request API has no caller-selectable Gemini credential parameter. Its Gemini credential
remains managed by FCC; Omega's configured Gemini key rotation uses Google's API directly only after
the FCC request fails. At the latest local check, FCC was not responding on its loopback endpoint.
Tyrion's Google and OpenRouter profiles use environment references, but it does not inherit Omega's
multi-provider request router.

## Local state and checks

- `.omega/night-shift.sqlite` stores conversation history, scoped session state, and runtime traces.
- `.omega/memory.json` stores encrypted Omega memory; its automatically created key stays beside it.
- Runtime traces remain local; automatic external tracing is disabled.

Run the local FCC health preflight without a model call with `npm run check:local-connection`.
`omega first-run status` currently flags this custom non-echo provider as needing a model credential,
even though the FCC route itself requires none; its Windows sandbox check also remains blocked.

Run the trace smoke and focused checks with `npm run trace`, `npm run typecheck`, `npm run check:failover`, `npm run check:persistence`, `npm run validate`,
`npm run workflow:validate`, `npm run eval`, `npm run simulate`, and `npm run framework`.

The local shell sandbox remains explicitly `network: "none"` and is not broadened. Windows cannot enforce that boundary for agent shell commands, so shell execution remains unavailable.
The model transport is separate: it calls the explicit FCC loopback endpoint first and can reach
OpenRouter only when the primary route fails and the backup credential is configured.

## Capability limits

`approval_request`, `search_docs`, and `create_ticket` are still generated placeholders. The eval and
simulation checks exercise model/runtime behavior, not real connector work. `npm run check:scaffold`
continues to block production readiness until those stubs are replaced.

## Night Shift two-agent team

The local maintenance pipeline runs an Omega analyzer, persists its finding and handoff, then runs a
separate Omega executor that can prepare and apply one exact replacement in a test/check file. Each
stage is atomically checkpointed under `runs/<timestamp>_<run-id>/state.json`; timestamped
`events.jsonl` entries record transitions. A process lock prevents overlapping runs, and a restart
resumes the most recent unfinished run without repeating completed stages. An interrupted file
replacement is reconciled by its before/after SHA-256 hashes.

```powershell
npm run check:night-shift-team
npm run night-shift:team -- --fresh
npm run night-shift:team -- --resume latest
npm run night-shift:team -- --target scripts/check-failover.ts
```

The agent target must be a `*.test.*`, `*.spec.*`, or `scripts/check-*` file no larger than 128 KiB.
For this pipeline, Omega uses only the explicitly configured `GEMINI_API_KEY_2`,
`GEMINI_API_KEY_3`, `OPENROUTER_API_KEY`, and `OPENROUTER_API_KEY_2` cloud routes, in that order;
requests include the selected source file and may incur provider charges. The local FCC endpoint and
OpenAI keys are not used by this pipeline. Tirion runs headlessly in an isolated temporary directory
with tools and subagents disabled, receiving only non-sensitive outcome labels, not finding text or
source code. It receives only `GEMINI_API_KEY_2` (or `_3` if `_2` is absent) as its
`TIRION_GOOGLE_KEY`; other credentials are stripped from the child process. SonarQube
is optional: the scanner must be installed and `SONAR_HOST_URL` must point to a loopback server;
only the single target file is copied into its temporary scan directory. Missing tools/configuration
are recorded as skipped rather than passed.

Omega Core's published memory package is `@future-agi/omega-memory` (the requested
`@future-agi/memory` name is not published); it is installed directly alongside
`@future-agi/omega-core` and `@future-agi/omega-sdk`. No `@omega/*` dependency is used.
