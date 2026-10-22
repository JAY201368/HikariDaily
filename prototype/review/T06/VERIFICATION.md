# Main-agent acceptance — 2026-10-22

T06 accepted after independent review of desktop/mobile stable bag and watch lift/travel keyframes, registered alpha-mask source, all eight syntax checks, local26 and focused watch346 at `/tmp/hikari-t06-main-watch`. Worker folds80/aggregate186/slip256 evidence reviewed below; not mislabelled as independently repeated by main. No errors/HTTP(S) in final suites. Configured fresh worker inherited model/thinking with no override or independent runtime attestation. User inserted T06A design approval before T07; T07 remains unstarted. Remaining user requests for subscription leaf discovery/intro animation are deliberately pending T06A completion.

Below is the preserved worker-time handoff; its pending-acceptance wording is historical.

# T06 — photoreal pack / instruments and physically extracted watch

2026-10-22. **Worker evidence; independent main-agent acceptance pending.** Only T06 was assigned. Fresh dedicated worker, no delegation or later-task reuse. Configured profile: `worker`; model and thinking inherited from parent with no override. No independent runtime model attestation was available; this report does not relabel configuration as observation.

## Scope and files

Read repository execution rules and requirement/spec/design/architecture/tasks/progress/decisions before editing. Preserved root README edits, original reference assets, untracked spec/temp, and all previous evidence. No `temp/refs/` edits. T07 subscription leaf / intro work was not started. No task boxes checked.

Worker-edited product/source files:

- `prototype/index.html`: four photoreal housings, only missing pressure maker mark retained as visible DOM; maker/model/owner data retained for accessible descriptions; watch no longer inside visibility-gated controls.
- `prototype/app.js`: original watch node lifts then travels, inert while transitioning, reversible physical foreground handoff; paper/book anchors; matching static anchors; image maker/model/owner descriptions and corrected sources text.
- `prototype/styles.css`: registered photo layers, device/paper/book placement, static/reduced watch placement and continuously entering action controls.
- `prototype/check-watch.cjs`: original retained checks plus T06 photo/engraving descriptions and explicit lift/travel/identity/opacity/inert/reverse/boundary samples. Removed only old assertions that required duplicate DOM engravings; LCD/input/state/focus/anchor invariants retained.
- `prototype/assets/split-backpack.py`, `backpack-photo-mid.png`, `backpack-photo-front.png`: binary runtime occlusion selections from original source; no redraw/recolour/resizing.
- `prototype/README.md`, `prototype/assets/PROVENANCE.md`, this evidence directory; appended unaccepted evidence in `PROGRESS.md` only.

The parent had already supplied and inspected `backpack-photo-v2.png`, `wind-photo-v2.png`, `pressure-photo-v2.png`, `solar-photo-v2.png`, `gps-photo-v2.png`, and `T06-IMAGEGEN-PROMPTS.md`. The worker inspected all five, used them unchanged, and did not regenerate. Mode: built-in `image_gen`, transparent background, precise object edits for instruments / new product object for pack. Exact prompts and local output paths: [T06-IMAGEGEN-PROMPTS.md](../../assets/T06-IMAGEGEN-PROMPTS.md). Original four reference device files and old SVG pack remain.

## Final behavior and acceptance evidence

| Acceptance | Evidence |
| --- | --- |
| Worn real-object material, natural hide/folds/light, four cohesive devices | `watch-final/1440x960-backpack-watch.jpg`, `1920x958-backpack-watch.jpg`, `390x844-backpack-watch.jpg`; individually viewed full source assets and final screenshots. Pack has actual cloth, seams, worn bulging leather, brass and soft pockets. No real brands. |
| Registered physical pockets, legible DOM LCDs and full-object buttons | Mid/front overlays keep source canvas 1359×1157; retained pixels RGBA-identical. Stable screenshots and enlarged device screenshots inspected. All four LCD center hit tests pass; solar below-mask clearance and pressure/paper clearance pass. All device click/modals/keyboard regressions pass. |
| Engravings without duplicate labels | Wind/GPS/solar maker/model/owner are already burned into the generated image; no repeated DOM marks. Pressure has HP-98 / H.K. in image, only missing HIKARI FIELD is DOM. Accessible button label and detail note retain maker/model/owner for all four. Four enlarged desktop details and reduced mobile solar inspected. |
| Same watch begins in bag, lifts before travel, no visibility pop | `watch-final/*-watch-forward-*` / `*-watch-reverse-*` at desktop1440/1920/mobile390. Stored case straddles front lip; part visible above it. Case remains same node, visibility visible and opacity 1. Vertical lift finishes before travel, case fully clears front surfaces before z33→45 handoff. All sampled reverse transforms equal forward. Controls are inert during motion and enabled at stable endpoint. Subpixel endpoint samples pass. |
| Chain follows, watch independent of controls | Chain is within same canonical moving watch; geometry included in forward/reverse checks. Watch is reparented to world for animation and to bag for static layout, never cloned. Its visibility is not inherited from `.bag-controls`. Chain/watch shape travels continuously. |
| Paper/book masks desktop/mobile/static | Static/animated paper and book anchors agree within 1px at both desktop sizes and mobile. Static stored replicas inert/aria-hidden/ID-free. `1920x958-forward-0.61.jpg`, `390x844-forward-0.62.jpg` and reverse keys inspected: same handbook rises from right sleeve before opening. Blank warm paper remains behind actual U-shaped foreground lip. |
| All 24 hours, touch/keyboard/missing/modal retained | Watch suite includes all 24 pointer hours on 1440/1920/mobile and scaled1150, true Chrome touch drag around all24, 23↔00, arrows/Home/End/prev-next, pivot, captured outside release/cancel/lostcapture. Aggregate includes all data/missing/stale/conflict/modal/focus/day/advice invariants. |
| Desktop/mobile/reduced complete | Both desktop sizes, 390 touch, 1150 scaled, manual static and system reduced tested. Static and reduced screenshots visually inspected; controls unclipped, no horizontal overflow. |
| Existing folding/subscription preserved | folds80, aggregate186, slip256 pass; T05 blank-back regression retained. T04 subscription geometry/content/state untouched. T07 remains separate. |

Current exact geometry/timing is also documented in the prototype README:

- Backdrop and both overlays desktop `(0,80),800×680`; compact `(-25,62),410×348.5`.
- Paper desktop `(183,478),scale .42`; compact `(196,268),scale .13,rotate90°`.
- Handbook desktop `(655,310),scale .21,rotate6°`; compact `(310,180),scale .14,rotate6°`. Existing extraction/opening/genre milestones unchanged.
- Watch desktop starts `(175,470),scale .42`; `p=.305–.35` raises to `y130`, `.35–.39` moves/grows to `(824,182),scale1`. Bag entry now ends `.34`, so lift overlaps bag entry and travel is complete by stable bag interval.
- Compact starts `(64,260),scale .43`; `.23–.28` raises to `y85`, `.28–.34` moves/grows to `(14,414),scale1`. Only action controls gently fade into place; case does not fade.

## Exact commands and results

Working directory: `/Users/jay/Desktop/SE/课题/HikariDaily`. Node `v24.3.0`, Chrome reported `155.0.8059.85`. Headless Chrome through already available local Playwright; no install/build required or performed.

```sh
python3 prototype/assets/split-backpack.py
# PASS: two registered alpha layers; all retained source RGBA pixels unchanged

for f in prototype/*.js prototype/*.cjs; do node --check "$f" || exit; done
# Exit 0: all eight JS/CJS sources pass syntax.

node prototype/check-local.cjs
# PASS: 26 local references; 24 unique fixture hours; 09/16/18 differences;
# daily range/sunset/five levels/three genres/predawn/late/pressure regressions.

export PLAYWRIGHT_MODULE='/Users/jay/Desktop/SE/课题/photo-or-not/node_modules/playwright'
export CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
REVIEW_DIR="$PWD/prototype/review/T06/watch-final" node prototype/check-watch.cjs
# PASS: 346 focused T06 checks; results.json; zero errors / HTTP(S).
REVIEW_DIR="$PWD/prototype/review/T06/folds" node prototype/check-folds.cjs
# PASS: 80 fold checks; results.json; zero errors / HTTP(S).
REVIEW_DIR="$PWD/prototype/review/T06/aggregate" node prototype/check-browser.cjs
# PASS: 186 checks; browser-results.json; zero errors / HTTP(S).
REVIEW_DIR="$PWD/prototype/review/T06/slip-regression" node prototype/check-slip.cjs
# PASS: 256 T04 regression checks; results.json; errors:[], external:[].
```

All suites use `file://`, real native document scrolling, and local fixtures. Asset dimensions, mode and SHA-256 recorded in `assets.json`. Two masks were regenerated after a helper-only deprecation cleanup; output bytes remained identical to that manifest. No runtime source changed after passing final suites.

Visual inspections included stable1440/1920/mobile, four desktop enlarged devices, system-reduced desktop/mobile and static anchors; watch stored/lift/clear/travel/settled and reverse; book extraction keys. The stored-watch image visibly shows a case partly behind the lip, then a whole case lifted into foreground. Samples are not an every-frame recording.

## Drafts, limitations and impacts

`draft/` and `watch-draft/` are retained exploratory screenshots and one failed test run, **not final pass evidence**. Visual review found a side-wall re-occlusion during travel and paper overlapping the lifting watch; fixed by canonical world positioning and a layer promotion after full clearance. The first extraction test also assumed exact `.34` scroll endpoint despite native whole-pixel scroll rounding on mobile. Final checks sample just beyond that endpoint for operability and preserve near-boundary geometry continuity. These are distinct from final `watch-final/` results.

No production contracts, data, build system, subscription, API, remote scripts/fonts, telemetry or services changed. Fixture/browser tests do not verify real weather, solar services, geocoding or subscription delivery. Chrome touch emulation is not physical-device testing; no Safari/Firefox/screen-reader/performance certification claimed. Chain movement is deterministic object-following decoration, not a physics simulation. Image generation does not clear reference-image rights; source asset licensing remains unverified for public deployment. Main-agent review/acceptance is still required.
