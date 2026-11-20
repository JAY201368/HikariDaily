# Journal block execution

`runJournalBlocks` takes one frozen run identity, models, a prepared public knowledge snapshot, an active model profile, and source-bearing measurements. It returns a complete consumer body, compiled analysis, projection and matching review proof on success. Failure can retain the last assembled draft for diagnosis. Preparing the candidate consumes the original 30-minute deadline less the supplied persistence and publication reserve.

The engine checks the prepared knowledge scope and its exact authority text with `readPreparedKnowledge`. The caller supplies run ownership and current-target checks and binds the transaction authorization in `siteBlockCallExecutor`. The site executor uses `callSiteModel` with the original activity version and per-dispatch deadline. Context, usage, and delivery facts stay in the progress port. The legacy generator has a separate entry point.

## Progress port

The run header freezes the manifest, prepared knowledge identity, facts, fusion parameters, and measurement digest. Each dispatch records its logical operation, deadline, writable keys, actual context, and plan digest. Rebuild a batch from the stored groups and its operation's keys with `makeBatchEnvelope`. Review records retain the complete review request, result and final proof. Operation IDs are stable across technical replays. Every real call has a different dispatch ID.

The provider authorizer can pass a transaction client with the progress event. A persistent adapter must check its own run lease and fence when authorizing, accepting a result or resuming. Replayable public responses are separate from opaque provider wire fingerprints. A late response retains its receipt and fingerprint with a timeout status. Reservations record logical observations including preflight and technical authorizations. The actual budget counts only dispatched or possibly dispatched operations and repeat calls. The memory implementation supports isolated runs and captures the record format for a persistent adapter.

## Isolated measurements

The operator entry runs the preselected, checksum-verified `multi-window` sample for either active provider, using 31 editorial sections and the frozen public corpus. Set `HIKARI_BLOCK_MEASUREMENT_DATABASE_URL` to a separately prepared isolated connection. Supply the active configuration using the existing model profile operator workflow. The command checks the actual database and schema, then reads the enabled profile at the requested activity version. It uses that provider's normal HTTPS or Codex adapter. Generated body, analysis, proof and measured execution records go to a fresh owner-only file. The command has no publication entry point.

Run only after the operator authorizes actual provider use and supplies isolated configuration and measurements:

```sh
node --conditions=react-server --import tsx scripts/journal-block-sample.ts \
  --authorized-isolated-provider-run /path/to/private-measurement.json /path/to/new-private-report.json
```

The owner-only input JSON contains `database`, `schema`, and `measurements` matching `BlockRunMeasurementsSchema`. The optional `maxProviderCalls` can impose a tighter trial limit than the coordinator's B+N+4 budget. Keep the database URL and model credentials out of this JSON. Initial timing envelopes need named evidence at the selected prompt and output sizes. Provider capacity, output bounds, reserves and parallelism also need a source. Codex uses one slot. HTTP defaults to one. A second slot requires both explicit profile configuration and verified capacity.

Use `mode: "calibration"` for measuring sourced initial assumptions. Use `mode: "acceptance"` after isolated measurements can support the same profile, model, effort or output mode, active version, and coverage envelope. The report records the mode and the observed timings separately from estimates. Per-call records include lock waits, byte sizes, purpose and usage, with absent provider usage kept unknown. Verify per-column output and reviewer coverage against the run before treating its measured latency as acceptance evidence.
