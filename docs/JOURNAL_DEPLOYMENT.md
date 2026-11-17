# Shared journal on Railway

The target is one Railway Hobby application replica with a persistent `/data` volume, PostgreSQL, and a short cron service. No Railway resource has been created by this change. Use the same code revision for both services. `railway.app.example.toml` and `railway.cron.example.toml` are examples to copy into the appropriate service configuration when deployment is authorized.

## Application and credentials

Build with `docker build -t hikaridaily-journal:<revision> .`. The image pins Node 24.3.0, pnpm 11.26.0, and native Codex CLI 0.165.0. It includes the repository's pnpm build allowlist, TypeScript worker and Python tool-free model supervisor. Linux ARM64 image build, native CLI, application/worker, local volume and short cron have been tested; Railway's actual Linux architecture must be verified during deployment. The native CLI path is `/usr/local/bin/hikari-codex`.

PID1 initializes only `/data/journal` and `/data/codex-auth`, then permanently drops to uid/gid 1000 before starting Next and the independent worker. Existing auth contents are preserved. Directories are 0700 and `auth.json` is 0600. Provision the already separately authorized Codex authentication through the operator's secure file-transfer procedure, never an image build argument, repository file, HTTP request, log or normal user's auth directory. Configure:

```text
HIKARI_CODEX_RUNTIMES={"default":{"executable":"/usr/local/bin/hikari-codex","authDirectory":"/data/codex-auth"}}
HIKARI_CODEX_PYTHON=/usr/bin/python3
HIKARI_CODEX_SUPERVISOR_PATH=/app/src/server/journal/model/supervisor.py
HIKARI_JOURNAL_SOCKET=/data/journal/wake.sock
```

The existing native supervisor verifies private permissions, POSIX flock and durable atomic auth writes. Keep this volume on the single application replica. A redeploy can interrupt the service; PG lease expiry and bounded retries recover tasks, and late fences cannot publish. An unexpected child exit stops both processes and the deployment. Railway's example permits three deployment restarts; there is no unbounded in-process child restart.

Set the existing database, source and site model configuration, a separate random `HIKARI_JOURNAL_TICK_SECRET` of at least 32 characters, `HIKARI_APP_ORIGIN`, and `HIKARI_JOURNAL_APP_ORIGIN`. Do not change `gpt-6-luna`/`max` to address capacity. Run `pnpm workspace:migrate` against the intended PostgreSQL database before starting the services. It applies pending migrations, including 025 for the journal runtime. The default pinned list is 23 provincial capitals including Taipei. `HIKARI_JOURNAL_PINNED_PLACE_IDS` is an operator JSON list; `[]` disables pins. Removal preserves any real rolling-72h activity. Taiwan's source facts retain Asia/Taipei while the product day remains Asia/Shanghai.

## Wake and cron

The web process commits visit/check registration and a durable wake request, then signals the private Unix socket. `POST /api/journal/visit` accepts only `{placeId}`, validates origin, and rejects speculative/prefetch headers. Only a real webpage visit renews 72 hours. Polls, previews, capability queries and cron do not call visit.

The cron service runs every five minutes with no volume:

```sh
node --conditions=react-server --import tsx scripts/journal-worker-cron.ts
```

It queries PG for a missing hourly check, due bounded retry, expired lease or current refresh. Only due work causes an authenticated POST to `/api/internal/journal/tick`; the cron closes its pool and exits. Authentication-blocked work waits for a new configuration version. The tick uses constant-time hashed secret comparison, a bounded empty JSON body and no weather/model execution. Idle workers stop DB polling; busy workers continue independent checks during long generation calls. Railway Serverless wake/sleep and network behavior must be verified on the authorized deployment, using [Railway Serverless](https://docs.railway.com/reference/app-sleeping), [cron](https://docs.railway.com/cron-jobs), and [volumes](https://docs.railway.com/volumes/reference).

## Recovery and observation

Inspect safe queue telemetry with:

```sh
node --conditions=react-server --import tsx scripts/journal-worker-status.ts
```

The output includes first waiting age, last turn, last successful publication, longest success interval, cancellation occupancy and success count. Fairness preserves age across target replacement, permits one attempt per place per round, and allows other places to pass a backoff. There is one global PG generation slot per shared authentication. Long calls retain heartbeat and CAS checks. Actual weather changes supersede old targets and cancel local calls immediately; another instance's heartbeat rejects the old lease within 15 seconds. Retired attempts can save audit-only failed artifacts, with historical fencing and no recovered publication right.

Backup v5 preserves source rechecks, fair queue state, time-refresh provenance and reference migration audits. Older v1–v4 imports retain their original hashes and gain revision-zero defaults. Restore is into an isolated empty schema only, authorizes heads against current configuration/knowledge, supersedes every model job and quarantines pending refreshes. Subsequent reads register fresh work with the restored context. Never restore directly over the live database.

Authentication errors wait for operator repair. After repairing the independent auth file, use the existing operator site-configuration command to advance the version, preserving the selected model and effort. Ordinary provider/model failures permit an initial attempt plus 1/5/15-minute retries, at most four attempts per cycle. Reads never restart an exhausted cycle. A later real hourly check or material authority/weather event can create a fresh assessment. A result that becomes temporally unusable during generation remains audited and consumes the same bounded failure cycle.

## Capacity and provider budget

The accepted actual luna/max analysis+editing measurement is 15.41 minutes. One serial pass over 23 places is approximately 5.91 hours before cancellation, retries, checks and downtime. At the existing 30-minute per-issue bound, a pass can consume 11.5 hours. The requirement does not specify a six-hour all-place publication deadline. Queue fairness and synthetic 23-place tests prove service opportunity and state transitions; they do not establish actual provider throughput for all places. Record real queue age and successful intervals on the target before making a timeliness claim.

T02B's accepted metered production formula for the current 61-point/12-layer plan is 11.6P+12.8 daily units per place: 23 places consume approximately 16,569.2/day and 497,076/30 days, before other active places, local revisions and failures. This exceeds the configured free limits of 10,000/day and 300,000/month. The free quota guard must return its actual shortage; never drop spatial points/layers or silently replace live failures. Current default parameters are imported dynamically; recompute this estimate with their final sampling point count before deployment. [Open-Meteo pricing](https://open-meteo.com/en/pricing) and its production-use terms govern the required plan.

Pricing checked on 2026-11-17: Open-Meteo Standard includes one million monthly calls for Forecast and Air Quality; Professional includes five million and adds historical and ensemble services. Paid plans have no daily call cap. Standard's nominal monthly capacity covers the 497,076-unit base estimate; final sampling and operating margin still determine the required limit. The dynamic monthly subscription price was not captured, so obtain it from the pricing page when purchasing.

[Railway Hobby](https://docs.railway.com/pricing/plans) costs $5/month and includes $5 of resource usage. Usage rates are $10/GB-month RAM, $20/vCPU-month CPU, $0.05/GB egress and $0.15/GB-month volume storage. A Hobby service volume is limited to 5 GB. The application authentication volume and PostgreSQL journal storage are separate: measure final evidence/check/edition retention in PostgreSQL before sizing it. The older 209-point storage sample does not establish storage growth for the final sampling plan, and immutable editions must not be silently removed to fit the limit.

Full normal coverage therefore needs an authorized Open-Meteo plan/limit sufficient for the measured fields and a Railway resource allocation sized from the actual image memory/CPU/disk measurements. If the one-authentication queue does not sustain demand, report measured successful throughput, cancellation occupancy and waiting ages, then present an explicit capacity choice. Additional subscriptions/accounts, lower model effort, paid weather, and larger resources require the user's decision. This implementation does not enable any of them.

Local verification artifacts and exact commands are retained under `/Users/jay/Library/Caches/HikariDaily/journal-runtime-verification/T10-20261117`. When direct Docker Hub access is unavailable, the official `public.ecr.aws/docker/library/node` mirror can supply the identical base-image SHA256. Build-only HTTP(S) proxy arguments do not change global Docker settings or embed authentication values.

The recorded Linux ARM64 smoke image was `sha256:fb0589aacaf10331a7cc51cbb6a02e34879cc22a5ac9a88ba89e3ef1ac5c6bdc`, 743,456,041 bytes. Its exact runtime source hashes and commands are in `container-final-smoke.json`. The warm application and worker after HTTP/cron checks used 332.8 MiB and about 0.36% CPU; this does not size a live spatial computation or model call. The local checks used isolated PostgreSQL schemas and zero weather/model provider calls. A synthetic auth-shaped file verified 0700/0600 permissions, flock and restart persistence. Later scheduler, heartbeat and typed-reader changes have focused source-level evidence; the final integrated stage image requires one build and source-identity smoke after frontend integration. A real credential refresh, Railway wake/sleep and all-place live throughput remain target-environment checks.

The later scheduler build exported and tagged `sha256:bfa5411c3739a20bfd0075bd53b833c0601f4df82fbf5171036f73e981e58257`. An early inspection briefly returned `No such image`; the final recorded inspection in `t10-final-handoff.json` then succeeded and reported that image at 743,448,157 bytes. Both used the `desktop-linux` context. This later image has no new container smoke result; the earlier smoke applies only to its recorded source identities and unchanged boundaries.
