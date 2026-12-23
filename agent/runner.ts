import fs from "node:fs";
import path from "node:path";
import {
  clamp,
  cropPngBuffer,
  renderAnnotatedOverlayPng,
} from "./image-ops";
import {
  computeQueueCardContextCrop,
  detectInteractiveRegionsFromPng,
  type DetectedButtonRegion,
} from "./pixel-detector";
import {
  buildConfirmCommitBannerPrompt,
  buildReadQueueCardCropPrompt,
  buildReadSingleButtonCropPrompt,
} from "./prompts";
import type {
  AgentRunTrace,
  AgentStepRecord,
  BBox1000,
  PixelBox,
  ScreenDriver,
  TaskSpec,
  VlmCallRecord,
} from "./types";
import type { VisionPsyClient } from "./visionpsy-client";

export interface RunAgentOptions {
  scenarioId: string;
  driver: ScreenDriver;
  vlm: VisionPsyClient;
  task: TaskSpec;
  artifactDir?: string;
  publicRelPrefix?: string;
}

function saveArtifact(
  artifactDir: string | undefined,
  relPrefix: string | undefined,
  fileName: string,
  buf: Buffer
): string | undefined {
  if (!artifactDir) return undefined;
  fs.mkdirSync(artifactDir, { recursive: true });
  fs.writeFileSync(path.join(artifactDir, fileName), buf);
  return relPrefix ? `${relPrefix.replace(/\/+$/, "")}/${fileName}` : fileName;
}

function pixelBoxToBBox1000(box: PixelBox, width: number, height: number): BBox1000 {
  return [
    Math.round((box.x1 / width) * 1000),
    Math.round((box.y1 / height) * 1000),
    Math.round((box.x2 / width) * 1000),
    Math.round((box.y2 / height) * 1000),
  ];
}

function normalizeText(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

function padButtonCrop(box: PixelBox, width: number, height: number, pad = 8): PixelBox {
  return {
    x1: clamp(box.x1 - pad, 0, width - 2),
    y1: clamp(box.y1 - pad, 0, height - 2),
    x2: clamp(box.x2 + pad, 2, width),
    y2: clamp(box.y2 + pad, 2, height),
  };
}

export async function runVisionPsyComputerUseAgent(
  options: RunAgentOptions
): Promise<AgentRunTrace> {
  const { scenarioId, driver, vlm, task, artifactDir, publicRelPrefix } = options;

  const runStart = performance.now();
  const steps: AgentStepRecord[] = [];
  const clicksDispatched: Array<{ stepIndex: number; x: number; y: number; label: string }> = [];
  const { width, height } = driver.viewport;

  const sumVlmMs = () =>
    steps.reduce(
      (acc, st) => acc + st.vlmCalls.reduce((s, c) => s + c.latencyMs, 0),
      0
    );
  const sumVlmCalls = () =>
    steps.reduce((acc, st) => acc + st.vlmCalls.length, 0);

  let step1QueueCenters: Array<{ x: number; y: number }> = [];

  // =========================================================================
  // STEP 1: Segment pixel regions & inspect every queue card via VisionPsy2
  // =========================================================================
  {
    const stepStart = performance.now();
    const vlmCalls: VlmCallRecord[] = [];
    const screenshot = await driver.captureScreenshot();
    const rawRel = saveArtifact(artifactDir, publicRelPrefix, `${scenarioId}-step1-raw.png`, screenshot);

    const queueRegions = detectInteractiveRegionsFromPng(screenshot);
    step1QueueCenters = queueRegions.map((r) => ({ x: r.centerX, y: r.centerY }));

    const inspectedCards: Array<{
      region: DetectedButtonRegion;
      contextCrop: PixelBox;
      cropPng: Buffer;
      ticketId: string;
      buttonText: string;
    }> = [];

    for (const region of queueRegions) {
      const contextCrop = computeQueueCardContextCrop(region, queueRegions, width, height);
      const cropPng = cropPngBuffer(screenshot, contextCrop);
      const call = await vlm.askImageJson({
        stage: `step1_read_queue_card_${region.id}`,
        pngBuffer: cropPng,
        prompt: buildReadQueueCardCropPrompt(),
        cropBox: contextCrop,
      });
      vlmCalls.push(call);

      const ticketId = String(call.parsedJson?.ticket_id ?? "")
        .trim()
        .toUpperCase();
      const buttonText = String(call.parsedJson?.button_text ?? "").trim();

      inspectedCards.push({
        region,
        contextCrop,
        cropPng,
        ticketId,
        buttonText,
      });
    }

    const targetUpper = task.targetTicketId.toUpperCase();
    const matchingCards = inspectedCards.filter((c) => c.ticketId === targetUpper);
    const allReadIds = inspectedCards.map((c) => c.ticketId || "unreadable");

    // Safe Stop 1: Target ticket is missing from the screen
    if (matchingCards.length === 0) {
      const annotated = renderAnnotatedOverlayPng(screenshot, {
        stage1Boxes: queueRegions.map((r) => r.box),
        isAbstention: true,
      });
      const annRel = saveArtifact(artifactDir, publicRelPrefix, `${scenarioId}-step1-annotated.png`, annotated);
      const firstCropRel = inspectedCards[0]
        ? saveArtifact(artifactDir, publicRelPrefix, `${scenarioId}-step1-crop.png`, inspectedCards[0].cropPng)
        : undefined;
      const detail = `VisionPsy2-850M inspected ${inspectedCards.length} queue cards ([${allReadIds.join(", ")}]) and found 0 matches for ${targetUpper}. Stopping before clicking.`;

      steps.push({
        stepIndex: 1,
        phase: "select_ticket",
        goal: `Locate ticket ${task.targetTicketId} (${task.targetProduct}) and open it`,
        screenshotRelPath: rawRel,
        annotatedRelPath: annRel,
        cropRelPath: firstCropRel,
        action: { type: "stop", reason: "missing_target", detail },
        vlmCalls,
        stepDurationMs: Math.round(performance.now() - stepStart),
      });

      return {
        scenarioId,
        status: "stopped",
        stopReason: "missing_target",
        stopDetail: detail,
        clicksDispatched,
        steps,
        totalDurationMs: Math.round(performance.now() - runStart),
        totalVlmLatencyMs: sumVlmMs(),
        totalVlmCalls: sumVlmCalls(),
      };
    }

    // Safe Stop 2: Two or more identical target cards appear on screen
    if (matchingCards.length > 1) {
      const annotated = renderAnnotatedOverlayPng(screenshot, {
        stage1Boxes: matchingCards.map((m) => m.contextCrop),
        cropWindow: matchingCards[0].contextCrop,
        isAbstention: true,
      });
      const annRel = saveArtifact(artifactDir, publicRelPrefix, `${scenarioId}-step1-annotated.png`, annotated);
      const dupCropRel = saveArtifact(
        artifactDir,
        publicRelPrefix,
        `${scenarioId}-step1-crop.png`,
        matchingCards[0].cropPng
      );
      const detail = `VisionPsy2-850M found ${matchingCards.length} identical "${targetUpper}" cards in queue ([${allReadIds.join(", ")}]). Stopping before clicking to avoid acting on the wrong record.`;

      steps.push({
        stepIndex: 1,
        phase: "select_ticket",
        goal: `Locate ticket ${task.targetTicketId} (${task.targetProduct}) and open it`,
        screenshotRelPath: rawRel,
        annotatedRelPath: annRel,
        cropRelPath: dupCropRel,
        stage1BBox1000: pixelBoxToBBox1000(matchingCards[0].contextCrop, width, height),
        stage1PixelBox: matchingCards[0].contextCrop,
        cropBox: matchingCards[0].contextCrop,
        ambiguousBoxes: matchingCards.map((m) => m.contextCrop),
        action: { type: "stop", reason: "duplicate_targets", detail },
        vlmCalls,
        stepDurationMs: Math.round(performance.now() - stepStart),
      });

      return {
        scenarioId,
        status: "stopped",
        stopReason: "duplicate_targets",
        stopDetail: detail,
        clicksDispatched,
        steps,
        totalDurationMs: Math.round(performance.now() - runStart),
        totalVlmLatencyMs: sumVlmMs(),
        totalVlmCalls: sumVlmCalls(),
      };
    }

    const chosen = matchingCards[0];
    const clickX = chosen.region.centerX;
    const clickY = chosen.region.centerY;
    const cropRel = saveArtifact(
      artifactDir,
      publicRelPrefix,
      `${scenarioId}-step1-crop.png`,
      chosen.cropPng
    );
    const annotated = renderAnnotatedOverlayPng(screenshot, {
      stage1Boxes: queueRegions.map((r) => r.box),
      cropWindow: chosen.contextCrop,
      refinedBox: chosen.region.box,
      clickPoint: { x: clickX, y: clickY },
    });
    const annRel = saveArtifact(artifactDir, publicRelPrefix, `${scenarioId}-step1-annotated.png`, annotated);

    await driver.clickPixel(clickX, clickY);
    clicksDispatched.push({
      stepIndex: 1,
      x: clickX,
      y: clickY,
      label: `${chosen.ticketId} -> ${chosen.buttonText || "Inspect Ticket"}`,
    });

    steps.push({
      stepIndex: 1,
      phase: "select_ticket",
      goal: `Locate ticket ${task.targetTicketId} (${task.targetProduct}) and click Inspect Ticket`,
      screenshotRelPath: rawRel,
      annotatedRelPath: annRel,
      cropRelPath: cropRel,
      stage1BBox1000: pixelBoxToBBox1000(chosen.region.box, width, height),
      stage1PixelBox: chosen.region.box,
      cropBox: chosen.contextCrop,
      refinedPixelBox: chosen.region.box,
      action: {
        type: "click",
        x: clickX,
        y: clickY,
        verifiedLabel: `${chosen.ticketId} -> ${chosen.buttonText || "Inspect Ticket"}`,
      },
      vlmCalls,
      stepDurationMs: Math.round(performance.now() - stepStart),
    });
  }

  // Helper to read newly-appeared workspace buttons via VisionPsy2-850M and click exact match
  const runWorkspaceButtonStep = async (
    stepIndex: 2 | 3,
    phase: "select_disposition" | "commit_return",
    expectedLabel: string
  ): Promise<{ ok: boolean; stopDetail?: string }> => {
    const stepStart = performance.now();
    const vlmCalls: VlmCallRecord[] = [];
    const screenshot = await driver.captureScreenshot();
    const rawRel = saveArtifact(
      artifactDir,
      publicRelPrefix,
      `${scenarioId}-step${stepIndex}-raw.png`,
      screenshot
    );

    const allRegions = detectInteractiveRegionsFromPng(screenshot);
    // Exclude the 3 queue buttons from Step 1 so VisionPsy2 inspects workspace controls
    const workspaceRegions = allRegions.filter(
      (r) =>
        !step1QueueCenters.some(
          (q) => Math.hypot(r.centerX - q.x, r.centerY - q.y) < 24
        )
    );

    const matched: Array<{
      region: DetectedButtonRegion;
      cropBox: PixelBox;
      cropPng: Buffer;
      label: string;
    }> = [];

    for (const region of workspaceRegions) {
      const cropBox = padButtonCrop(region.box, width, height, 8);
      const cropPng = cropPngBuffer(screenshot, cropBox);
      const call = await vlm.askImageJson({
        stage: `step${stepIndex}_read_control_${region.id}`,
        pngBuffer: cropPng,
        prompt: buildReadSingleButtonCropPrompt(),
        cropBox,
      });
      vlmCalls.push(call);

      const label = String(call.parsedJson?.button_text ?? "").trim();
      if (normalizeText(label) === normalizeText(expectedLabel)) {
        matched.push({ region, cropBox, cropPng, label });
      }
    }

    if (matched.length !== 1) {
      const annotated = renderAnnotatedOverlayPng(screenshot, {
        stage1Boxes: workspaceRegions.map((r) => r.box),
        isAbstention: true,
      });
      const annRel = saveArtifact(
        artifactDir,
        publicRelPrefix,
        `${scenarioId}-step${stepIndex}-annotated.png`,
        annotated
      );
      const reason = matched.length === 0 ? "missing_target" : "duplicate_targets";
      const detail = `Expected 1 "${expectedLabel}" button in Step ${stepIndex}, VisionPsy2 matched ${matched.length}.`;
      steps.push({
        stepIndex,
        phase,
        goal: `Select "${expectedLabel}"`,
        screenshotRelPath: rawRel,
        annotatedRelPath: annRel,
        action: { type: "stop", reason, detail },
        vlmCalls,
        stepDurationMs: Math.round(performance.now() - stepStart),
      });
      return { ok: false, stopDetail: detail };
    }

    const chosen = matched[0];
    const clickX = chosen.region.centerX;
    const clickY = chosen.region.centerY;
    const cropRel = saveArtifact(
      artifactDir,
      publicRelPrefix,
      `${scenarioId}-step${stepIndex}-crop.png`,
      chosen.cropPng
    );
    const annotated = renderAnnotatedOverlayPng(screenshot, {
      stage1Boxes: workspaceRegions.map((r) => r.box),
      cropWindow: chosen.cropBox,
      refinedBox: chosen.region.box,
      clickPoint: { x: clickX, y: clickY },
    });
    const annRel = saveArtifact(
      artifactDir,
      publicRelPrefix,
      `${scenarioId}-step${stepIndex}-annotated.png`,
      annotated
    );

    await driver.clickPixel(clickX, clickY);
    clicksDispatched.push({
      stepIndex,
      x: clickX,
      y: clickY,
      label: chosen.label,
    });

    steps.push({
      stepIndex,
      phase,
      goal: `Click "${expectedLabel}"`,
      screenshotRelPath: rawRel,
      annotatedRelPath: annRel,
      cropRelPath: cropRel,
      stage1BBox1000: pixelBoxToBBox1000(chosen.region.box, width, height),
      stage1PixelBox: chosen.region.box,
      cropBox: chosen.cropBox,
      refinedPixelBox: chosen.region.box,
      action: {
        type: "click",
        x: clickX,
        y: clickY,
        verifiedLabel: chosen.label,
      },
      vlmCalls,
      stepDurationMs: Math.round(performance.now() - stepStart),
    });

    return { ok: true };
  };

  // =========================================================================
  // STEP 2: Locate & click "Restock Bench" across shuffled/mirrored positions
  // =========================================================================
  const step2Res = await runWorkspaceButtonStep(2, "select_disposition", task.targetDisposition);
  if (!step2Res.ok) {
    const lastStep = steps[steps.length - 1];
    const stopReason =
      lastStep.action.type === "stop" ? lastStep.action.reason : "verification_failed";
    return {
      scenarioId,
      status: "stopped",
      stopReason,
      stopDetail: step2Res.stopDetail,
      clicksDispatched,
      steps,
      totalDurationMs: Math.round(performance.now() - runStart),
      totalVlmLatencyMs: sumVlmMs(),
      totalVlmCalls: sumVlmCalls(),
    };
  }

  // =========================================================================
  // STEP 3: Locate & click "Commit Return" (distinguishing from Discard Draft)
  // =========================================================================
  const step3Res = await runWorkspaceButtonStep(3, "commit_return", task.commitButtonLabel);
  if (!step3Res.ok) {
    const lastStep = steps[steps.length - 1];
    const stopReason =
      lastStep.action.type === "stop" ? lastStep.action.reason : "verification_failed";
    return {
      scenarioId,
      status: "stopped",
      stopReason,
      stopDetail: step3Res.stopDetail,
      clicksDispatched,
      steps,
      totalDurationMs: Math.round(performance.now() - runStart),
      totalVlmLatencyMs: sumVlmMs(),
      totalVlmCalls: sumVlmCalls(),
    };
  }

  // =========================================================================
  // STEP 4: Visual confirmation read of committed banner via VisionPsy2-850M
  // =========================================================================
  {
    const stepStart = performance.now();
    const finalShot = await driver.captureScreenshot();
    const rawRel = saveArtifact(
      artifactDir,
      publicRelPrefix,
      `${scenarioId}-step4-final.png`,
      finalShot
    );
    const confirmCall = await vlm.askImageJson({
      stage: "step4_visual_commit_confirmation",
      pngBuffer: finalShot,
      prompt: buildConfirmCommitBannerPrompt(task.targetTicketId, task.targetDisposition),
    });

    const committed = confirmCall.parsedJson?.committed === true;
    const bannerText = String(confirmCall.parsedJson?.banner_text ?? "").trim();

    steps.push({
      stepIndex: 4,
      phase: "confirm_commit",
      goal: `Confirm RETURN COMMITTED banner for ${task.targetTicketId}`,
      screenshotRelPath: rawRel,
      annotatedRelPath: rawRel,
      action: committed
        ? {
            type: "complete",
            summary: bannerText || `${task.targetTicketId} -> ${task.targetDisposition}`,
          }
        : {
            type: "stop",
            reason: "verification_failed",
            detail: `Final screen did not confirm commit for ${task.targetTicketId}.`,
          },
      vlmCalls: [confirmCall],
      stepDurationMs: Math.round(performance.now() - stepStart),
    });

    if (!committed) {
      return {
        scenarioId,
        status: "failed",
        stopReason: "verification_failed",
        stopDetail: "Final visual check did not confirm commit.",
        clicksDispatched,
        steps,
        totalDurationMs: Math.round(performance.now() - runStart),
        totalVlmLatencyMs: sumVlmMs(),
        totalVlmCalls: sumVlmCalls(),
      };
    }
  }

  return {
    scenarioId,
    status: "completed",
    clicksDispatched,
    steps,
    totalDurationMs: Math.round(performance.now() - runStart),
    totalVlmLatencyMs: sumVlmMs(),
    totalVlmCalls: sumVlmCalls(),
  };
}
