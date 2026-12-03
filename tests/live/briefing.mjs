/** Opt-in real-source probe of an already running normal Next server, no fixtures.
 * node tests/live/briefing.mjs [http://127.0.0.1:3200]
 * Server transport is native fetch. Set Node's official NODE_USE_ENV_PROXY=1
 * and temporary http_proxy/https_proxy on the SERVER process if needed.
 * Reads the current shared journal and logs public source metadata and coverage counts.
 * Weather availability depends on the running server's worker and source configuration.
 */
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3200");
if (origin.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(origin.hostname) || origin.pathname !== "/" || origin.search || origin.username || origin.password) throw Error("Expected loopback HTTP origin");
const cases = [
  { q: "北京", id: "geonames:1816670" },
  { q: "上海", id: "geonames:1796236" },
  { q: "广州", id: "geonames:1809858" },
  { q: "成都", id: "geonames:1815286" },
  { q: "乌鲁木齐", id: "geonames:1529102" },
  { q: "海淀", id: "geonames:1809104" },
  { q: "朝阳", id: null },
];
let failed = false;
const log = value => console.log(JSON.stringify({ checkedAt: new Date().toISOString(), ...value }));
async function get(path, format = "json") {
  const start = performance.now();
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(20_000), redirect: "error" });
  return { status: response.status, durationMs: Math.round(performance.now() - start), body: format === "json" ? await response.json() : await response.text() };
}
for (const item of cases) {
  try {
    const search = await get(`/api/locations?q=${encodeURIComponent(item.q)}`);
    log({ kind: "location", query: item.q, http: search.status, durationMs: search.durationMs, data: search.body.data, error: search.body.error });
    if (search.status !== 200 || !Array.isArray(search.body.data) || (item.id && !search.body.data.some(x => x.id === item.id))) { failed = true; continue; }
    if (!item.id) continue;
    const result = await get(`/api/briefing?place=${encodeURIComponent(item.id)}`);
    const { journal, error } = result.body;
    const weather = journal?.weather;
    if (Object.hasOwn(result.body, "data") || journal?.schemaVersion !== "shared-journal-read-v2" ||
        !weather?.hours?.length || !journal.observer || !journal.body || !journal.projection) {
      failed = true;
      log({ kind: "briefing", query: item.q, http: result.status, status: journal?.status, error });
      continue;
    }
    const { hours, sources, warnings, state } = weather;
    const fixture = [journal.location.name, ...warnings].some(value => /人工合成|演示数据|EVIDENCE_FIXTURE_NOT_CONFIGURED/u.test(value));
    const expectedDate = new Date(Date.parse(journal.projectedAt) + 8 * 3600_000).toISOString().slice(0, 10);
    const dayStart = Date.parse(`${journal.localDate}T00:00:00+08:00`);
    const contiguous = hours.length === 24 && hours.every((hour, index) =>
      Date.parse(hour.start) === dayStart + index * 3600_000 && Date.parse(hour.end) - Date.parse(hour.start) === 3600_000);
    const coverage = Object.fromEntries(["weather", "air"].map(group => [group, Object.fromEntries(Object.keys(hours[0][group]).map(field => [field, {
      validHours: hours.filter(hour => hour[group][field].value !== null).length,
      nullHours: hours.filter(hour => hour[group][field].value === null).length,
      states: [...new Set(hours.map(hour => hour[group][field].state))],
      sourceIds: [...new Set(hours.flatMap(hour => hour[group][field].sourceIds))],
    }]))]));
    const sourceTimes = sources.map(source => ({ ...source, ageAtProbeSeconds: source.fetchedAt
      ? Math.round((Date.now() - Date.parse(source.fetchedAt)) / 1000) : null }));
    const sunset = journal.body.sunset;
    const mainIds = new Set(journal.projection.mainWindowIds);
    const waitingIds = new Set(journal.projection.waitingWindowIds);
    const genres = Object.fromEntries(journal.body.genres.map(({ genre, state }) => [genre, {
      state,
      main: journal.projection.windows.filter(window => window.genre === genre && mainIds.has(window.id)).map(window => window.range),
      waiting: journal.projection.windows.filter(window => window.genre === genre && waitingIds.has(window.id)).map(window => window.range),
    }]));
    log({ kind: "briefing", query: item.q, http: result.status, durationMs: result.durationMs, error,
      status: journal.status, state, location: journal.location, localDate: journal.localDate, projectedAt: journal.projectedAt,
      weatherCheckedAt: journal.weatherCheckedAt, contiguous24: contiguous, fixture, sources: sourceTimes, coverage, warnings,
      solar: journal.observer.solar, sunset: { state: sunset.state, level: sunset.overall.level, evaluationRanges: sunset.evaluationRanges }, genres });
    if (fixture || !contiguous || journal.localDate !== expectedDate || result.status !== 200 || state === "unavailable") failed = true;
    // SSR and the HTTP endpoint independently project the current shared edition.
    {
      const ssr = await get(`/?place=${encodeURIComponent(item.id)}`, "text");
      const checks = { location: ssr.body.includes(journal.location.name), date: ssr.body.includes(journal.localDate),
        source: journal.observer.series.some(series => series.sourceId === "open-meteo-gfs") && ssr.body.includes("Open-Meteo"),
        coreHeading: ssr.body.includes("今日光线"), readable: ssr.body.includes('id="newspaper"'),
        noFixture: !ssr.body.includes("人工合成演示") };
      log({ kind: "ssr", query: item.q, http: ssr.status, durationMs: ssr.durationMs, checks });
      if (ssr.status !== 200 || !Object.values(checks).every(Boolean)) failed = true;
    }
  } catch (error) {
    failed = true;
    log({ kind: "probe-error", query: item.q, code: error?.name ?? "Error" });
  }
}
log({ kind: "scope", probe: "Shared journal and source metadata returned by the configured loopback server" });
if (failed) process.exitCode = 1;
