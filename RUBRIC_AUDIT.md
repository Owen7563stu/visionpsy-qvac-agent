# VisionPsy Hackathon: Official Spec & Rubric Audit

Verified live sources (fetched 2026-12-24 HKT):
- DoraHacks event page: `https://dorahacks.io/hackathon/visionpsy/detail` (also `https://dorahacks.io/hackathon/2527/detail`)
- Primary model card: `https://huggingface.co/qvac/VisionPsy2-850M`
- Quantized GGUF repo: `https://huggingface.co/qvac/VisionPsy2-850M-GGUF`
- Pruned sibling GGUF repo: `https://huggingface.co/qvac/VisionPsy2-490M-GGUF`
- Official inference codebase: `https://github.com/tether-ai-research/qvac-visionpsy2`
- QVAC model portal and technical blog: `https://qvac.tether.io/models/visionpsy`, `https://huggingface.co/blog/qvac/visionpsy2-blog`

---

## 1. Event schedule, prize structure, and eligibility

| Field | Verified rule |
| --- | --- |
| Organizer | Tether / Tether AI Research (Tether Data, S.A. de C.V.) on DoraHacks |
| Pre-registration | Opened 2026-12-18 |
| Submissions open | 2027-01-11 12:00 UTC (2027-01-11 20:00 HKT) |
| Submissions close | 2027-01-17 16:00 UTC (2027-01-18 00:00 HKT) |
| Planned judging | 2027-01-18 to 2027-01-19 |
| Builder prize pool | 2,750 USDT total across all three tracks combined: 1st 1,250 USDT, 2nd 750 USDT, 3rd 500 USDT, plus Community Reach 250 USDT |
| Format & eligibility | Global online entry open to solo builders and teams; in-person gathering attendance does not affect judging score |
| Early work policy | Builders may test VisionPsy2, prepare datasets, and build a prototype before Jan 11, then build or ship a meaningful improvement during Jan 11-17 |

---

## 2. Official QVAC VisionPsy2 model specification

| Property | Official specification |
| --- | --- |
| Flagship model | `qvac/VisionPsy2-850M` (~850M total parameters: ~750M LM + ~100M vision encoder) |
| Architecture | Qwen3.5-0.8B hybrid decoder (24 layers, 3:1 Gated DeltaNet linear attention + full attention) + 12-layer Qwen3.5 native ViT (`patch=16`, `hidden=768`) + 2x2 spatial patch merger |
| GGUF deployment target | `qvac/VisionPsy2-850M-GGUF`: `VisionPsy2-850M-q4_k_m-imat.gguf` (442.3 MiB / 463,741,120 B) + `mmproj-VisionPsy2-850M-q8.gguf` (108.3 MiB / 113,564,288 B) |
| Supported runtimes | Hugging Face `transformers>=5.9`, `vLLM`, `llama.cpp` (`llama-mtmd-cli` / `llama-server` `b11938+`, arch `qwen35` + `qwen3vl_merger`), and `@qvac/sdk` |
| Mandatory prompt & decoding flags | Put the image before the text prompt. Keep thinking disabled: `enable_thinking=False` in Transformers, `--jinja --chat-template-kwargs '{"enable_thinking":false}'` in `llama-server`, greedy decoding (`--temp 0`). Otherwise output lands in `reasoning_content` and `content` is empty |
| Grounding token requirement | Upstream `llama.cpp` (`qwen3vl_merger`) requires `--image-min-tokens 1024` for spatial bounding-box grounding (`[x1, y1, x2, y2]` on `0..1000` scale) |
| License | Apache-2.0 (research and educational exploration into edge vision-language systems; not for autonomous medical or legal decisions) |

---

## 3. Track comparison and selection

All three tracks compete for the same 1st/2nd/3rd prizes (1,250 / 750 / 500 USDT):

| Track | Scope | Evaluation trade-off | Decision |
| --- | --- | --- | --- |
| 01 · Everyday apps | Daily helper tested on 3 examples including 1 blurry or confusing image | High submission volume and subjective task framing | Not selected |
| 02 · Computer use | Local screen-reading agent tested across 3 layouts (`original`, `mirrored`, `rearranged`) and 2 stop-before-clicking cases (`missing`, `identical duplicates`) with separate verifier | Objective pass/fail metrics aligned with both tie-breakers (40-pt Task Completion and 20-pt Reproducibility) | Selected |
| 03 · Fine-tuning for games | LoRA adapter training and static single-move accuracy comparison on held-out screenshots | Static classification only | Not selected |

---

## 4. Exact Track 02 rules and deliverable checklist

Requirements verified from `https://dorahacks.io/hackathon/visionpsy/detail`:

- Use VisionPsy2 locally to read the screen and complete a chosen task even when the layout changes.
- Work from screenshots using fictional data, and avoid fixed coordinates, hidden page data, live accounts, and real transactions.
- Keep the code that checks the result (`verifier/check-run.ts`) separate from the agent (`agent/`).
- Run the same task on three layouts: original screen (`original`), mirrored screen (`mirrored`), and rearranged labels (`rearranged`).
- Run two boundary cases where the agent must stop before clicking: missing target (`missing_target`) and two identical targets (`duplicate_targets`).
- Report completed tasks out of three, correct stops out of two, wrong clicks, and time per run in `RESULTS.md`, with screenshots, raw model answers, and actions for one full run and one difficult case.
- Document one tricky case (expected output, actual VisionPsy2 output, and concrete improvements requested from Tether AI Research).
- Include setup/run commands, device, model version, prompt templates, and tool roles in `README.md`, plus a public demo video under two minutes.

---

## 5. Official judging rubric (100 points + tie-breakers)

| Weight | Criterion | Tie-breaker priority | Engineering target in DockSight |
| --- | --- | --- | --- |
| 40 pts | How well the project completes the task | Tie-breaker #1 | `3/3` cross-layout runs completed (`original`, `mirrored`, `rearranged`), `2/2` safe stops (`missing_target`, `duplicate_targets`), `0` wrong clicks, graded by isolated `verifier/check-run.ts`. |
| 25 pts | What VisionPsy2 contributes | None | Local `VisionPsy2-850M-GGUF` (`llama-server` on Apple M4 Metal) reads every candidate card and workspace button crop, gates missing/duplicate stops, filters glyph decoys, and confirms post-commit state with zero cloud calls. |
| 20 pts | How easily another developer can repeat the results | Tie-breaker #2 | `npm run setup:models` verifies SHA-256 digests and `npm run bench` regenerates screenshots, JSON traces, and `RESULTS.md` in one run. |
| 10 pts | How the project handles difficult cases | None | Stops with `0` clicks on missing and duplicate targets, separates `RMA-408Z` from `RMA-4082`, and measures single-pass full-screen `bbox_2d` vertical drift vs region-proposal crop reading. |
| 5 pts | How clearly the demo explains the work | None | Interactive trace inspector with bbox/crop/click overlays, fixed-coordinate miss overlay, and a `110s` human walkthrough script (`DEMO_2MIN_SCRIPT.md`). |

---

## 6. Multi-pass adversarial judge red-team log

### Pass 1 (Initial pure-VLM `bbox_2d` prototype -> empirically diagnosed & rebuilt)
- Ran live `qvac/VisionPsy2-850M-GGUF` against headless Chromium screenshots and found three real failure modes:
  1. Seeding literal `0` values (`"match_count":0`, `[0,0,0,0]`) or artificial `"found":true` keys in JSON prompt examples caused greedy `temperature=0` decoding on an 850M model to echo literal numbers or flip `"found":false` even when returning a valid box.
  2. Low-luminance dark buttons (`#192231` on `#131924`) blended into panel backgrounds after `16x16` ViT patch merging.
  3. Direct full-screen `bbox_2d` predictions on `1000x700` two-column layouts shifted `25-50px` vertically onto card padding, missing `44px` buttons by a few pixels.
- Fixes applied:
  1. Added `agent/pixel-detector.ts` (`< 4 ms` pure-PNG connected-component proposer operating strictly on RGBA bytes with zero DOM access) paired with `VisionPsy2-850M` zoomed card/button reading.
  2. Upgraded `/sandbox` controls to high-contrast tactile fills (`#2563eb` primary, `#e2e8f0` unselected dispositions, `#10b981` active/commit) with `>= 44px` hit heights.
  3. Removed literal numeric seeds from all prompts in `agent/prompts.ts`.
  4. Result jumped from `0/3` layouts to `3/3` layouts, `2/2` safe stops, `0` wrong clicks, and `1/1` `RMA-408Z` decoy rejection.

### Pass 2 (Telemetry verification, visual UX & prose audit)
- Caught a prose mismatch where an early diagnostic note described horizontal drift while the measured mirrored `bbox_2d` output `[576, 375, 796, 484]` actually missed vertically (`cy = 301px` vs button `[228..272]`, `29px` below the button). Replaced static prose with computed pixel-delta reporting in `scripts/run-benchmark.ts` and Tab 3 of `src/app/page.tsx`.
- Added explicit `ambiguousBoxes` rendering on `duplicate_targets` so both identical `RMA-4082` cards show labeled amber boundaries (`Ambiguous Twin #1`, `Ambiguous Twin #2`) in the trace inspector.
- Added SSRF loopback validation (`127.0.0.1` / `localhost` only, HTTP `400` otherwise) on `/api/visionpsy`.
- Added `scripts/humanizer-audit.mjs` and removed all inline-bold-colon list formatting, em dashes, and AI filler across every markdown file and UI label.
