# Photography capabilities

`POST /api/capabilities/weather` and `POST /api/capabilities/analysis` accept exactly:

```json
{"placeId":"geonames:1792947","localDate":"2026-11-17","range":{"start":"2026-11-17T16:00:00+08:00","end":"2026-11-17T18:00:00+08:00"}}
```

`range` is optional. Its default is the complete Asia/Shanghai day `[00:00, next-day 00:00)`. Absolute ISO instants are required; ranges must be nonempty, forward and within that day. Cross-day input returns `RANGE_OUTSIDE_LOCAL_DATE` with `splitDateRange` giving the inclusive first/last Beijing dates touched by the half-open range. Call separately for each date in that interval. No free text, source, endpoint, model, prompt, sampling, clock or account overrides are accepted.

Both routes return `{data,error}`. Weather data includes the complete evidence (including all spatial samples), actual coverage, comparisons, sample missing/stale states, source attribution URLs, sampling identity, availability and the original validation receipt/source clocks. Analysis uses the same `prepareJournalModels` as journal generation, the target-date solar calculation, `observer`, server time and normally imported current default parameters. It returns models, explicit model/parameter versions and weather metadata. Its single complete evidence copy is `data.models.evidence`.

Source failures, quota exhaustion, missing persistence and uncovered forecast dates are successful capability responses with actual `availability`, failures and validation; they do not manufacture coverage or replacement fixture data. Input errors return 400, unknown places 404, unavailable place/capability infrastructure 503, and cancellation 499. Error bodies contain only stable controlled messages/codes, issue paths/codes and required `missingFields`; raw exceptions and input values are not echoed. Responses use `Cache-Control: no-store`; shared weather caching, leases and metering remain in `loadPlaceWeatherEvidence`.

Server callers can import `photographyCapabilities.weather(input,{signal})` or `.analysis(input,{signal})` from `service.ts`. The `createPhotographyCapabilities` factory's dependency injection is exclusively for trusted server use and deterministic tests. Routes pass their request signal to the shared loader. These read-only services neither call an LLM nor renew webpage activity or create journal jobs.

Verification uses explicit synthetic provider fixtures, a fixed server clock and the real route handlers. Existing T02B evidence covers the live provider/cache/metering implementation; these contract tests perform no network or model calls.
