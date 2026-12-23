# Two-Minute Demo Recording Script (110s Target, Under 2:00 Cap)

DoraHacks video requirements:
- Upload to public YouTube (playable without login) and attach via `+ Video` next to `+ GitHub Repo` on the Build form.
- Show the task from start to finish in two minutes or less, including one tricky case.
- Speak naturally in your own voice with zero background music.

---

## Pre-recording setup
1. Terminal tab open in `visionpsy-qvac-agent/` showing the tail of `npm run bench` (`Layouts: 3/3 | Safe Stops: 2/2 | Wrong Clicks: 0`).
2. Browser open at the DockSight Workbench (`http://127.0.0.1:3520` or the live Vercel URL) on Tab `01 · Trace Inspector`.

---

## Shot-by-shot walkthrough (0:00 to 1:50)

### 0:00 - 0:18 | Problem and local VisionPsy2 setup
Screen action: Show the top header bar of DockSight (`qvac/VisionPsy2-850M-GGUF · Q4_K_M-imat (550.6 MiB)` on `Apple M4`) beside the terminal output.

Voiceover:
"This is DockSight, a local screenshot-only computer use agent running QVAC VisionPsy2-850M in llama.cpp on an Apple M4 Mac. Everything runs offline from raw PNG screenshots with fictional warehouse data, zero DOM reads, and a separate verifier module."

### 0:18 - 0:52 | Full task across Original, Mirrored, and Rearranged layouts
Screen action: Click `01 · Original` and scrub Steps 1 to 4. Click `02 · Mirrored` and toggle `Show Fixed-Coord Failure` so the red dashed circle shows where fixed coordinates miss. Click `03 · Rearranged` and click `Replay Steps` through Steps 1 to 4.

Voiceover:
"The task is to open return ticket RMA-4082, set its disposition to Restock Bench, and click Commit Return. On the original two-column screen, VisionPsy2 reads each zoomed card crop and completes the return in three clicks. When we mirror the entire screen right-to-left, or rearrange the queue into a shuffled top strip with vertical buttons, fixed coordinates miss completely, while VisionPsy2 reads the relocated labels and finishes all three layouts with zero wrong clicks."

### 0:52 - 1:20 | Safe-stop boundary cases (Missing target and Identical twins)
Screen action: Click `04 · Missing Target`, then click `05 · Identical Twins` showing `Ambiguous Twin #1` and `Ambiguous Twin #2` outlined in amber with `STOP 0 CLICKS` in the verifier panel.

Voiceover:
"Next are the two stop-before-clicking cases. When RMA-4082 is missing from the queue, VisionPsy2 reads the three visible IDs and halts with zero clicks. When two visually identical RMA-4082 cards appear in Slots 1 and 3, VisionPsy2 detects both matches and stops before clicking so it never acts on the wrong return."

### 1:20 - 1:50 | Tricky case and feedback for Tether AI Research
Screen action: Click Tab `03 · Failure Boundaries` showing the mirrored screenshot with the red dashed `Single-pass bbox_2d miss (686,301)` vs the green `Crop-grounded hit (665,250)`, plus `06 · Glyph Decoy (8Z vs 82)` in the rail.

Voiceover:
"For our tricky case, we tested single-pass full-screen bbox_2d coordinate prediction on the mirrored layout. VisionPsy2 got the horizontal column right, but its vertical box shifted 29 pixels below the button onto empty card padding. Pairing pure-PNG region proposals with VisionPsy2 crop reading eliminates that drift and separates an RMA-408Z decoy from RMA-4082. In RESULTS.md, we include reproduction commands and suggest adding desktop button bbox supervision and a 1024-token grounding preset to qvac-visionpsy2."
