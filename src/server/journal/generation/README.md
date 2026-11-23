# Journal generation

The hourly worker prepares deterministic photography and sunset evidence, selects
public knowledge, and freezes both in the generation target. The scheduler checks
for a recoverable candidate or handoff before starting model work.

`executeLeasedJournalGeneration` runs the V2 engine with the active site model
profile and PostgreSQL checkpoints. Its identity includes the immutable stored
evidence artifact, config version, knowledge digest, and protocol. A new lease for
the same target resumes the same run and deadline. Checkpoint writes and model
dispatch verify the current fence, config version, and knowledge authority.

V2 runs compact analysis, grouped editorial requests, and revision-bound reviews.
The engine assembles the complete issue after hard checks and review proofs. The
candidate audit records usage, accepted revisions, and any deterministic fallback
sections. A failed attempt records a controlled code and available checkpoint
usage. Candidate persistence precedes publication so a later lease can recover
a completed candidate.

The scheduler reviews applicability against the latest evidence before publication.
The publishing transaction checks the head target, lease, config, knowledge, and
time projection again, then writes the edition, advances the head, and completes
the assembled run. The reader projects deterministic evidence and only reuses V2
copy while its structured judgments and authority still match.
