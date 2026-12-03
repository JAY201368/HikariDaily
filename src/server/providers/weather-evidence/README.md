# Weather evidence runtime

`source-loader/index.ts` exports the existing `loadWeatherEvidence` and the enhanced
`loadWeatherEvidenceWithValidation`. Existing hourly loading keeps its four-second
source / six-second assembly limits and its existing cache. The original enhanced
loader still requests full fields at all points. Neither entry silently selects fixtures.

`loadPlaceWeatherEvidence({location,range,signal,deadline})` is the trusted production
assembly shared by scheduling and capability services. `location` is a resolved
`SourceTarget`. It imports `createPhysicalSunsetSamplingPlan` and its current versioned
defaults, uses `observer`, `latest-composite`, and the fixed production policy.
Its result is `{evidence,checkedAt,availability,validation}`. Availability contains
`status: available | stale | partial | unavailable`, `requestedRange`, `actualCoverage`, and
`failures`; it derives from actual series coverage and source failures.

## Partitions and provenance

| Partition | Points / fields | Metadata dependencies |
| --- | --- | --- |
| gfs-spatial | All points, every configured pressure cloud/height pair | ncep_gfs025 |
| gfs-observer | Observer, remaining 17 GFS fields | ncep_gfs013, ncep_gfs025, ncep_gefs025, ncep_gefs05 |
| cams-spatial | All points, AOD550 | cams_global |
| cams-observer | Observer, three pollution/AQI fields | cams_global |
| ecmwf-observer | Observer, nine fields | ecmwf_ifs |
| met-observer | Observer, actual MET fields/coverage | Coordinate-keyed MET HTTP validators and retained forecast days |

Open-Meteo partitions carry their fields, points, levels, policy, adapter, target/range, and
account tier in independent cache identities. No HTTP input selects these internals.
Metadata uses fixed `/data/<model>/static/meta.json` endpoints and stores initialization,
modification, availability, and update interval. These are cache hints: series remain
`latest-composite` with `issuedAt: null`, and field-native cadence stays unchanged.

Unchanged healthy metadata validates the original field for at most 90 minutes, capped
by actual coverage and availability + update interval + 70 minutes. New identities are
consumed only after availability + 10 minutes. A forced real fetch after an overdue
metadata deadline starts another bounded 90-minute validation period. Metadata failures
trigger actual weather loading; the independent failed metadata receipt remains visible
even when fresh weather succeeds. A failed weather refresh retains original clocks and
marks old values stale for at most three hours from their actual fetch. Missing fields
stay missing. Partial coverage and stable failure sets survive cache reuse.

## Persistence and accounting

Migration `023_weather_evidence_runtime.sql` creates independent entries, accounts,
usage windows, and request reservations. Production requires PostgreSQL source cache
configuration and a database. Missing/failed facilities return stable unavailable
states without live requests. The low-level service permits explicit dependency injection
for tests. Vercel cache is still usable by the older entry, but is not a durable enhanced
quota/lease facility.

Each request takes a persisted resource lease/fence. Network I/O occurs outside
transactions. Metadata leases cover the remaining bounded assembly budget, including
same-origin queue time; transport alone stays capped at 15 seconds. Takeover rejects old
fences. Reservations simultaneously check UTC minute/hour/day/month windows under an
account lock. Actual dispatch atomically moves queued reservations into the then-current
windows and checks those limits again. Denied/cancelled undispatched reservations are
released; already dispatched failure/timeout requests remain counted. Crash recovery
releases only expired undispatched reservations. The request ledger records
kind, weight, state, timestamps and stable outcome, with no URL, key or raw exception.

Weather weight is `locations * max(1, fields/10 * max(1, inclusive-calendar-days/14))`,
calculated from the actual provider parameters. Metadata conservatively consumes one
minute/hour unit and zero day/month units. Open-Meteo explicitly exempts metadata from
daily/monthly request limits: [official model updates](https://open-meteo.com/en/docs/model-updates).

For L pressure levels and P points, a simultaneous full refresh costs
`P*max(1,2*L/10) + 1.7 + P + 1 + 1` units (one calendar date). At 12 levels this is
`3.4*P+3.7`: 211.1 for 61 points; 714.3 for 209 points. Two CAMS partitions intentionally
retain independent full-point AOD and observer pollution identities; the observer group
adds one unit per CAMS refresh. Assuming four GFS/IFS updates and two CAMS updates daily,
the modeled cost at every source update is `11.6*P+12.8` per place/day, excluding failures and new
places. For 23 places this is 16,569.2/day at 61 points or 56,055.6/day at 209 points.
This scenario predates the two-edition schedule. Measure actual scheduled, first-visit, recovery and supplemental checks separately for deployment planning.
The configured free quotas return explicit exhaustion/retry states when these costs
cannot fit; they do not reduce the sampling plan or invoke a paid endpoint.

## Server configuration

| Variable | Default / behavior |
| --- | --- |
| HIKARI_SOURCE_CACHE | Existing `disabled`; enhanced production requires `postgres` |
| HIKARI_DATABASE_URL | Existing server-only PostgreSQL connection |
| HIKARI_OPEN_METEO_TIER | `free`; `customer` selects fixed customer hosts |
| HIKARI_OPEN_METEO_API_KEY | Required for customer, ignored for free; never returned |
| HIKARI_OPEN_METEO_LIMIT_MINUTE | 600 |
| HIKARI_OPEN_METEO_LIMIT_HOUR | 5000 |
| HIKARI_OPEN_METEO_LIMIT_DAY | 10000 |
| HIKARI_OPEN_METEO_LIMIT_MONTH | 300000 |

Limits must be finite and positive. All Open-Meteo endpoints share the configured tier's
account bucket; rotating a key does not create a new quota bucket. Customer configuration
has offline coverage only. Enabling/buying a customer service is an operator action.

## Validation receipt

`WeatherValidationSchema` is a strict server schema. It contains `checkedAt`, overall
`method`, independently recomputed `weatherContentIdentity`, `sourceValidations`,
`metadataValidations`, and `observedSeriesClocks`. Weather identity excludes only top-level
`id` and series fetch/check clocks and MET per-sample fetch/validation clocks. Values, failures, grids, ranges and MET provider update times participate. Receipts bind MET sample clocks to their series ID and valid time for reconstruction.

Source records include partition/source, actual check method/time, consumed metadata
identity/expiry, actual fetched time, coverage cutoff, stable error/retry and this-call
weather charge. The additional deduplicated `metadataValidations` array includes each
model's method/check time/identity/expiry/error/retry, `requestKind: metadata`, and actual
this-call charge. Cache reuse retains the latest real metadata state and zeroes the
current call's charge. A new check cannot claim a fresh fetch or hide metadata failure.

## Verification

Targeted regression files are `weather-evidence.test.ts`, `source-loader.test.ts`,
`weather-evidence-runtime.test.ts`, and `weather-runtime-postgres.test.ts` under
`tests/contracts`. PostgreSQL tests require an explicitly isolated
`HIKARI_TEST_DATABASE_URL`; if an application URL is present, both host and database must
differ. They create/drop a unique schema and apply only migration 023. Run via
`pnpm exec vitest run <explicit files>`; never pass filenames through `pnpm test --`.

`weather-runtime-live.test.ts` additionally requires `HIKARI_WEATHER_LIVE_PROBE=1`.
It uses the normal enhanced entry, fixed free endpoints, one point/one pressure level,
GFS/CAMS partitions, actual metadata and the isolated database. It never loads `.env`,
never uses a customer key, checks repeat cache reuse, and cleans up its schema. ECMWF
and MET are explicitly disabled in this small probe; previous field evidence remains
under `tests/fixtures/weather-evidence-live/`.
