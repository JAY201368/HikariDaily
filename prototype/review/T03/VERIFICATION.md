# T03 — verification / 主代理已验收

2026-10-22 主代理独立检查代码、桌面／手机背包、仪表放大画面，并重跑全部 JS/CJS 语法、本地26、怀表专项246及综合185：通过，零页面错误／外部请求。独立输出 `/tmp/hikari-t03-main-focused` 和 `/tmp/hikari-t03-main-regression`。以下为 worker 原始交接，保留当时的未验收状态与历史失败说明。

Task: T03 only. Main-agent acceptance pending; no TASKS checkboxes changed. Configured profile `spec-worker-sol-high`, model `openai-codex/gpt-6.1-sol`, thinking `high`. Observed environment metadata: `PI_MODEL=gpt-6.1-sol`, `PI_PROVIDER=openai-codex`, `PI_REASONING_LEVEL=high`; not independent server-side runtime attestation.

## Delivered behavior and acceptance evidence

| Card criterion | Implementation / evidence (relative to this directory) |
| --- | --- |
| Spacious, materially deep backpack; staggered readable instruments, whole-object interaction | Original 800×680 rear / intermediate sleeve / foreground SVG layers: harness and handle, raised soft lid, thick curved side gussets, canvas liner, two pocket levels, bulging front pocket, local folds, deterministic hide pores, stitched edges and brass. Upper wind/GPS and lower pressure/solar are separately staggered; LCDs clear pockets and stored paper. `focused/1440x960-backpack-watch.jpg`, `focused/1920x958-backpack-watch.jpg`, `focused/390x844-backpack-watch.jpg`. Four LCD-center click targets plus solar/pressure masking clearance checked; aggregate smoke opens every whole-device button with keyboard. Visual quality remains subject to main/user review, not a claim of photographic realism. |
| Four original housing maker/model/owner markings, including enlarged details | Direct housing-aligned DOM lettering: HIKARI FIELD, HF–96 / HP–98 / SR–250 / HN–99 and H.K.; no real logos, tags or LCD coverage. The exact same spans survive inert modal cloning. `focused/1440x960-detail-{wind,pressure,solar,gps}.jpg`, `focused/390x844-reduced-solar-detail.jpg`; source-vs-detail mark equality checked for each device at both desktop sizes. |
| Chained tactile 24h watch replaces old controls; scale-aware pointer/touch/keyboard/ARIA | One slider-semantic dial, 24 SVG numeral/tick pairs, 00/06/12/18 at top/right/bottom/left, exact time, previous/next 44px controls. Native pointer capture, rendered-rectangle normalized angle, integer snapping, modulo wrap, pivot dead zone, up/cancel/lost-capture/blur/mode cleanup. Only dial uses touch-action:none. Focused checks cover all 24 mouse points at desktop/mobile and actual sub-1× 1150×830 scene; real CDP touch drag traverses all 24 plus 23↔00; pointer log observes touch down/up/cancel/lost capture. Arrows, Home/End, buttons, outside release and later-hover inactivity tested. No old DOM range/strip or hidden hour buttons. `focused/*-watch-detail.jpg`, `focused/results.json`. |
| Single hour state; daily context and missing/stale/conflict semantics preserved; helpers adapted | One `hour` drives five numeric LCD fields, four accessible device labels, selected-time text, watch angle/value/text and annotation; modal uses current fixture. `hour-control.cjs` locates role=slider and computes rendered dial coordinates; both browser scripts use it. Aggregate 185 checks retain all 24 pressure endpoint/modal regressions, 09/16/18 instrument checks, daily/solar/handbook/sunset invariance, unknown≠zero, stale timestamp, conflict values/limit, five levels, genres and form literal-text/edit/stop behavior. `data.js` unchanged. `regression/browser-results.json`. |
| Coherent newspaper/book pockets, forward/reverse, static/mobile; no clipped controls | New art rectangle shared by all three layers; stored paper goes behind main lip, same canonical yellow book begins in side pocket, clears it then travels to unchanged open/read/page-turn positions. Static stored paper/book are inert, aria-hidden, ID-free matching-content replicas. Dynamic/static box anchors agree within 1px at both desktop sizes and mobile (samples in focused JSON). 13 forward/reverse frames per desktop, 9 mobile frames match exactly. `focused/*-forward-0.365.jpg`, `focused/*-reverse-0.61.jpg`, `focused/390x844-reverse-0.62.jpg`, `focused/*-static-bag.jpg`. Watch/buttons/state/detail controls in viewport and unobstructed; compact static chapter heading clears fixed header. |
| Required viewports/reduced mode and usage/provenance/evidence | Focused: 1440×960, 1920×958, 1150×830 actual scale, 390×844 touch, reduced desktop/mobile. Aggregate: 1440×960, 390×844 and reduced. Screenshots actually opened/read: both desktop bags, mobile bag/static/reduced, four enlarged details, desktop insertion and reverse extraction, mobile reverse extraction, and T02 onset strip. Reworked layers and compact positions after visual review. Usage and provenance in `prototype/README.md` and `assets/PROVENANCE.md`. |

T02 paper crease sources, no-panel-border treatment and all fold milestones remain unchanged. `folds/results.json`: 70 checks, both desktop onset triptychs, hinge midpoints, reverse, native mobile and static; selected evidence retained here. T04 subscription-slip extraction is not implemented; existing form behavior remains.

## Exact final verification commands / outcomes

All executed from repository root. No install/build required.

```sh
for f in prototype/app.js prototype/data.js prototype/check-local.cjs prototype/check-browser.cjs prototype/check-folds.cjs prototype/check-watch.cjs prototype/hour-control.cjs; do
  node --check "$f" || exit
  printf 'PASS syntax: %s\n' "$f"
done
node prototype/check-local.cjs
```

PASS: all seven syntax checks (including the four required original scripts); local check PASS: 26 resolved local references, 24 unique fixture hours, 09/16/18 differences, day range/sunset/five levels/genres, predawn/day/late notes and rounded pressure regressions. Only the exact generated local grain WebP is allowed as embedded SVG data; other nonlocal references still rejected.

```sh
export PLAYWRIGHT_MODULE='/Users/jay/Desktop/SE/课题/photo-or-not/node_modules/playwright'
export CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
REVIEW_DIR="$PWD/prototype/review/T03/focused" node prototype/check-watch.cjs
REVIEW_DIR="$PWD/prototype/review/T03/regression" node prototype/check-browser.cjs
REVIEW_DIR='/tmp/hikari-t03-folds-worker-final' node prototype/check-folds.cjs
```

Final outcomes: **246 / 185 / 70 PASS**, respectively; observed Chrome **155.0.8059.85**. All three report zero page errors and zero HTTP(S) requests. Final commands were run separately after the last compact pressure-clearance change. Fixture tests do not validate production services.

Artwork generation also executed successfully:

```sh
python3 -c "from PIL import Image; print('Pillow available')"
python3 prototype/assets/draw-backpack.py
```

Pillow was already available. It is generation-only; no new install or browser/runtime dependency. No remote assets or generation service used.

## Corrected drafts / failures — not current passing evidence

- First screenshot review: upper pocket hid the lower solar meter. Split upper sleeves into intermediate layer behind lower devices. Compact solar was then raised to clear the main lip; compact pressure was raised to keep its trend clear of stored paper. Final screenshots and geometric clearance checks reflect these fixes.
- `anchor-draft-failure.txt`: static yellow-book rotation used the default center origin; corrected to 0 0 with canonical scaled dimensions. Static and animated anchors now agree within 1px. Static paper also accounts for compact paper-host centering.
- `touch-fling-draft-failure.txt`: exact mobile reverse comparison ran during Chrome's native outside-dial touch fling; test now lets native momentum finish for 2 seconds before programmatic seeks. No product scroll interception added.
- `static-layer-test-draft-failure.txt`: clearance test measured the intentionally display:none canonical front in static mode; now measures the matching rear art rectangle. Static foreground is the same foreground SVG via the bag pseudo-element.
- `regression-focus-draft-failure.txt`: one aggregate run timed out after 2 seconds at the inherited modal focus-return wait (`check-browser.cjs:73`). It did not pass; the chained fold command in that invocation consequently did not run. Two later isolated aggregate reruns passed 185 checks; fold was separately run and passed 70, including a final rerun. No claim that the intermittent focus wait is conclusively diagnosed or fixed. Main should repeat it at acceptance.
- Earlier 222-/242-check focused passes and initial 185/70 passes were intermediate; current JSON is the final 246/185/70 evidence. Draft PNGs are explicitly named `draft-*`.

## Evidence retention / limitations / impacts

Historical T01 and T02 directories untouched. Current T03 evidence totals about 11 MB. Full first/current fold PNG suites are in `/tmp/hikari-t03-folds-worker-first` and `/tmp/hikari-t03-folds-worker-final`; retained durable `folds/` contains final result JSON, both onset-strip PNGs and selected hinge/mobile JPEGs rather than another large repeated PNG suite. `focused/` and `regression/` contain current screenshots and JSON.

No public production contract, fixture/schema, migration, subscription service, API, location, identity, telemetry or deployment change. No dependency installation. No edits to root README, TASKS, ARCHITECTURE, VISUAL_DESIGN, requirement/spec, DECISIONS, reference drafts/assets or T01/T02 evidence. `PROGRESS.md` receives unaccepted handoff only.

Limitations: local file:// Chrome only; actual touch events are Chrome emulation, not physical-phone validation. Safari/Firefox/screen readers, real rendering performance and continuous video/frame-by-frame proof not tested. Small mobile housing engraving/LCD typography is supplemented by readable index and enlarged details. Source asset public licensing and inherited historical device provenance remain unverified. Artwork is original SVG/CSS/procedural texture, not a generated photograph. The one intermittent aggregate focus-return timeout remains a review risk. No scope/contract blocker; all work awaits main acceptance.
