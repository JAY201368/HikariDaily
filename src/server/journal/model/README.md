# Public inference boundary

Trusted server services import this module. Account model APIs use their own tables, version, encryption identity and cancellation map.

`callSiteModel` accepts an explicit `generationRunId`, `requestId`, activity `configVersion`, `operation`, `allowedWriteKeys` and trusted `responseSchema`. A V3 edition uses its checkpoint run ID and a separate request ID for each call. Only the trusted caller supplies write keys. `review` requires an empty list, and `writeScope` returns the validated, frozen grant. The `prompt: { system, user }` carries trusted instructions and validated public weather, model and knowledge evidence. HTTP `json_schema` sends the two messages verbatim and supplies the schema in `response_format`. HTTP `json_object` and `text` append the complete schema to the explicit user message. The Codex stdin prompt joins the two strings with a blank line and supplies the schema through the existing runtime. Legacy `input` and `instructions` continue to build the original JSON envelope. The response preserves exact model text for downstream checks on keys and draft shapes. Plain JSON and a single complete JSON code fence reach that downstream parser, which owns duplicate-key detection and per-key validation.

`generateStructured<T>` remains the whole-edition entry. It sends the output Schema with the request, parses plain JSON, validates the complete Zod contract and returns `StructuredResult<T>`. Its `onSchemaRejected` callback receives bounded parsed values for the existing content revision path. Each gateway invocation can authorize a single dispatch. Duplicate run/request pairs are rejected while in flight. Durable receipt tracking and HTTP batch admission belong to the caller. Codex can perform bounded connection/authentication recovery within its pinned runtime and single call deadline.

The safe receipt identifies the activity version, profile and revision, requested operation and output mode. It distinguishes pre-dispatch failure, possible dispatch (Codex authorization sent to the supervisor), and observed local dispatch (HTTP request handed to the TLS connection or Codex launched). It carries dispatch wait, recorded Codex credential-lock wait, provider duration, response byte count and exchange completeness, normalized HTTP status, finish reason and Retry-After deadline when available. For SSE, `responseBytes` records all bytes delivered to the reader, including a chunk that triggers a limit. `responseComplete` records whether the reader reached `[DONE]` within its limits. Execution metadata records provider, requested and observed model/effort, runtime identity and recognized token counts. Usage distinguishes undispatched, unknown, partial and reported counts. Codex 0.165.0 observations leave model and effort null and use the sum of reported input and output tokens for total.

The private `onOriginal` callback receives bounded, untrusted HTTP body bytes or Codex agent text with a completeness flag. For HTTP it retains at most the first 256 KiB. A successful SSE exchange can have `responseComplete: true` in the receipt and `complete: false` in its truncated audit copy. Treat copies as private inputs to the caller's capture policy. Use `SiteModelError.execution` for the safe receipt and any known usage when output fails, times out or is revoked. Response content and provider error strings are confined to the private capture path. Revocation takes precedence and suppresses raw capture. Early failures before configuration is loaded can omit execution metadata. Existing audit and diagnostic records store the optional safe receipt alongside their original fields.

Publishing calls `assertSiteConfigVersion(client, version)` inside its transaction. The function holds a SHARE lock on the singleton until commit. Profile mutations take the same row FOR UPDATE. The adapter checks the activity version before dispatch and after response. Its optional `authorize(client)` checks the caller's lease/fencing token in the dispatch transaction. Cross-process revocation rejects old results, and local revocation aborts calls using the previous activity version.

The 256 KiB input budget measures the complete UTF-8 legacy envelope or the explicit prompt including any appended schema, plus any native schema sent with it. Measure the outer serialized HTTPS body separately for provider planning, including JSON escaping and message overhead. Non-SSE HTTP response bodies, including fallback and error bodies, are limited to 256 KiB. For HTTP, `stream: true` requests SSE and provider usage. An opted-in successful `text/event-stream` response has an 8 MiB wire limit. Each physical line and each complete event has a 256 KiB limit, with raw lines and their interior separators counted toward the event. The reader assembles content incrementally and stops when it exceeds 256 KiB in UTF-8. A delta can omit its role or use `assistant` or `null`. Response headers and recognized completion or usage events reset a 60-second idle timer. The stream ends at `[DONE]`. A disconnect before that marker produces an incomplete response with any captured metadata. HTTP error statuses retain their classifications and `Retry-After` even when the response uses JSON. The configured total timeout defaults to 180 seconds and ranges from 1–900 seconds. An earlier absolute deadline takes precedence, including connection setup, preflight and credential-lock queuing. HTTP uses public HTTPS, verifies all DNS answers and the pinned TLS peer, and rejects redirects.

An HTTP caller may pass `maxTokens` and `reasoningEffort`, sent as `max_tokens` and `reasoning_effort` only when supplied. Use the matching `analysis`, `editorial` or `review` values from the loaded profile when planning calls. `modelOverride` must equal the active profile's `escalationModel` and uses its existing endpoint and credential. Codex retains its pinned model and effort and runs one call per authentication.

## Operator entry point

Run `pnpm workspace:migrate` before starting the updated worker or using the commands below. Migration 028 uses the server key ring to rewrap an enabled legacy HTTP credential and verifies its new binding before committing. Supply the old key ID in `HIKARI_CREDENTIAL_KEYS` during migration. An enabled legacy configuration becomes the active `default` profile at revision 1 and keeps its current activity version. Legacy HTTP uses `json_schema` to preserve its established request mode. A disabled or unconfigured site keeps its state and version. If migration fails, correct the key ring or database issue and retry. The migration transaction retains the legacy row, its credential, and the previous schema until commit.

```sh
pnpm journal:model status
pnpm journal:model profile list
pnpm journal:model profile save vendor-a - < /private/vendor-a.json
pnpm journal:model profile save subscription /private/subscription.json
pnpm journal:model activate vendor-a 1 0
pnpm journal:model activate subscription 1 1
pnpm journal:model profile remove vendor-a 1
pnpm journal:model disable 2
pnpm journal:model update /private/config.json
pnpm journal:model update - < /private/config.json
pnpm journal:model recover-runtime default
pnpm journal:model recover-runtime default --keep-current-auth
```

Use a private regular file owned by the operator with mode `0600` or pipe JSON to `-`. Keep file paths and input names free of secret values. The CLI accepts at most 16 KiB of valid UTF-8 JSON. Use `status` for the current activity version and `profile list` for profile revisions. Profile names are case-sensitive and contain 1–64 letters, digits, underscores or hyphens.

HTTP and Codex profile input examples

```json
{"baseRevision":0,"provider":"openai-compatible","baseUrl":"https://provider.example/v1","model":"selected-model","apiKey":"supply-in-private-file-or-stdin","outputMode":"json_object","maxInFlightPerRun":4,"stageParams":{"analysis":{"maxTokens":2048,"reasoningEffort":"high"},"review":{"maxTokens":1024}},"escalationModel":"stronger-model"}
```

```json
{"baseRevision":0,"provider":"codex-subscription","runtimeRef":"default","model":"gpt-6-luna","effort":"max","serviceTier":"fast"}
```

Codex `serviceTier` is `standard` or `fast`, separately from reasoning `effort`; older saved profiles default to `standard`. Fast mode is supported for GPT-6 Luna and uses more of the ChatGPT plan allowance.

For a new profile, use `baseRevision: 0`. For an edit, submit the current revision and the full provider settings. An HTTP edit can omit its Key when reusing the same HTTPS origin. Use `baseVersion` as well when editing the active profile. A conflict reports the current activity version. Fetch both status and the list before retrying an edit, activation or removal.

An HTTP profile needs only `baseUrl` (or the legacy alias `endpoint`), `model` and `apiKey`, plus the revision for the CLI save. The URL retains the provider path prefix, with one `/chat/completions` suffix. Output modes are `text` (default), `json_object` and `json_schema`. New saves accept `maxInFlightPerRun` from 1–8 and default to 4. Previously stored 028 concurrency stays readable, with values above 8 treated as 8 at runtime. Each `stageParams` entry is optional and may specify a positive integer `maxTokens` and a provider-supported `reasoningEffort` identifier. `escalationModel` defaults to `null`. `status` reports the active tuning without the endpoint or credential. Codex uses one slot. Optional `timeoutMs` defaults to 180000 for either provider.

Activation compares the requested profile revision and the current activity version. A switch advances the activity version and keeps both saved configurations available. Selecting the already-active revision with the current activity version returns the current state without advancing it. Editing an active profile advances both counters. Disable clears the active selection and its stored Key or runtime reference, increases both counters and leaves the profile listed as `ready: false`. Save fresh connection details before activating it again. Removal of an inactive profile takes its revision and leaves activity unchanged. Removal of the active profile also takes `baseVersion` and disables the site as part of the same transaction. Recreating a removed name with `baseRevision: 0` continues that name's revision sequence.

Legacy `update` takes `baseVersion` and saves and activates the `default` profile in one operation. The original Codex fields and HTTP `endpoint`/ `model`/ `apiKey` fields are supported.

```json
{"baseVersion":1,"provider":"openai-compatible","endpoint":"https://provider.example/v1","model":"selected-model","apiKey":"supply-in-private-file-or-stdin"}
```

Status and profile listings return operator metadata including provider, model, revision and activity. Credential storage uses AES-GCM with `hikari:site-inference:site:profile:<id>:<revision>` as associated data. The first key in the server key ring wraps new and edited profiles. For rotation, put the new key first, retain old keys while resaving the affected profiles, and use the current activity version when resaving the active profile. Remove an old key after all credentials using it have been rotated or removed. Account credentials use the same key ring and their own bindings.

## Trusted Codex runner

`HIKARI_CODEX_RUNTIMES` is a server-only JSON map from runtime references to `{executable,authDirectory,proxyUrl?,codexHome?}`. Use an absolute **native** Codex executable and a dedicated canonical 0700 auth directory outside the repository. By default, seed that directory with its own 0600 file-backed ChatGPT `auth.json` once through trusted operations. Separate runner credential streams must have separate authenticated sessions. API-key auth is rejected.

For local use, set `codexHome` to the absolute path of the existing CLI home (usually `~/.codex` expanded to an absolute path). The CLI reads and refreshes its current file-backed ChatGPT login directly. The runner uses `authDirectory` for its lock and temporary files, and keeps preflight in an isolated home. Actual inference uses `--ignore-user-config`, `--ignore-rules` and `--ephemeral` with the same tool-free catalog and fixed model instructions. The public demo rejects this option.

An optional `proxyUrl` accepts only a credential-free HTTP loopback URL with an explicit port. It sets only the child `HTTPS_PROXY`. Public input cannot override it. The current local test route is `http://127.0.0.1:7890`; it uses the existing system proxy without changing system settings.

The trusted supervisor requires Python 3.9+ with POSIX `fcntl.flock` (verified locally with `/usr/bin/python3` 3.9.6), the native CLI, and durable storage supporting reliable OS file locks and atomic rename/fsync. `HIKARI_CODEX_PYTHON` may set an absolute trusted interpreter path. `HIKARI_CODEX_SUPERVISOR_PATH` may set an absolute packaged copy of `supervisor.py`; the default resolves beside `codex.ts`. Deployment packaging must include this file (for a standalone Next artifact, explicitly include/copy `src/server/journal/model/supervisor.py` and configure its deployed absolute path). The deployment host is not yet selected or verified.

Each supervisor holds a POSIX advisory lock on `.hikari-inference.flock`. Every native CLI process inherits the lock descriptor. Recovery waits for the OS lock; it never treats a PID on the current host as proof that a writer on another host has died. Unsupported locking fails closed. Distinct runner credential streams require distinct sessions; shared storage must provide reliable flock semantics.

For dedicated runner authentication, the isolated HOME lives at `authDirectory/runs/<uuid>/home`, with private cwd/tmp siblings and a durable manifest containing only a seed digest/state. CLI refreshes write directly to that persistent auth file. Under the OS lock, success/failure and the next startup compare the seed, validate the bundle, and atomically promote the latest auth to the runner's root `auth.json`. Completed runs are removed after promotion. If the JS parent dies, the supervisor's own deadline stops its CLI. If the whole group is killed or the host restarts, the next lock holder recovers the persisted bundle before any new inference. A live orphan CLI continues to hold the OS lock; queued work times out until that writer exits.

An external root-auth change creates a conflict: the current login stays in place, and the latest refreshed bundle remains in its private run directory. Normal recovery returns `SITE_MODEL_AUTH_FAILED`. The explicit operator option `--keep-current-auth` retires that conflict without deleting the recovered bundle or overwriting the current login, allowing the current session to continue. Operators retain/reconcile the private retired bundle under their secret-storage policy. No token, auth path or bundle is printed by the recovery CLI.

The child environment is minimal, with no daemon, inherited user config/rules, persisted sessions or project instructions. Credentials are never part of model input. The parent authorizes dispatch after credential queuing and preflight, immediately before actual inference. Cancellation kills the supervisor process group, including the native CLI; its durable run remains recoverable.

This implementation is pinned to **codex-cli 0.165.0**. Its bundled luna metadata forces code-mode and multi-agent tools even when ordinary feature toggles are off. The runner uses the documented `model_catalog_json` setting to load a local copy of the bundled model record with tool routing, collaboration, patching and extra tools removed, while preserving the model slug and supported effort. Fixed model instructions replace coding-agent instructions. Skills/apps/plugins/MCP/browser/shell/web tools are disabled or absent. Before actual exec, `debug prompt-input` must contain exactly the fixed developer message and a sentinel user message; any tool definition or extra context fails closed. Actual JSONL permits only assistant/reasoning/error items; any capability event terminates the process group. The effective catalog SHA-256 and isolation policy version are returned as non-secret evidence.

To update the executable, update the pinned version deliberately, inspect new bundled routing fields and configuration precedence, and rerun the process boundary, injection/canary and actual subscription checks before enabling it. A version change is rejected automatically. Runtime paths and proxy values remain operator configuration, never public config input.

Official references: [configuration](https://learn.chatgpt.com/docs/config-file/config-reference), [non-interactive JSONL and schemas](https://learn.chatgpt.com/docs/non-interactive-mode), [persistent runner authentication](https://learn.chatgpt.com/docs/auth/ci-cd-auth).

## Stable errors

`SiteModelError.retryClass` categorizes an error for the caller's budget. `format` covers invalid model JSON or Schema, explicit truncation and the response byte limit. `transport` covers temporary unavailability, rate limiting, timeout and incomplete responses. `none` covers refusals, tool responses, authentication, quota, bad provider envelopes, non-JSON HTTP bodies, endpoint verification, redirects, unsupported requests, isolation failures, cancellation, duplicate calls and configuration failures. Individual `code` values identify each condition. A configuration conflict also exposes `currentVersion`.
