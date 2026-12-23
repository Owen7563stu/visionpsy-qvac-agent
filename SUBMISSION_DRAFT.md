# DoraHacks Build Submission Draft (VisionPsy Hackathon)

Submit between 2027-01-11 12:00 UTC (20:00 HKT) and 2027-01-17 16:00 UTC (2027-01-18 00:00 HKT) at `https://dorahacks.io/hackathon/visionpsy/detail`.

## Project title
DockSight: Local Cross-Layout Computer Use Agent with QVAC VisionPsy2-850M

## Selected track
`02 · Computer use`

## Project description (paste into Build overview)

### Who it helps and what problem it solves
Operations and warehouse intake teams work inside internal browser consoles where screenshots contain return records and internal SKUs that must stay on the local device, and where responsive updates or RTL localization rearrange columns and button positions. Fixed-coordinate macros fail whenever a panel flips, while DOM-scraping scripts fail across canvas or remote-desktop views.

### What we built during the hackathon
We built DockSight, a local screenshot-only Computer Use agent and evaluation workbench powered on-device by `qvac/VisionPsy2-850M-GGUF`:

1. Pixel-only agent (`agent/`), which receives only raw `1000x700` PNG buffers and dispatches `(x, y)` clicks. It pairs a `< 4 ms` pure-PNG connected-component button proposer with local `VisionPsy2-850M` crop reading to match target tickets, select shuffled dispositions, commit returns, and stop with `0` clicks when a target is missing or duplicated.
2. Isolated verifier (`verifier/check-run.ts`), kept separate from `agent/`, which grades task completion, stop behavior, and wrong clicks from the sandbox audit log only after the agent finishes.
3. Cross-layout fictional sandbox (`/sandbox`) and trace inspector (`/`), testing the same 3-step task (`RMA-4082 -> Restock Bench -> Commit Return`) across `original`, `mirrored`, and `rearranged` layouts plus `missing_target`, `duplicate_targets`, and an `RMA-408Z` glyph decoy stress test.

### What we reused
- `qvac/VisionPsy2-850M-GGUF` (`VisionPsy2-850M-q4_k_m-imat.gguf` + `mmproj-VisionPsy2-850M-q8.gguf`)
- `llama.cpp` (`llama-server` `1.2.0`) on Apple M4 Metal GPU
- `playwright-core` for screenshot capture and raw mouse clicks
- Next.js, React, `pngjs`, and Vitest

### Measured Track 02 results (`RESULTS.md`)
- Completed tasks across 3 layouts: 3 / 3 (`original`, `mirrored`, `rearranged`)
- Correct stops before clicking: 2 / 2 (`missing_target`, `duplicate_targets`)
- Wrong clicks: 0
- Glyph decoy stress test (`RMA-408Z` above `RMA-4082`): Passed (`0` wrong clicks)

---

## Three mandatory Build form questions

### 1. Your model setup
Model: `qvac/VisionPsy2-850M-GGUF` (`VisionPsy2-850M-q4_k_m-imat.gguf` 442.3 MiB + `mmproj-VisionPsy2-850M-q8.gguf` 108.3 MiB = 550.6 MiB total, verified by SHA-256 in `npm run setup:models`).

Device and runtime: Apple M4 (24 GB RAM, macOS 26.5 `arm64`) running `llama-server` (`llama.cpp 1.2.0`, build `13368`) on Metal GPU (`-ngl 99`).

Flags and prompt layout: `--temp 0 --jinja --chat-template-kwargs '{"enable_thinking":false}' --image-min-tokens 1024 --image-max-tokens 4096`, with the PNG image placed before the text prompt in every user message. No second cloud or local planner model is required.

### 2. Where to find your results
Repository path: `RESULTS.md` at the root of the GitHub repository (`public/results/latest-run.json` stores the full machine-readable trace and `public/results/screenshots/` stores all raw, cropped, and annotated PNGs).

Browser inspector: Live interactive trace viewer deployed on Vercel (Tab 1 for step-by-step traces and safe-stop overlays, Tab 3 for the single-pass `bbox_2d` diagnostic comparison).

### 3. One difficult case you would like Research to improve
Tested case: Single-pass full-screen `bbox_2d` button localization on `?variant=mirrored` (`1000x700` desktop screenshot), where the `Inspect Ticket` button for `RMA-4082` sits in the right column at pixel box `[606, 228, 724, 272]`.

Expected output: A `bbox_2d` box whose center lands inside `[606..724, 228..272]`.

Actual VisionPsy2-850M output: `{"ticket_id": "RMA-4082", "bbox_2d": [576, 375, 796, 484]}`, mapping to pixel center `(686, 301)`, which lands `29px` below the button on non-interactive card padding (a wrong click). On an uncropped `1000x700` test with `RMA-408Z` above `RMA-4082`, full-screen reading also substituted `8Z -> 82` until cropped.

Requested improvements for Tether AI Research:
1. Add desktop multi-column GUI grounding supervision (`32-48px` buttons, mirrored RTL panels, nested table rows) to VisionPsy post-training so single-pass `bbox_2d` coordinates stay tight vertically without needing external region proposals.
2. Add a `grounding` preset to `tether-ai-research/qvac-visionpsy2` (`--image-min-tokens 1024 --temp 0 --jinja --chat-template-kwargs '{"enable_thinking":false}'`), since the current `IMAGE_MIN_TOKENS=64` mobile default under-samples small desktop UI labels.
3. Include hard-negative alphanumeric UI pairs (`82` vs `8Z`, `0` vs `O`) and duplicate-target abstention examples in post-training.
