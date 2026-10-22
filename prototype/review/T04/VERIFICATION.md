# T04 — canonical subscription slip extraction / 主代理已验收

2026-10-22 主代理独立复核实现与桌面／手机抽出起点、中点、落定画面，并重跑全部八项语法、本地26、抽单256、综合186、怀表246、折叠70：全部通过，零页面错误／外部请求。独立输出 `/tmp/hikari-t04-main-{slip,browser,watch,folds}`。以下保留 worker 原始交接与历史调试记录，不将当时未验收状态当作当前任务状态。

**Worker handoff: UNACCEPTED, awaiting main-agent visual review/acceptance.** No TASKS checkbox changed. Implemented only T04, dependent on accepted T03; existing T02/T03 art, data, reading nodes and references preserved.

## Identity / changed files

Configured `spec-worker-sol-high` / `openai-codex/gpt-6.1-sol` / high, per user routing. Observed PI environment reports `PI_MODEL=gpt-6.1-sol`, `PI_PROVIDER=openai-codex`, `PI_REASONING_LEVEL=high`; metadata, not independent server-side runtime attestation.

Existing: `prototype/index.html`, `styles.css`, `app.js`, `check-browser.cjs`, `check-watch.cjs`, `check-folds.cjs`, `README.md`, `assets/PROVENANCE.md`, root `PROGRESS.md` append. New: `prototype/check-slip.cjs`, `prototype/review/T04/` JPG/JSON/report. No new third-party assets. No changes to root README/TASKS/ARCHITECTURE/VISUAL_DESIGN/DECISIONS, `data.js`, `check-local.cjs`, `hour-control.cjs`, accepted original artwork, `temp/refs/` or earlier review evidence.

## Observable behavior and acceptance evidence

| Card acceptance | Implementation and evidence |
| --- | --- |
| Red-lined slip already tucked inside pages, slides from paper sleeve, clears then settles; depth/contact shadow, no cut/fade/viewport entry | The **original `#subscription` itself** peeks 43px above a measured sleeve lip on the real final right page. Its lower body is clipped behind that paper edge until pulled clear. Only after clearance does it enlarge/move to the final reading location. CSS lip/contact shadows and paper stack; no opacity replacement or snapshot. `focused/T04-{1440,1920,390}-{tucked,mid,clear,final}.jpg`, actually opened for visual inspection. Mobile final limitation paragraph has dedicated bottom whitespace, so the tucked header does not cover it. |
| Forward/reverse onset, midpoint and handoff continuous; actual book geometry; mobile current genre and natural reading | `check-slip.cjs`: 11 forward + 11 reverse keyframes per viewport; onset plateau <1px, sleeve-to-actual-page edge <1px, final fixed-to-normal-flow match <2px, reverse rectangles/clipping match within .1px. Full numeric samples in `focused/results.json`. Three mobile genres tested without horizontal reset; actual Chrome touch horizontal swipe **and** native vertical touch read tested. Reverse screenshot files explicitly named `*-reverse-tucked.jpg`. No wheel/touchmove interception. |
| One canonical active form; state and focus safety; resize/static/navigation | No form clone exists: the same DOM node remains inside `.slip-home`; only its fixed/normal-flow positioning changes. Decorative sleeve lip is ID/control-free, inert/aria-hidden. Form itself inert/aria-hidden during transit, programmatic focus refused; stable form and radio group keyboard reachable. Literal place, 12:00 choice and preview survive reverse/forward, 1090/1150/390/1440 reflow, an actual mid-extraction breakpoint resize, manual static and mobile live reduced-motion changes. Chapter links reliably resolve stable final/previous scene positions. `focused/results.json`, `*-preview.jpg`, `T04-static-preview.jpg`. |
| Static/reduced mode sequential, fully functional; safety retained | Reduced 1440 and 390 start with one normal-flow active form and no extraction. 07:00 preview succeeds; 12:00, whitespace rejection, literal `<img src=x onerror=alert(1)>` as text, no generated markup, edit focus and stop checked in focused + aggregate. No real subscription, sending, identity, storage or network added. `T04-reduced-{1440,390}.jpg`, mobile/desktop preview images. |
| Requested screenshots, documentation, prior scene regression | 1440×960, 1920×958, 390×844 plus static/reduced screenshots captured and inspected; README documents final native-scroll timing and updated commands; provenance records original CSS sleeve and reuse of existing paper texture. Final aggregate186 + watch246 + folds70 pass, including all prior geometry/data/hour/handbook assertions. Earlier artifacts preserved. |

Timing: original wide reading distance remains 900vh, `.785/.875/.96` stable pages, `.83/.91` turns unchanged. Wide sticky world extended from 1000vh to 1250vh: an appended 250vh slip interval, not compressed reading. Compact original 680vh reading distance / 780svh stage unchanged; normal-flow reader only sticks after its full selected spread has been read, then a 250vh extraction tail. `q=0–.04` tucked pause; `.04–.56` pull/clear; `.56–.88` move/enlarge/book lets go; `.88–1` settled pause; `1` exact normal-flow handoff and controls activation. Test seek helpers now read the original `data-reading-distance`, so extending the tail does not remap T02/T03 keyframes or weaken assertions.

## Final commands and outcomes

From repository root, Node observed v24.3.0, Chrome observed 155.0.8059.85. Browser checks use file:// directly; no HTTP server or package install necessary.

```sh
for f in prototype/*.js prototype/*.cjs; do
  node --check "$f" || exit
  printf 'PASS syntax: %s\n' "$f"
done
node prototype/check-local.cjs
export PLAYWRIGHT_MODULE='/Users/jay/Desktop/SE/课题/photo-or-not/node_modules/playwright'
export CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
REVIEW_DIR="$PWD/prototype/review/T04/focused" node prototype/check-slip.cjs
REVIEW_DIR="$PWD/prototype/review/T04/regression" node prototype/check-browser.cjs
REVIEW_DIR='/tmp/hikari-t04-watch-final' node prototype/check-watch.cjs
REVIEW_DIR='/tmp/hikari-t04-folds-final' node prototype/check-folds.cjs
REVIEW_DIR='/tmp/hikari-t04-focus-guard-repeat1' node prototype/check-browser.cjs
REVIEW_DIR='/tmp/hikari-t04-focus-guard-repeat2' node prototype/check-browser.cjs
```

- All **eight** JS/CJS syntax checks PASS, including four original required scripts.
- Local PASS: 26 local references, exactly 24 unique hours and unchanged fixture/context/missing/state regressions.
- Final focused T04 **256 PASS** (`focused/results.json`).
- Final aggregate **186 PASS**, then **two further isolated 186 PASS** runs (`regression/browser-results.json`, `aggregate-repeat{1,2}-results.json`).
- Final watch/backpack **246 PASS** (`watch-results.json`; full current art screenshots in `/tmp/hikari-t04-watch-final`).
- Final creases/folds **70 PASS** (`fold-results.json`; full large PNG suite in `/tmp/hikari-t04-folds-final`, not duplicated into repository).
- All final reports: zero browser page errors and zero HTTP(S) requests. Current T04 evidence ~5 MB; no repeated draft PNG suites added.

## Failures / narrow regression correction

Not all earlier attempts passed. Three aggregate attempts timed out at the inherited 2-second modal focus-return assertion: output dirs `/tmp/hikari-t04-regression-draft`, `/tmp/hikari-t04-aggregate-final-repeat`, `/tmp/hikari-t04-focus-diagnostic-repeat`. An intermediate diagnostic run and the earlier durable aggregate passed 185; this did not establish a fix. Preserved `aggregate-draft-focus-timeout.txt`, `aggregate-diagnostic-failure.txt`, and `aggregate-focus-diagnostic.json` record failure and observed context: **09:00 pressure dialog closed, bag still active at p=.4600, but focus had returned to previous wind button**.

The diagnostic established the delayed native `close` callback could steal a subsequent intentional focus: native dialog close already restores focus synchronously, then our queued unconditional restoration could overwrite a later `pressure.focus()` before Enter. Minimal app guard now ignores stale close events if a new dialog is already open and restores manually only if focus is still inside the closed dialog or on body. Existing Escape/focus assertions were not relaxed. Aggregate adds one deterministic native-close/immediate-next-focus regression, increasing 185→186; all three final isolated runs passed after this change. This is a preservation fix to existing modal interaction, not a new feature or scene redesign.

During diagnostic-only test editing, one `node ...check-browser.cjs` invocation failed with `SyntaxError: Unexpected token ')'` (incorrect parentheses in the new diagnostic writer); corrected immediately, then all eight final syntax checks passed. Initial visual draft also showed the mobile book behind the final intro and the tucked header overlapping a limitation paragraph; corrected by letting the reader travel fully below the viewport and reserving bottom sleeve whitespace. No initial draft screenshot is claimed as acceptance evidence.

## Impacts / limitations

No production API/schema/contract/migration, service, subscription, runtime dependency, font, install, secrets or environment changes. Existing externally supplied assets retain unverified publication licensing; local review only. Local Playwright/Chrome are verification tooling, not prototype viewing dependencies. No real weather/location/WeChat/provider correctness tested.

Chrome desktop and touch emulation only, not physical phones, Safari/Firefox, screen-reader certification or performance testing. Sampled reversible geometry/screenshots are not an every-frame/video continuity proof. Mobile full/preview form intentionally remains a long normal-flow document and requires natural scrolling to reach its lower controls. Main/user still own visual judgment and final acceptance; no remaining implementation blocker known. No later task started.
