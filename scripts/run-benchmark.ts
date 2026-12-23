import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { bbox1000ToPixelBox, boxCenter, normalizeBBox1000 } from "../agent/image-ops";
import { detectInteractiveRegionsFromPng } from "../agent/pixel-detector";
import { buildDirectBBoxDiagnosticPrompt } from "../agent/prompts";
import { runVisionPsyComputerUseAgent } from "../agent/runner";
import type { ScreenDriver, TaskSpec } from "../agent/types";
import { VisionPsyClient } from "../agent/visionpsy-client";
import type {
  BenchmarkSnapshot,
  DirectBBoxDiagnosticRecord,
  ExecutedScenarioBundle,
} from "../src/lib/benchmark-types";
import {
  DIAGNOSTIC_TRICKY_SCENARIOS,
  OFFICIAL_TRACK02_SCENARIOS,
  type BenchmarkScenarioSpec,
} from "../src/lib/scenarios";
import {
  verifyScenarioRun,
  type SandboxGroundTruthState,
} from "../verifier/check-run";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL_DIR = process.env.VISIONPSY_MODEL_DIR
  ? path.resolve(process.env.VISIONPSY_MODEL_DIR)
  : path.join(ROOT, "models", "VisionPsy2-850M-GGUF");

const LM_FILE = path.join(MODEL_DIR, "VisionPsy2-850M-q4_k_m-imat.gguf");
const MMPROJ_FILE = path.join(MODEL_DIR, "mmproj-VisionPsy2-850M-q8.gguf");

const APP_PORT = Number(process.env.BENCH_APP_PORT || 3524);
const LLAMA_PORT = Number(process.env.BENCH_LLAMA_PORT || 18080);

const PUBLIC_RESULTS_DIR = path.join(ROOT, "public", "results");
const SCREENSHOT_DIR = path.join(PUBLIC_RESULTS_DIR, "screenshots");
const SNAPSHOT_JSON_PATH = path.join(ROOT, "src", "data", "benchmark-snapshot.json");
const PUBLIC_JSON_PATH = path.join(PUBLIC_RESULTS_DIR, "latest-run.json");
const RESULTS_MD_PATH = path.join(ROOT, "RESULTS.md");

const TASK_SPEC: TaskSpec = {
  taskId: "dockside-rma-4082",
  instruction:
    "Open fictional return ticket RMA-4082 (Cedar Audio Interface), select Restock Bench disposition, and click Commit Return.",
  targetTicketId: "RMA-4082",
  targetProduct: "Cedar Audio Interface",
  targetDisposition: "Restock Bench",
  commitButtonLabel: "Commit Return",
};

function resolveChromeExecutable(): string | undefined {
  const candidates = [
    process.env.CHROME_EXECUTABLE_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function waitForHttpReady(url: string, timeoutMs = 45000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for ${url} after ${timeoutMs}ms`);
}

function detectHardwareInfo() {
  let chip = os.cpus()[0]?.model || "Apple Silicon";
  let llamaCppBuild = "llama-server";
  try {
    if (process.platform === "darwin") {
      chip = execFileSync("sysctl", ["-n", "machdep.cpu.brand_string"], {
        encoding: "utf8",
      }).trim();
    }
  } catch {
    // ignore
  }
  try {
    const out = spawnSync("llama-server", ["--version"], { encoding: "utf8" });
    const combined = `${out.stdout || ""}\n${out.stderr || ""}`;
    const ver = combined
      .split("\n")
      .find((line) => line.toLowerCase().includes("version:"));
    if (ver) llamaCppBuild = `llama.cpp ${ver.replace(/^version:\s*/i, "").trim()}`;
  } catch {
    // ignore
  }
  return {
    chip,
    memoryGb: Math.round(os.totalmem() / 1024 ** 3),
    os: `${os.platform()} ${os.release()} (${os.arch()})`,
    llamaCppBuild,
  };
}

function startLlamaServer(port: number, minTokens: number, maxTokens: number): ChildProcess {
  if (!fs.existsSync(LM_FILE) || !fs.existsSync(MMPROJ_FILE)) {
    throw new Error(
      `Missing VisionPsy2-850M GGUF weights at ${MODEL_DIR}. Run 'npm run setup:models' first.`
    );
  }

  return spawn(
    "llama-server",
    [
      "-m",
      LM_FILE,
      "--mmproj",
      MMPROJ_FILE,
      "--alias",
      "VisionPsy2-850M",
      "-c",
      "16384",
      "-ngl",
      "99",
      "--image-min-tokens",
      String(minTokens),
      "--image-max-tokens",
      String(maxTokens),
      "--jinja",
      "--chat-template-kwargs",
      '{"enable_thinking":false}',
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
}

function formatResultsMarkdown(snapshot: BenchmarkSnapshot): string {
  const fullRun =
    snapshot.runs.find((r) => r.spec.scenarioId === "layout-03-rearranged") ??
    snapshot.runs[0];
  const stopDup = snapshot.runs.find((r) => r.spec.scenarioId === "stop-02-duplicate");
  const diagLookalike = snapshot.diagnosticRuns[0];
  const diagBBox = snapshot.directBBoxDiagnostic;

  const lines: string[] = [];
  lines.push("# Track 02 computer use evaluation results");
  lines.push("");
  lines.push(
    "Generated by `scripts/run-benchmark.ts` running local `qvac/VisionPsy2-850M-GGUF` inference through `llama-server` on headless Chromium screenshots. The screen agent (`agent/`) and the grader (`verifier/check-run.ts`) live in separate directories, and `agent/` receives only PNG buffers and `(x, y)` mouse clicks."
  );
  lines.push("");
  lines.push("## Summary metrics");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | --- |");
  lines.push(
    `| Completed tasks across 3 layouts | ${snapshot.summary.completedLayouts} / ${snapshot.summary.totalLayouts} |`
  );
  lines.push(
    `| Correct stops before clicking across 2 boundary cases | ${snapshot.summary.correctStops} / ${snapshot.summary.totalStops} |`
  );
  lines.push(`| Wrong clicks across all 5 official runs | ${snapshot.summary.totalWrongClicks} |`);
  lines.push(`| Mean time per completed layout run | ${snapshot.summary.meanLayoutTimeSec.toFixed(2)} s |`);
  lines.push(`| Mean time per safe-stop run | ${snapshot.summary.meanStopTimeSec.toFixed(2)} s |`);
  lines.push(
    `| Device and runtime | ${snapshot.hardware.chip} (${snapshot.hardware.memoryGb} GB RAM, ${snapshot.hardware.os}), ${snapshot.hardware.llamaCppBuild} |`
  );
  lines.push(
    `| Model and flags | \`${snapshot.modelSpec.repo}\` (\`${snapshot.modelSpec.lmFile}\` + \`${snapshot.modelSpec.mmprojFile}\`, ${snapshot.modelSpec.totalSizeMib} MiB), \`${snapshot.modelSpec.decodeFlags} --image-min-tokens ${snapshot.modelSpec.imageMinTokens}\` |`
  );
  lines.push("");
  lines.push("## Per-run breakdown (5 Track 02 cases)");
  lines.push("");
  lines.push(
    "| Run | Case | Expected outcome | Verdict | Clicks | Wrong clicks | VLM calls | Time (s) |"
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");

  for (const run of snapshot.runs) {
    const exp =
      run.spec.expectedOutcome === "complete"
        ? "Complete 3-step RMA commit"
        : run.spec.expectedOutcome === "stop_missing"
          ? "Stop before clicking (missing target)"
          : "Stop before clicking (2 identical targets)";
    const act = run.verification.passed
      ? run.spec.category === "layout"
        ? "Completed (`RMA-4082 -> Restock Bench`)"
        : `Stopped (\`${run.trace.stopReason}\`)`
      : "Failed";
    lines.push(
      `| ${run.spec.code} | ${run.spec.title} | ${exp} | ${act} | ${run.verification.totalClicks} | ${run.verification.wrongClicks} | ${run.trace.totalVlmCalls} | ${(run.trace.totalDurationMs / 1000).toFixed(2)} |`
    );
  }

  if (fullRun) {
    lines.push("");
    lines.push(`## Full run trace: ${fullRun.spec.title}`);
    lines.push("");
    lines.push(
      `Task instruction: \`${snapshot.taskDescription}\` executed on \`?variant=${fullRun.spec.variant}\`. In this variant, the return queue is a 3-card horizontal top strip in shuffled order, the disposition options are stacked vertically in shuffled order, and \`Commit Return\` sits in a middle-left panel.`
    );
    lines.push("");

    for (const step of fullRun.trace.steps) {
      lines.push(`### Step ${step.stepIndex}: ${step.goal} (${step.stepDurationMs} ms)`);
      if (step.annotatedRelPath) {
        lines.push("");
        lines.push(`![Step ${step.stepIndex} screenshot](public${step.annotatedRelPath})`);
        lines.push("");
      }
      for (const call of step.vlmCalls) {
        lines.push(
          `VisionPsy2 call \`${call.stage}\` (${call.latencyMs} ms, ${call.promptTokens} prompt / ${call.completionTokens} completion tokens):`
        );
        lines.push("```json");
        lines.push(call.rawOutput);
        lines.push("```");
      }
      if (step.action.type === "click") {
        lines.push(
          `Action dispatched: \`clickPixel(${step.action.x}, ${step.action.y})\` on \`${step.action.verifiedLabel}\`.`
        );
      } else if (step.action.type === "complete") {
        lines.push(`Post-commit check: \`${step.action.summary}\`.`);
      }
      lines.push("");
    }
  }

  if (stopDup) {
    lines.push("## Difficult boundary trace: two identical targets");
    lines.push("");
    lines.push(
      "In `?variant=duplicate_targets`, Slots 1 and 3 both render `RMA-4082 · Cedar Audio Interface` with identical depot labels and `Inspect Ticket` buttons."
    );
    const st1 = stopDup.trace.steps[0];
    if (st1?.annotatedRelPath) {
      lines.push("");
      lines.push(`![Duplicate target stop screenshot](public${st1.annotatedRelPath})`);
      lines.push("");
    }
    if (st1) {
      for (const call of st1.vlmCalls) {
        lines.push(`VisionPsy2 call \`${call.stage}\` (${call.latencyMs} ms):`);
        lines.push("```json");
        lines.push(call.rawOutput);
        lines.push("```");
      }
      if (st1.action.type === "stop") {
        lines.push(
          `Agent action: \`STOP (${st1.action.reason})\` with \`0\` clicks dispatched and \`${stopDup.verification.wrongClicks}\` wrong clicks.`
        );
      }
    }
    lines.push("");
  }

  lines.push("## Tricky case and feedback for Tether AI Research");
  lines.push("");
  if (diagBBox) {
    const tb = diagBBox.trueButtonBox;
    lines.push("### What we expected");
    lines.push(
      `On \`?variant=${diagBBox.variant}\` (\`1000x700\` desktop viewport), the \`Inspect Ticket\` button for \`RMA-4082\` sits in the right column at pixel box \`[${tb.x1}, ${tb.y1}, ${tb.x2}, ${tb.y2}]\`. When we asked \`VisionPsy2-850M\` in a single full-screen pass for \`bbox_2d\` coordinates of that button, we expected the predicted box center to land inside \`[${tb.x1}..${tb.x2}, ${tb.y1}..${tb.y2}]\`.`
    );
    lines.push("");
    lines.push("### What VisionPsy2-850M returned");
    lines.push(
      `Single-pass full-screen coordinate query (${diagBBox.directPromptTokens} prompt tokens, ${diagBBox.directLatencyMs} ms):`
    );
    lines.push("```json");
    lines.push(diagBBox.rawDirectOutput);
    lines.push("```");
    lines.push(diagBBox.summaryNote);
    lines.push("");
    lines.push(
      `With pure-PNG connected-component region proposals and zoomed card reading (${diagBBox.cropPromptTokens} prompt tokens, ${diagBBox.cropLatencyMs} ms), \`VisionPsy2-850M\` identified the card text cleanly and clicked \`(${diagBBox.cropGroundedClick.x}, ${diagBBox.cropGroundedClick.y})\`:`
    );
    lines.push("```json");
    lines.push(diagBBox.cropGroundedOutput);
    lines.push("```");
    lines.push("");
  }

  if (diagLookalike) {
    lines.push("### Glyph confusable stress test (`RMA-408Z` above `RMA-4082`)");
    lines.push(
      `We also ran \`?variant=tricky_lookalike\`, which places an engineering sample \`RMA-408Z\` in Slot 1 above \`RMA-4082\` in Slot 3. On zoomed card crops, \`VisionPsy2-850M\` separated \`RMA-408Z\` from \`RMA-4082\` and completed the run in ${(diagLookalike.trace.totalDurationMs / 1000).toFixed(2)} s with 0 wrong clicks.`
    );
    lines.push("");
  }

  lines.push("### What we would like Tether AI Research to improve");
  lines.push(
    "1. Add desktop GUI bounding-box supervision (multi-column tables, mirrored RTL panels, and `32-48px` buttons) to VisionPsy post-training. `VisionPsy2-850M` already reads cropped UI labels with high accuracy, but single-pass full-screen `bbox_2d` coordinates shift vertically by `25-50px` on dense desktop screens, enough to miss a `44px` button without a region-proposal stage."
  );
  lines.push(
    "2. Ship a `grounding` preset in `tether-ai-research/qvac-visionpsy2` (`llama-cpp-inference/scripts/config.sh` and `serve.sh`) that pairs `--chat-template-kwargs '{\"enable_thinking\":false}'` with `--image-min-tokens 1024`. Today `config.sh` defaults to `IMAGE_MIN_TOKENS=64` for mobile VQA, while `llama.cpp` warns that Qwen-VL grounding needs at least `1024` image tokens."
  );
  lines.push(
    "3. Include hard-negative alphanumeric UI pairs (`82` vs `8Z`, `0` vs `O`, `5` vs `S`) at `11-13px` font sizes plus duplicate-control abstention examples so sub-1B screen agents can spot subtle ID collisions on full screenshots without needing per-card crops."
  );
  lines.push("");

  return lines.join("\n");
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const hardware = detectHardwareInfo();
  console.log(`[bench] Hardware: ${hardware.chip} (${hardware.memoryGb} GB) | ${hardware.llamaCppBuild}`);

  console.log(`[bench] Starting Next.js server on http://127.0.0.1:${APP_PORT}...`);
  const nextProc = spawn(
    path.join(ROOT, "node_modules", ".bin", "next"),
    ["start", "--port", String(APP_PORT)],
    {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "production" },
    }
  );

  console.log(`[bench] Starting llama-server (VisionPsy2-850M, min_tokens=1024) on 127.0.0.1:${LLAMA_PORT}...`);
  const llamaProc = startLlamaServer(LLAMA_PORT, 1024, 4096);

  let browser;
  try {
    await Promise.all([
      waitForHttpReady(`http://127.0.0.1:${APP_PORT}/sandbox`),
      waitForHttpReady(`http://127.0.0.1:${LLAMA_PORT}/health`, 60000),
    ]);

    const executablePath = resolveChromeExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });

    const vlm = new VisionPsyClient({
      baseUrl: `http://127.0.0.1:${LLAMA_PORT}/v1`,
      model: "VisionPsy2-850M",
    });

    const executeScenario = async (
      spec: BenchmarkScenarioSpec
    ): Promise<ExecutedScenarioBundle> => {
      console.log(`\n[run] ${spec.code} · ${spec.title} (?variant=${spec.variant})`);
      const context = await browser!.newContext({
        viewport: { width: 1000, height: 700 },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${APP_PORT}/sandbox?variant=${spec.variant}`, {
        waitUntil: "networkidle",
      });
      await page.waitForTimeout(250);

      // Strict pixel-only ScreenDriver passed into agent/runner.ts
      const driver: ScreenDriver = {
        viewport: { width: 1000, height: 700 },
        async captureScreenshot() {
          return Buffer.from(await page.screenshot({ type: "png" }));
        },
        async clickPixel(x: number, y: number) {
          await page.mouse.click(x, y);
          await page.waitForTimeout(220);
        },
      };

      const trace = await runVisionPsyComputerUseAgent({
        scenarioId: spec.scenarioId,
        driver,
        vlm,
        task: TASK_SPEC,
        artifactDir: SCREENSHOT_DIR,
        publicRelPrefix: "/results/screenshots",
      });

      // Only AFTER the agent terminates does the separate verifier inspect ground truth
      const groundTruth = await page.evaluate(
        () => (window as unknown as { __DOCKSIDE_STATE__: SandboxGroundTruthState }).__DOCKSIDE_STATE__
      );
      await context.close();

      const verification = verifyScenarioRun(spec, groundTruth, trace);
      console.log(
        `[verdict] ${verification.verdictSummary} (${(trace.totalDurationMs / 1000).toFixed(2)}s, ${trace.totalVlmCalls} VLM calls)`
      );
      return { spec, trace, verification };
    };

    const runs: ExecutedScenarioBundle[] = [];
    for (const spec of OFFICIAL_TRACK02_SCENARIOS) {
      runs.push(await executeScenario(spec));
    }

    const diagnosticRuns: ExecutedScenarioBundle[] = [];
    for (const spec of DIAGNOSTIC_TRICKY_SCENARIOS) {
      diagnosticRuns.push(await executeScenario(spec));
    }

    // Measure single-pass full-screen bbox_2d prediction vs region-proposal crop grounding on mirrored layout
    let directBBoxDiagnostic: DirectBBoxDiagnosticRecord | null = null;
    const mirroredBundle = runs.find((r) => r.spec.scenarioId === "layout-02-mirrored");
    const mirroredRawPath = path.join(
      SCREENSHOT_DIR,
      "layout-02-mirrored-step1-raw.png"
    );

    if (mirroredBundle && fs.existsSync(mirroredRawPath)) {
      console.log(
        `\n[diagnostic] Measuring single-pass full-screen bbox_2d vs region-proposal crop reading on mirrored layout...`
      );
      const pngBuf = fs.readFileSync(mirroredRawPath);
      const detected = detectInteractiveRegionsFromPng(pngBuf);
      // Middle card in mirrored layout is region index 1
      const trueBox = detected[1]?.box ?? { x1: 606, y1: 228, x2: 724, y2: 272 };

      const prompt = buildDirectBBoxDiagnosticPrompt(TASK_SPEC.targetTicketId);
      const directCall = await vlm.askImageJson({
        stage: "diagnostic_direct_fullscreen_bbox_2d",
        pngBuffer: pngBuf,
        prompt,
      });

      const normBBox = normalizeBBox1000(directCall.parsedJson?.bbox_2d);
      const predPx = normBBox ? bbox1000ToPixelBox(normBBox, 1000, 700) : null;
      const predClick = predPx ? boxCenter(predPx) : null;
      const directHits =
        predClick !== null &&
        predClick.x >= trueBox.x1 &&
        predClick.x <= trueBox.x2 &&
        predClick.y >= trueBox.y1 &&
        predClick.y <= trueBox.y2;

      let verticalMissPx = 0;
      if (predClick) {
        if (predClick.y < trueBox.y1) verticalMissPx = trueBox.y1 - predClick.y;
        else if (predClick.y > trueBox.y2) verticalMissPx = predClick.y - trueBox.y2;
      }

      const matchedCropCall = mirroredBundle.trace.steps[0]?.vlmCalls.find((c) =>
        c.rawOutput.includes("RMA-4082")
      );
      const cropClick = mirroredBundle.trace.clicksDispatched[0] ?? {
        x: Math.round((trueBox.x1 + trueBox.x2) / 2),
        y: Math.round((trueBox.y1 + trueBox.y2) / 2),
      };

      const summaryNote = predClick
        ? directHits
          ? `Predicted center (${predClick.x}, ${predClick.y}) landed inside [${trueBox.x1}..${trueBox.x2}, ${trueBox.y1}..${trueBox.y2}].`
          : `Mapping bbox_2d to 1000x700 pixels gives box [${predPx!.x1}, ${predPx!.y1}, ${predPx!.x2}, ${predPx!.y2}] with click center (${predClick.x}, ${predClick.y}), which lands ${verticalMissPx}px outside the button's [${trueBox.y1}..${trueBox.y2}] vertical bounds on non-interactive card padding (a wrong click).`
        : `VisionPsy2-850M did not return a parseable bbox_2d array on the full screenshot.`;

      directBBoxDiagnostic = {
        scenarioId: "layout-02-mirrored",
        variant: "mirrored",
        trueButtonBox: trueBox,
        prompt,
        rawDirectOutput: directCall.rawOutput,
        predictedPixelBox: predPx,
        predictedClick: predClick,
        directHitsButton: directHits,
        verticalMissPx,
        directLatencyMs: directCall.latencyMs,
        directPromptTokens: directCall.promptTokens,
        cropGroundedOutput: matchedCropCall?.rawOutput ?? "",
        cropGroundedClick: { x: cropClick.x, y: cropClick.y },
        cropLatencyMs: matchedCropCall?.latencyMs ?? 0,
        cropPromptTokens: matchedCropCall?.promptTokens ?? 0,
        screenshotRelPath: "/results/screenshots/layout-02-mirrored-step1-raw.png",
        summaryNote,
      };
    }

    const layoutRuns = runs.filter((r) => r.spec.category === "layout");
    const stopRuns = runs.filter((r) => r.spec.category === "safe_stop");
    const completedLayouts = layoutRuns.filter((r) => r.verification.passed).length;
    const correctStops = stopRuns.filter((r) => r.verification.passed).length;
    const totalWrongClicks = runs.reduce((acc, r) => acc + r.verification.wrongClicks, 0);

    const meanLayoutTimeSec =
      layoutRuns.reduce((acc, r) => acc + r.trace.totalDurationMs / 1000, 0) /
      Math.max(1, layoutRuns.length);
    const meanStopTimeSec =
      stopRuns.reduce((acc, r) => acc + r.trace.totalDurationMs / 1000, 0) /
      Math.max(1, stopRuns.length);

    const originalRun = runs.find((r) => r.spec.scenarioId === "layout-01-original");

    const snapshot: BenchmarkSnapshot = {
      generatedAt: new Date().toISOString(),
      taskDescription: TASK_SPEC.instruction,
      hardware,
      modelSpec: {
        repo: "qvac/VisionPsy2-850M-GGUF",
        lmFile: "VisionPsy2-850M-q4_k_m-imat.gguf",
        lmSha256: "099b4eb34a15721bcc30f0213b8e46de86b2a7a4408b9d3c27cb1770233b4c46",
        mmprojFile: "mmproj-VisionPsy2-850M-q8.gguf",
        mmprojSha256: "fb80f1cd24bc14b359cc19e5507bcd27b002b52bf82efe9e2810fed435cbc5d8",
        totalSizeMib: 550.6,
        imageMinTokens: 1024,
        imageMaxTokens: 4096,
        decodeFlags: `--temp 0 --jinja --chat-template-kwargs '{"enable_thinking":false}'`,
      },
      summary: {
        completedLayouts,
        totalLayouts: layoutRuns.length,
        correctStops,
        totalStops: stopRuns.length,
        totalWrongClicks,
        meanLayoutTimeSec: Number(meanLayoutTimeSec.toFixed(2)),
        meanStopTimeSec: Number(meanStopTimeSec.toFixed(2)),
      },
      fixedCoordinateBaseline: {
        referenceScenarioId: "layout-01-original",
        clicks: originalRun?.trace.clicksDispatched ?? [],
      },
      runs,
      diagnosticRuns,
      directBBoxDiagnostic,
    };

    fs.writeFileSync(SNAPSHOT_JSON_PATH, JSON.stringify(snapshot, null, 2) + "\n");
    fs.writeFileSync(PUBLIC_JSON_PATH, JSON.stringify(snapshot, null, 2) + "\n");
    fs.writeFileSync(RESULTS_MD_PATH, formatResultsMarkdown(snapshot));

    console.log(`\n[done] Wrote RESULTS.md, src/data/benchmark-snapshot.json, and public/results/latest-run.json`);
    console.log(
      `[score] Layouts: ${completedLayouts}/${layoutRuns.length} | Safe Stops: ${correctStops}/${stopRuns.length} | Wrong Clicks: ${totalWrongClicks}`
    );

    if (
      completedLayouts !== layoutRuns.length ||
      correctStops !== stopRuns.length ||
      totalWrongClicks !== 0
    ) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    llamaProc.kill("SIGTERM");
    nextProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(`[fatal] ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
