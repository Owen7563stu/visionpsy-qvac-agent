# DockSight: Local Screenshot Computer Use with QVAC VisionPsy2-850M

DockSight is a local screen-reading agent and cross-layout test suite built for Track 02 (Computer use) of the Tether QVAC VisionPsy Hackathon.

Warehouse and operations teams often process return intake queues across internal browser tools that cannot ship screenshots to third-party cloud APIs and frequently change column layouts across desktop, mirrored RTL, and tablet views. DockSight runs `qvac/VisionPsy2-850M-GGUF` locally on Apple Silicon via `llama.cpp`, reads screenshots without touching DOM state or fixed coordinates, completes a 3-step fictional return workflow across three distinct layouts (`3/3`), and stops before clicking when the target record is missing or duplicated (`2/2` stops, `0` wrong clicks).

Full executed metrics, screenshots, raw model JSON, and research notes are in [`RESULTS.md`](./RESULTS.md).

## Quick reproduction

Prerequisites:
- Node.js `>= 20`
- `llama.cpp` (`b11938` or newer, providing `llama-server` with `qwen35` + `qwen3vl_merger` support; on macOS Apple Silicon: `brew install llama.cpp`)
- Google Chrome or Chromium installed locally

Run the full suite from a clean clone:

```bash
# 1. Install packages and download verified VisionPsy2-850M GGUF weights (550.6 MiB)
npm install
npm run setup:models

# 2. Build the local sandbox and evaluation workbench
npm run build

# 3. Execute all 3 layouts + 2 safe-stop cases + diagnostic probe and regenerate RESULTS.md
npm run bench
```

Open the trace inspector and interactive sandbox locally:

```bash
npm run start
# Open http://127.0.0.1:3520
```

If you also want to send live custom prompts from Tab 4 of the workbench to your local model server, start `llama-server` in a second terminal with `bash scripts/start-llama-server.sh`.

## Hardware and model configuration

| Component | Exact setup used for `RESULTS.md` |
| --- | --- |
| Device | Apple M4, 24 GB unified memory, macOS 26.5 (`darwin arm64`) |
| Inference server | `llama-server` (`llama.cpp 1.2.0`, build `13368`) on Metal GPU (`-ngl 99`) |
| Model repository | [`qvac/VisionPsy2-850M-GGUF`](https://huggingface.co/qvac/VisionPsy2-850M-GGUF) (Apache-2.0) |
| Language weights | `VisionPsy2-850M-q4_k_m-imat.gguf` (`442.3 MiB`, SHA-256 `099b4eb34a15721bcc30f0213b8e46de86b2a7a4408b9d3c27cb1770233b4c46`) |
| Vision projector | `mmproj-VisionPsy2-850M-q8.gguf` (`108.3 MiB`, SHA-256 `fb80f1cd24bc14b359cc19e5507bcd27b002b52bf82efe9e2810fed435cbc5d8`) |
| Mandatory runtime flags | `--temp 0 --jinja --chat-template-kwargs '{"enable_thinking":false}' --image-min-tokens 1024 --image-max-tokens 4096` |
| Message order | Base64 PNG `image_url` placed before the `text` prompt in every user message |

## What we built vs what we reused

Reused open-source components:
- `qvac/VisionPsy2-850M-GGUF` weights from Tether AI Research
- `llama.cpp` (`llama-server`) for local OpenAI-compatible multimodal inference
- `playwright-core` strictly for headless screenshot capture (`page.screenshot`) and raw coordinate clicking (`page.mouse.click(x, y)`)
- Next.js, React, `pngjs`, and Vitest

Built for this project:
- `agent/pixel-detector.ts`: pure-PNG connected-component button segmentation operating on RGBA pixel buffers (`< 4 ms` per frame, zero DOM or accessibility tree reads)
- `agent/runner.ts`, `agent/prompts.ts`, `agent/visionpsy-client.ts`, `agent/image-ops.ts`: screenshot-only Computer Use loop where `VisionPsy2-850M` reads zoomed card and button crops, halts on missing or duplicate targets, rejects single-character decoys (`RMA-408Z` vs `RMA-4082`), and confirms post-commit state visually
- `verifier/check-run.ts`: isolated post-run verifier separated from `agent/` that grades task completion, stop behavior, and wrong clicks from the sandbox audit ledger after the agent exits
- `src/app/sandbox/page.tsx`: deterministic fictional warehouse return desk (`Dockside RMA Intake Sandbox`) with `original`, `mirrored`, `rearranged`, `missing_target`, `duplicate_targets`, and `tricky_lookalike` modes
- `src/app/page.tsx`: browser trace inspector showing every captured screenshot, crop patch, bounding box, click coordinate, fixed-coordinate failure comparison, and single-pass `bbox_2d` diagnostic

## Prompt templates sent to VisionPsy2-850M

All prompts live in [`agent/prompts.ts`](./agent/prompts.ts) and send the PNG image before the text question with `temperature: 0` and `enable_thinking: false`:

1. Queue card crop reader (`step1_read_queue_card_*`):
   `This image is a zoomed crop of one return-queue card. Read the exact RMA ticket ID badge (such as RMA-XXXX, paying strict attention to every letter and digit like 2 vs Z or 8 vs 5) and the text inside the action button. Reply ONLY in valid JSON: {"ticket_id":"<exact_id>","button_text":"<button_label>"}`
2. Workspace control reader (`step2_read_control_*`, `step3_read_control_*`):
   `This image is a zoomed crop of a single UI button. Read the exact visible label text printed inside the button. Reply ONLY in valid JSON: {"button_text":"<exact_label>"}`
3. Post-commit confirmation (`step4_visual_commit_confirmation`):
   `Inspect this screenshot and verify whether a green RETURN COMMITTED confirmation panel is displayed, and read the committed ticket ID and disposition shown on screen. Reply ONLY in valid JSON: {"committed":true,"visible_ticket_id":"<id>","visible_disposition":"<disposition>","banner_text":"<summary>"}`
4. Full-screen `bbox_2d` diagnostic probe (`diagnostic_direct_fullscreen_bbox_2d`):
   `Inspect this full desktop screenshot. Locate the clickable "Inspect Ticket" button belonging to ticket "RMA-4082" and return its [x1, y1, x2, y2] bounding box (0-1000 scale). Reply ONLY in valid JSON: {"ticket_id":"RMA-4082","bbox_2d":[x1,y1,x2,y2]}`

## Verification commands

```bash
npm run typecheck        # TypeScript strict check across agent, verifier, scripts, and UI
npm test                 # Vitest unit + agent/verifier isolation + artifact integrity checks
npm run audit:humanizer  # Static boundary & prose cleanliness check
npm run test:e2e         # Headless desktop (1440x900) and mobile (390x844) Playwright verification
```

## License

Code in this repository is released under the [MIT License](./LICENSE). `VisionPsy2-850M` weights are released by Tether Data, S.A. de C.V. under Apache-2.0 for research and educational use.
