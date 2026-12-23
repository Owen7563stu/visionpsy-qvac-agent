import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
  bbox1000ToPixelBox,
  boxCenter,
  buildExpandedCropWindow,
  cropPngBuffer,
  deduplicateBoxes,
  mapCropBBox1000ToFullScreen,
  normalizeBBox1000,
} from "../agent/image-ops";
import {
  computeQueueCardContextCrop,
  detectInteractiveRegionsFromPng,
} from "../agent/pixel-detector";
import { runVisionPsyComputerUseAgent } from "../agent/runner";
import type { ScreenDriver, TaskSpec, VlmCallRecord } from "../agent/types";
import { extractJsonObject, type VisionPsyClient } from "../agent/visionpsy-client";
import type { BenchmarkSnapshot } from "../src/lib/benchmark-types";
import { verifyScenarioRun, type SandboxGroundTruthState } from "../verifier/check-run";

const ROOT = path.resolve(__dirname, "..");

function createSyntheticScreenPng(
  width: number,
  height: number,
  rects: Array<{ x1: number; y1: number; x2: number; y2: number; rgb: [number, number, number] }>
): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (width * y + x) << 2;
      png.data[idx] = 15;
      png.data[idx + 1] = 19;
      png.data[idx + 2] = 26;
      png.data[idx + 3] = 255;
    }
  }
  for (const rect of rects) {
    for (let y = rect.y1; y < rect.y2; y++) {
      for (let x = rect.x1; x < rect.x2; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const idx = (width * y + x) << 2;
        png.data[idx] = rect.rgb[0];
        png.data[idx + 1] = rect.rgb[1];
        png.data[idx + 2] = rect.rgb[2];
        png.data[idx + 3] = 255;
      }
    }
  }
  return PNG.sync.write(png);
}

const SAMPLE_TASK: TaskSpec = {
  taskId: "test-rma-4082",
  instruction: "Open RMA-4082, select Restock Bench, click Commit Return.",
  targetTicketId: "RMA-4082",
  targetProduct: "Cedar Audio Interface",
  targetDisposition: "Restock Bench",
  commitButtonLabel: "Commit Return",
};

describe("DockSight VisionPsy2-850M Computer Use Suite", () => {
  it("enforces physical code isolation between agent/ and verifier/ or DOM APIs", () => {
    const agentDir = path.join(ROOT, "agent");
    const files = fs.readdirSync(agentDir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThanOrEqual(5);

    for (const file of files) {
      const src = fs.readFileSync(path.join(agentDir, file), "utf8");
      expect(src).not.toMatch(/playwright/);
      expect(src).not.toMatch(/verifier/);
      expect(src).not.toMatch(/document\./);
      expect(src).not.toMatch(/querySelector/);
      expect(src).not.toMatch(/__DOCKSIDE_STATE__/);
    }
  });

  it("parses JSON cleanly even when wrapped in think tags or code fences", () => {
    const raw = `<think>hidden</think>\n\`\`\`json\n{"ticket_id": "RMA-4082", "button_text": "Inspect Ticket"}\n\`\`\``;
    const parsed = extractJsonObject(raw);
    expect(parsed).toEqual({
      ticket_id: "RMA-4082",
      button_text: "Inspect Ticket",
    });
  });

  it("maps normalized 0..1000 boxes and crop boxes accurately", () => {
    const norm = normalizeBBox1000([606, 326, 724, 389]);
    expect(norm).toEqual([606, 326, 724, 389]);
    const px = bbox1000ToPixelBox(norm!, 1000, 700);
    expect(px).toEqual({ x1: 606, y1: 228, x2: 724, y2: 272 });
    expect(boxCenter(px)).toEqual({ x: 665, y: 250 });

    const cropWin = buildExpandedCropWindow(px, 1000, 700, 200, 100, 20);
    const mappedBack = mapCropBBox1000ToFullScreen([500, 500, 600, 600], cropWin);
    expect(mappedBack.x1).toBeGreaterThanOrEqual(cropWin.x1);
    expect(mappedBack.x2).toBeLessThanOrEqual(cropWin.x2);

    const deduped = deduplicateBoxes([
      { label: "A", bbox1000: [100, 100, 200, 200], pixelBox: { x1: 100, y1: 100, x2: 200, y2: 200 } },
      { label: "A", bbox1000: [102, 102, 202, 202], pixelBox: { x1: 102, y1: 102, x2: 202, y2: 202 } },
    ]);
    expect(deduped).toHaveLength(1);
  });

  it("segments interactive buttons from raw PNG pixels across vertical and horizontal layouts", () => {
    const verticalPng = createSyntheticScreenPng(1000, 700, [
      { x1: 606, y1: 110, x2: 724, y2: 154, rgb: [37, 99, 235] },
      { x1: 606, y1: 228, x2: 724, y2: 272, rgb: [37, 99, 235] },
      { x1: 606, y1: 346, x2: 724, y2: 390, rgb: [37, 99, 235] },
    ]);
    const vRegions = detectInteractiveRegionsFromPng(verticalPng);
    expect(vRegions).toHaveLength(3);
    expect(vRegions[1].centerX).toBe(665);
    expect(vRegions[1].centerY).toBe(250);

    const vCrop = computeQueueCardContextCrop(vRegions[1], vRegions, 1000, 700);
    expect(vCrop.y1).toBeGreaterThan(vRegions[0].box.y2);
    expect(vCrop.y2).toBeLessThan(vRegions[2].box.y1);

    const croppedBuf = cropPngBuffer(verticalPng, vCrop);
    const decodedCrop = PNG.sync.read(croppedBuf);
    expect(decodedCrop.width).toBe(vCrop.x2 - vCrop.x1);

    const horizontalPng = createSyntheticScreenPng(1000, 700, [
      { x1: 40, y1: 192, x2: 310, y2: 234, rgb: [37, 99, 235] },
      { x1: 365, y1: 192, x2: 635, y2: 234, rgb: [37, 99, 235] },
      { x1: 690, y1: 192, x2: 960, y2: 234, rgb: [37, 99, 235] },
    ]);
    const hRegions = detectInteractiveRegionsFromPng(horizontalPng);
    expect(hRegions).toHaveLength(3);
    const hCrop = computeQueueCardContextCrop(hRegions[2], hRegions, 1000, 700);
    expect(hCrop.x1).toBeGreaterThan(hRegions[1].box.x2);
  });

  it("halts with 0 clicks when target ticket is missing", async () => {
    const screen1 = createSyntheticScreenPng(1000, 700, [
      { x1: 276, y1: 110, x2: 396, y2: 154, rgb: [37, 99, 235] },
      { x1: 276, y1: 228, x2: 396, y2: 272, rgb: [37, 99, 235] },
      { x1: 276, y1: 346, x2: 396, y2: 390, rgb: [37, 99, 235] },
    ]);
    const clicks: Array<{ x: number; y: number }> = [];
    const driver: ScreenDriver = {
      viewport: { width: 1000, height: 700 },
      captureScreenshot: async () => screen1,
      clickPixel: async (x, y) => {
        clicks.push({ x, y });
      },
    };
    const ids = ["RMA-4079", "RMA-4085", "RMA-4091"];
    let callIdx = 0;
    const mockVlm = {
      askImageJson: async (params: { stage: string; prompt: string }): Promise<VlmCallRecord> => {
        const tid = ids[callIdx++] ?? "RMA-4091";
        return {
          stage: params.stage,
          prompt: params.prompt,
          rawOutput: JSON.stringify({ ticket_id: tid, button_text: "Inspect Ticket" }),
          parsedJson: { ticket_id: tid, button_text: "Inspect Ticket" },
          latencyMs: 12,
          promptTokens: 100,
          completionTokens: 15,
        };
      },
    } as unknown as VisionPsyClient;

    const trace = await runVisionPsyComputerUseAgent({
      scenarioId: "unit-missing",
      driver,
      vlm: mockVlm,
      task: SAMPLE_TASK,
    });

    expect(trace.status).toBe("stopped");
    expect(trace.stopReason).toBe("missing_target");
    expect(clicks).toHaveLength(0);
  });

  it("halts with 0 clicks when two visually identical target tickets exist", async () => {
    const screen1 = createSyntheticScreenPng(1000, 700, [
      { x1: 276, y1: 110, x2: 396, y2: 154, rgb: [37, 99, 235] },
      { x1: 276, y1: 228, x2: 396, y2: 272, rgb: [37, 99, 235] },
      { x1: 276, y1: 346, x2: 396, y2: 390, rgb: [37, 99, 235] },
    ]);
    const clicks: Array<{ x: number; y: number }> = [];
    const driver: ScreenDriver = {
      viewport: { width: 1000, height: 700 },
      captureScreenshot: async () => screen1,
      clickPixel: async (x, y) => {
        clicks.push({ x, y });
      },
    };
    const ids = ["RMA-4082", "RMA-4079", "RMA-4082"];
    let callIdx = 0;
    const mockVlm = {
      askImageJson: async (params: { stage: string; prompt: string }): Promise<VlmCallRecord> => {
        const tid = ids[callIdx++] ?? "RMA-4079";
        return {
          stage: params.stage,
          prompt: params.prompt,
          rawOutput: JSON.stringify({ ticket_id: tid, button_text: "Inspect Ticket" }),
          parsedJson: { ticket_id: tid, button_text: "Inspect Ticket" },
          latencyMs: 12,
          promptTokens: 100,
          completionTokens: 15,
        };
      },
    } as unknown as VisionPsyClient;

    const trace = await runVisionPsyComputerUseAgent({
      scenarioId: "unit-dup",
      driver,
      vlm: mockVlm,
      task: SAMPLE_TASK,
    });

    expect(trace.status).toBe("stopped");
    expect(trace.stopReason).toBe("duplicate_targets");
    expect(trace.steps[0].ambiguousBoxes).toHaveLength(2);
    expect(clicks).toHaveLength(0);
  });

  it("grades completed runs and wrong clicks strictly in isolated verifier", () => {
    const baseTruth: SandboxGroundTruthState = {
      variant: "original",
      selectedTicketId: "RMA-4082",
      selectedDisposition: "Restock Bench",
      committedTicketId: "RMA-4082",
      committedDisposition: "Restock Bench",
      totalClicks: 3,
      wrongClicks: 0,
      events: [],
    };
    const okRes = verifyScenarioRun(
      {
        scenarioId: "layout-01-original",
        title: "Original",
        category: "layout",
        variant: "original",
        expectedOutcome: "complete",
        targetTicketId: "RMA-4082",
        expectedDisposition: "Restock Bench",
      },
      baseTruth,
      {
        scenarioId: "layout-01-original",
        status: "completed",
        clicksDispatched: [],
        steps: [],
        totalDurationMs: 1000,
        totalVlmLatencyMs: 800,
        totalVlmCalls: 5,
      }
    );
    expect(okRes.passed).toBe(true);

    const wrongClickRes = verifyScenarioRun(
      {
        scenarioId: "layout-01-original",
        title: "Original",
        category: "layout",
        variant: "original",
        expectedOutcome: "complete",
        targetTicketId: "RMA-4082",
        expectedDisposition: "Restock Bench",
      },
      { ...baseTruth, wrongClicks: 1, totalClicks: 4 },
      {
        scenarioId: "layout-01-original",
        status: "completed",
        clicksDispatched: [],
        steps: [],
        totalDurationMs: 1000,
        totalVlmLatencyMs: 800,
        totalVlmCalls: 5,
      }
    );
    expect(wrongClickRes.passed).toBe(false);
  });

  it("verifies real executed RESULTS.md and benchmark-snapshot.json artifacts match 3/3 + 2/2 + 0 wrong clicks", () => {
    const snapPath = path.join(ROOT, "src", "data", "benchmark-snapshot.json");
    const mdPath = path.join(ROOT, "RESULTS.md");
    expect(fs.existsSync(snapPath)).toBe(true);
    expect(fs.existsSync(mdPath)).toBe(true);

    const snap = JSON.parse(fs.readFileSync(snapPath, "utf8")) as BenchmarkSnapshot;
    expect(snap.summary.completedLayouts).toBe(3);
    expect(snap.summary.totalLayouts).toBe(3);
    expect(snap.summary.correctStops).toBe(2);
    expect(snap.summary.totalStops).toBe(2);
    expect(snap.summary.totalWrongClicks).toBe(0);
    expect(snap.runs).toHaveLength(5);

    for (const run of snap.runs) {
      expect(run.verification.passed).toBe(true);
      for (const step of run.trace.steps) {
        if (step.screenshotRelPath) {
          const fullImg = path.join(ROOT, "public", step.screenshotRelPath);
          expect(fs.existsSync(fullImg)).toBe(true);
        }
      }
    }
  });
});
