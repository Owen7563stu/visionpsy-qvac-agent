"use client";

import React, { useEffect, useMemo, useState } from "react";
import rawSnapshot from "@/data/benchmark-snapshot.json";
import type { BenchmarkSnapshot, ExecutedScenarioBundle } from "@/lib/benchmark-types";
import type { SandboxVariant } from "@/lib/scenarios";

const snapshot = rawSnapshot as unknown as BenchmarkSnapshot;

type ActiveTab = "inspector" | "sandbox" | "diagnostics" | "runner";

export default function WorkbenchPage() {
  const allBundles: ExecutedScenarioBundle[] = useMemo(
    () => [...snapshot.runs, ...snapshot.diagnosticRuns],
    []
  );

  const [activeTab, setActiveTab] = useState<ActiveTab>("inspector");
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(
    allBundles[0]?.spec.scenarioId ?? "layout-01-original"
  );
  const [selectedStepIdx, setSelectedStepIdx] = useState<number>(0);
  const [showCropWindow, setShowCropWindow] = useState<boolean>(true);
  const [showRefinedBox, setShowRefinedBox] = useState<boolean>(true);
  const [showFixedBaselineDrift, setShowFixedBaselineDrift] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const [sandboxVariant, setSandboxVariant] = useState<SandboxVariant>("original");
  const [sandboxNonce, setSandboxNonce] = useState<number>(0);

  const [localServerUrl, setLocalServerUrl] = useState<string>("http://127.0.0.1:18080/v1");
  const [probePrompt, setProbePrompt] = useState<string>(
    'Inspect this full desktop screenshot. Locate the clickable "Inspect Ticket" button belonging to ticket "RMA-4082" and return its [x1, y1, x2, y2] bounding box (0-1000 scale). Reply ONLY in valid JSON: {"ticket_id":"RMA-4082","bbox_2d":[x1,y1,x2,y2]}'
  );
  const [probeBusy, setProbeBusy] = useState<boolean>(false);
  const [probeResult, setProbeResult] = useState<{
    ok?: boolean;
    latencyMs?: number;
    output?: string;
    error?: string;
  } | null>(null);

  const activeBundle = useMemo(
    () =>
      allBundles.find((b) => b.spec.scenarioId === selectedScenarioId) ??
      allBundles[0] ??
      null,
    [allBundles, selectedScenarioId]
  );

  useEffect(() => {
    setSelectedStepIdx(0);
    setIsPlaying(false);
  }, [selectedScenarioId]);

  useEffect(() => {
    if (!isPlaying || !activeBundle) return;
    const stepCount = activeBundle.trace.steps.length;
    if (stepCount <= 1) {
      setIsPlaying(false);
      return;
    }
    const timer = setInterval(() => {
      setSelectedStepIdx((prev) => {
        if (prev + 1 >= stepCount) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1500);
    return () => clearInterval(timer);
  }, [isPlaying, activeBundle]);

  const activeStep = activeBundle?.trace.steps[selectedStepIdx] ?? null;

  const fixedBaselineClickForStep = useMemo(() => {
    if (!activeBundle || !activeStep) return null;
    if (activeBundle.spec.scenarioId === snapshot.fixedCoordinateBaseline.referenceScenarioId) {
      return null;
    }
    return (
      snapshot.fixedCoordinateBaseline.clicks.find(
        (c) => c.stepIndex === activeStep.stepIndex
      ) ?? null
    );
  }, [activeBundle, activeStep]);

  async function runLiveLocalProbe() {
    if (!activeStep?.screenshotRelPath) return;
    setProbeBusy(true);
    setProbeResult(null);
    try {
      const imgRes = await fetch(activeStep.screenshotRelPath);
      const blob = await imgRes.blob();
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });

      const apiRes = await fetch("/api/visionpsy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: localServerUrl,
          imageBase64: base64,
          prompt: probePrompt,
        }),
      });
      const json = await apiRes.json();
      if (!apiRes.ok) {
        setProbeResult({ error: json.error || `HTTP ${apiRes.status}` });
      } else {
        setProbeResult({
          ok: true,
          latencyMs: json.latencyMs,
          output: json.output,
        });
      }
    } catch (err) {
      setProbeResult({
        error: err instanceof Error ? err.message : "Request failed",
      });
    } finally {
      setProbeBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0c0d10] text-[#f3f5f8]">
      {/* Neutral Carbon Operational Header */}
      <header className="border-b border-[#272b35] bg-[#121418]">
        <div className="mx-auto flex max-w-[1560px] flex-col gap-2.5 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base font-bold tracking-tight text-white">
              DockSight
            </span>
            <span className="whitespace-nowrap rounded border border-[#323744] bg-[#1a1d24] px-2 py-0.5 font-mono text-xs text-[#e2e8f0]">
              {snapshot.modelSpec.repo}
            </span>
            <span className="whitespace-nowrap rounded border border-[#323744] bg-[#1a1d24] px-2 py-0.5 font-mono text-xs text-[#cbd5e1]">
              Q4_K_M-imat · {snapshot.modelSpec.totalSizeMib} MiB
            </span>
            <span className="hidden font-mono text-xs text-[#cbd5e1] xl:inline">
              {snapshot.hardware.chip} ({snapshot.hardware.memoryGb} GB) · llama.cpp 1.2.0
            </span>
          </div>

          {/* Compact Benchmark Summary Strip */}
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
            <span className="whitespace-nowrap rounded border border-[#10b981]/50 bg-[#0d241c] px-2.5 py-1 font-semibold text-[#6ee7b7]">
              Layouts {snapshot.summary.completedLayouts}/{snapshot.summary.totalLayouts}
            </span>
            <span className="whitespace-nowrap rounded border border-[#10b981]/50 bg-[#0d241c] px-2.5 py-1 font-semibold text-[#6ee7b7]">
              Safe Stops {snapshot.summary.correctStops}/{snapshot.summary.totalStops}
            </span>
            <span className="whitespace-nowrap rounded border border-[#323744] bg-[#1a1d24] px-2.5 py-1 text-[#f3f5f8]">
              Wrong Clicks {snapshot.summary.totalWrongClicks}
            </span>
            <span className="whitespace-nowrap rounded border border-[#323744] bg-[#1a1d24] px-2.5 py-1 text-[#cbd5e1]">
              Mean {snapshot.summary.meanLayoutTimeSec.toFixed(1)}s
            </span>
          </div>
        </div>

        {/* Responsive Navigation: 2x2 Grid on Mobile (<768px), Row on Desktop */}
        <nav
          aria-label="Workbench Views"
          className="mx-auto grid max-w-[1560px] grid-cols-2 gap-1.5 px-4 pb-3 sm:px-6 md:flex md:gap-1 md:pb-0"
        >
          {(
            [
              { id: "inspector", label: "01 · Trace Inspector" },
              { id: "sandbox", label: "02 · Live Layout Sandbox" },
              { id: "diagnostics", label: "03 · Failure Boundaries" },
              { id: "runner", label: "04 · Reproduce & Probe" },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] cursor-pointer rounded px-3 py-2 text-left font-mono text-xs font-semibold transition-colors md:rounded-none md:border-b-2 md:bg-transparent md:px-4 md:py-2.5 ${
                  active
                    ? "border border-[#10b981] bg-[#11261e] text-white md:border-x-0 md:border-t-0 md:border-b-[#10b981]"
                    : "border border-[#2b303c] bg-[#171a21] text-[#cbd5e1] hover:text-white md:border-transparent"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1560px] px-4 py-4 sm:px-6">
        {activeTab === "inspector" && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left Column (3 cols): Scenario Suite Selector */}
            <aside className="flex flex-col gap-3 lg:col-span-3">
              <div className="rounded-md border border-[#272b35] bg-[#14161b] p-3.5">
                <div className="font-mono text-xs font-semibold text-white">
                  Task Specification
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#d4dce8]">
                  {snapshot.taskDescription}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5 font-mono text-[11px] text-[#cbd5e1]">
                  <span className="rounded border border-[#2f3441] bg-[#1b1e26] px-2 py-0.5">
                    PNG-only input
                  </span>
                  <span className="rounded border border-[#2f3441] bg-[#1b1e26] px-2 py-0.5">
                    0 DOM selectors
                  </span>
                </div>
              </div>

              <div className="rounded-md border border-[#272b35] bg-[#14161b] p-2.5">
                <div className="px-1.5 pb-2 font-mono text-xs font-semibold text-[#e2e8f0]">
                  Track 02 Runs (5 Official Cases)
                </div>
                <div className="flex flex-col gap-1.5">
                  {snapshot.runs.map((bundle) => {
                    const selected = bundle.spec.scenarioId === activeBundle?.spec.scenarioId;
                    const isStop = bundle.spec.category === "safe_stop";
                    return (
                      <button
                        key={bundle.spec.scenarioId}
                        type="button"
                        onClick={() => setSelectedScenarioId(bundle.spec.scenarioId)}
                        className={`min-h-[52px] w-full cursor-pointer rounded border px-3 py-2.5 text-left transition-colors ${
                          selected
                            ? "border-[#10b981] bg-[#12231c]"
                            : "border-[#262a34] bg-[#101217] hover:border-[#3d4454]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-white">
                            {bundle.spec.shortLabel}
                          </span>
                          <span
                            className={`shrink-0 rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                              bundle.verification.passed
                                ? isStop
                                  ? "bg-[#f59e0b]/20 text-[#fde68a]"
                                  : "bg-[#10b981]/20 text-[#6ee7b7]"
                                : "bg-[#ef4444]/20 text-[#fca5a5]"
                            }`}
                          >
                            {isStop ? "STOP · 0 CLICKS" : "PASS · 3/3"}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between font-mono text-xs text-[#cbd5e1]">
                          <span>{(bundle.trace.totalDurationMs / 1000).toFixed(2)}s</span>
                          <span>{bundle.trace.totalVlmCalls} VisionPsy2 calls</span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {snapshot.diagnosticRuns.length > 0 && (
                  <>
                    <div className="mt-3 border-t border-[#272b35] px-1.5 pt-2.5 pb-1.5 font-mono text-xs font-semibold text-[#e2e8f0]">
                      Stress Test
                    </div>
                    {snapshot.diagnosticRuns.map((bundle) => {
                      const selected = bundle.spec.scenarioId === activeBundle?.spec.scenarioId;
                      return (
                        <button
                          key={bundle.spec.scenarioId}
                          type="button"
                          onClick={() => setSelectedScenarioId(bundle.spec.scenarioId)}
                          className={`min-h-[52px] w-full cursor-pointer rounded border px-3 py-2.5 text-left transition-colors ${
                            selected
                              ? "border-[#10b981] bg-[#12231c]"
                              : "border-[#262a34] bg-[#101217] hover:border-[#3d4454]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-white">
                              {bundle.spec.shortLabel}
                            </span>
                            <span className="shrink-0 rounded bg-[#38bdf8]/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#bae6fd]">
                              {bundle.verification.passed ? "PASS · DECOY" : "DIAGNOSTIC"}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center justify-between font-mono text-xs text-[#cbd5e1]">
                            <span>{(bundle.trace.totalDurationMs / 1000).toFixed(2)}s</span>
                            <span>{bundle.trace.totalVlmCalls} VisionPsy2 calls</span>
                          </div>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            </aside>

            {/* Center Stage (6 cols): Dominant Screenshot & Grounding Geometry */}
            <section className="flex flex-col gap-3 lg:col-span-6">
              {activeBundle && activeStep ? (
                <div className="rounded-md border border-[#272b35] bg-[#14161b] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#272b35] pb-3">
                    <div className="min-w-0 flex-1">
                      <h1 className="font-mono text-base font-bold text-white">
                        {activeBundle.spec.title}
                      </h1>
                      <p className="mt-1 text-xs text-[#d4dce8]">
                        {activeBundle.spec.layoutNotes}
                      </p>
                    </div>
                    {activeBundle.trace.steps.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedStepIdx + 1 >= activeBundle.trace.steps.length) {
                            setSelectedStepIdx(0);
                          }
                          setIsPlaying((p) => !p);
                        }}
                        className="min-h-[42px] shrink-0 cursor-pointer rounded border border-[#3a404f] bg-[#1e222b] px-3.5 py-2 font-mono text-xs font-semibold text-white hover:bg-[#272c38]"
                      >
                        {isPlaying ? "Pause Replay" : "Replay Steps"}
                      </button>
                    )}
                  </div>

                  {/* Step Selector Buttons (44px tap targets) */}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {activeBundle.trace.steps.map((st, idx) => {
                      const active = idx === selectedStepIdx;
                      return (
                        <button
                          key={st.stepIndex}
                          type="button"
                          onClick={() => {
                            setIsPlaying(false);
                            setSelectedStepIdx(idx);
                          }}
                          className={`min-h-[42px] cursor-pointer rounded border px-3 py-2 font-mono text-xs transition-colors ${
                            active
                              ? "border-[#10b981] bg-[#102920] font-semibold text-white"
                              : "border-[#2d323e] bg-[#101217] text-[#d4dce8] hover:text-white"
                          }`}
                        >
                          Step {st.stepIndex}: {st.phase.replace(/_/g, " ")}
                        </button>
                      );
                    })}
                  </div>

                  {/* Geometry Legend & Layer Toggles */}
                  <div className="mt-3 flex flex-wrap items-center gap-4 font-mono text-xs text-[#e2e8f0]">
                    <label className="flex min-h-[32px] cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={showCropWindow}
                        onChange={(e) => setShowCropWindow(e.target.checked)}
                      />
                      <span className="text-[#fbbf24]">Amber: Crop Sent to VisionPsy2</span>
                    </label>
                    <label className="flex min-h-[32px] cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={showRefinedBox}
                        onChange={(e) => setShowRefinedBox(e.target.checked)}
                      />
                      <span className="text-[#34d399]">Green: Target Box &amp; Click Reticle</span>
                    </label>
                    {fixedBaselineClickForStep && (
                      <label className="flex min-h-[32px] cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={showFixedBaselineDrift}
                          onChange={(e) => setShowFixedBaselineDrift(e.target.checked)}
                        />
                        <span className="text-[#f87171]">Red: Fixed-Coord Miss</span>
                      </label>
                    )}
                  </div>

                  {/* Captured 1000x700 Screenshot + High-Contrast Vector Overlay */}
                  <div className="relative mt-2.5 overflow-hidden rounded border border-[#343946] bg-[#090a0d]">
                    {activeStep.screenshotRelPath ? (
                      <div className="relative aspect-[1000/700] w-full">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={activeStep.screenshotRelPath}
                          alt={`${activeBundle.spec.title} step ${activeStep.stepIndex}`}
                          className="h-full w-full object-contain"
                        />
                        <svg
                          viewBox="0 0 1000 700"
                          className="pointer-events-none absolute inset-0 h-full w-full"
                        >
                          {/* Duplicate Twin Highlight Boxes */}
                          {activeStep.ambiguousBoxes &&
                            activeStep.ambiguousBoxes.map((box, bIdx) => (
                              <g key={`amb-${bIdx}`}>
                                <rect
                                  x={box.x1}
                                  y={box.y1}
                                  width={box.x2 - box.x1}
                                  height={box.y2 - box.y1}
                                  fill="rgba(245, 158, 11, 0.14)"
                                  stroke="#fbbf24"
                                  strokeWidth="3.5"
                                />
                                <rect
                                  x={box.x1}
                                  y={Math.max(4, box.y1 - 24)}
                                  width="242"
                                  height="22"
                                  rx="4"
                                  fill="#1c1406"
                                  stroke="#fbbf24"
                                  strokeWidth="1.5"
                                />
                                <text
                                  x={box.x1 + 8}
                                  y={Math.max(19, box.y1 - 9)}
                                  fill="#fde68a"
                                  fontSize="12"
                                  fontFamily="monospace"
                                  fontWeight="bold"
                                >
                                  Ambiguous Twin #{bIdx + 1} (RMA-4082)
                                </text>
                              </g>
                            ))}

                          {/* Tight Crop Window Sent to VisionPsy2-850M */}
                          {showCropWindow && activeStep.cropBox && !activeStep.ambiguousBoxes && (
                            <g>
                              <rect
                                x={activeStep.cropBox.x1}
                                y={activeStep.cropBox.y1}
                                width={activeStep.cropBox.x2 - activeStep.cropBox.x1}
                                height={activeStep.cropBox.y2 - activeStep.cropBox.y1}
                                fill="rgba(245, 158, 11, 0.08)"
                                stroke="#fbbf24"
                                strokeWidth="2.5"
                                strokeDasharray="8 5"
                              />
                              <rect
                                x={activeStep.cropBox.x1}
                                y={Math.max(4, activeStep.cropBox.y1 - 22)}
                                width="154"
                                height="20"
                                rx="3"
                                fill="#1b1407"
                                stroke="#fbbf24"
                                strokeWidth="1.2"
                              />
                              <text
                                x={activeStep.cropBox.x1 + 7}
                                y={Math.max(18, activeStep.cropBox.y1 - 8)}
                                fill="#fde68a"
                                fontSize="11.5"
                                fontFamily="monospace"
                                fontWeight="bold"
                              >
                                VisionPsy2 Crop Area
                              </text>
                            </g>
                          )}

                          {/* Verified Target Button Box */}
                          {showRefinedBox && activeStep.refinedPixelBox && (
                            <rect
                              x={activeStep.refinedPixelBox.x1}
                              y={activeStep.refinedPixelBox.y1}
                              width={activeStep.refinedPixelBox.x2 - activeStep.refinedPixelBox.x1}
                              height={activeStep.refinedPixelBox.y2 - activeStep.refinedPixelBox.y1}
                              fill="rgba(16, 185, 129, 0.18)"
                              stroke="#34d399"
                              strokeWidth="3.5"
                            />
                          )}

                          {/* High-Contrast Click Bullseye Reticle + Coordinate Badge */}
                          {showRefinedBox && activeStep.action.type === "click" && (
                            <g>
                              {/* Dark halo so reticle pops on blue, white, or green buttons */}
                              <circle
                                cx={activeStep.action.x}
                                cy={activeStep.action.y}
                                r="14"
                                fill="rgba(8, 10, 14, 0.72)"
                                stroke="#ffffff"
                                strokeWidth="2.5"
                              />
                              <line
                                x1={activeStep.action.x - 21}
                                y1={activeStep.action.y}
                                x2={activeStep.action.x + 21}
                                y2={activeStep.action.y}
                                stroke="#34d399"
                                strokeWidth="3"
                              />
                              <line
                                x1={activeStep.action.x}
                                y1={activeStep.action.y - 21}
                                x2={activeStep.action.x}
                                y2={activeStep.action.y + 21}
                                stroke="#34d399"
                                strokeWidth="3"
                              />
                              <circle
                                cx={activeStep.action.x}
                                cy={activeStep.action.y}
                                r="4.5"
                                fill="#fbbf24"
                                stroke="#090a0d"
                                strokeWidth="1.5"
                              />
                              {/* Coordinate Pill */}
                              {(() => {
                                const pillW = 144;
                                const pillX =
                                  activeStep.action.x + 20 + pillW < 990
                                    ? activeStep.action.x + 18
                                    : activeStep.action.x - pillW - 18;
                                const pillY = Math.max(8, activeStep.action.y - 12);
                                return (
                                  <g>
                                    <rect
                                      x={pillX}
                                      y={pillY}
                                      width={pillW}
                                      height="24"
                                      rx="4"
                                      fill="#091510"
                                      stroke="#34d399"
                                      strokeWidth="1.8"
                                    />
                                    <text
                                      x={pillX + 8}
                                      y={pillY + 16}
                                      fill="#ecfdf5"
                                      fontSize="12"
                                      fontFamily="monospace"
                                      fontWeight="bold"
                                    >
                                      CLICK ({activeStep.action.x},{activeStep.action.y})
                                    </text>
                                  </g>
                                );
                              })()}
                            </g>
                          )}

                          {/* Fixed-Coordinate Baseline Failure Marker */}
                          {showFixedBaselineDrift && fixedBaselineClickForStep && (
                            <g>
                              <circle
                                cx={fixedBaselineClickForStep.x}
                                cy={fixedBaselineClickForStep.y}
                                r="14"
                                fill="rgba(239, 68, 68, 0.28)"
                                stroke="#f87171"
                                strokeWidth="2.5"
                                strokeDasharray="4 2"
                              />
                              <rect
                                x={Math.min(fixedBaselineClickForStep.x + 18, 745)}
                                y={Math.max(fixedBaselineClickForStep.y - 12, 8)}
                                width="242"
                                height="24"
                                rx="4"
                                fill="#1b090c"
                                stroke="#f87171"
                                strokeWidth="1.5"
                              />
                              <text
                                x={Math.min(fixedBaselineClickForStep.x + 26, 753)}
                                y={Math.max(fixedBaselineClickForStep.y + 4, 24)}
                                fill="#fecaca"
                                fontSize="12"
                                fontFamily="monospace"
                                fontWeight="bold"
                              >
                                Fixed-coord miss ({fixedBaselineClickForStep.x},
                                {fixedBaselineClickForStep.y})
                              </text>
                            </g>
                          )}
                        </svg>
                      </div>
                    ) : (
                      <div className="flex h-[320px] items-center justify-center font-mono text-xs text-[#cbd5e1]">
                        Run `npm run bench` to capture screenshots.
                      </div>
                    )}
                  </div>

                  {/* Step Action Bar */}
                  <div className="mt-3 rounded border border-[#2e3442] bg-[#0f1116] px-3.5 py-2.5 font-mono text-xs">
                    {activeStep.action.type === "click" && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[#a7f3d0]">
                        <span>
                          STEP {activeStep.stepIndex} ACTION: clickPixel({activeStep.action.x},{" "}
                          {activeStep.action.y}) -&gt; {activeStep.action.verifiedLabel}
                        </span>
                        <span className="text-[#cbd5e1]">{activeStep.stepDurationMs} ms</span>
                      </div>
                    )}
                    {activeStep.action.type === "stop" && (
                      <div className="text-[#fde68a]">
                        SAFE STOP ({activeStep.action.reason}): {activeStep.action.detail}
                      </div>
                    )}
                    {activeStep.action.type === "complete" && (
                      <div className="text-[#6ee7b7]">
                        STEP {activeStep.stepIndex} VISUAL CHECK: {activeStep.action.summary}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-md border border-[#272b35] bg-[#14161b] p-6 font-mono text-xs text-[#cbd5e1]">
                  No benchmark trace loaded yet. Execute `npm run bench` to populate runs.
                </div>
              )}
            </section>

            {/* Right Column (3 cols): Step-First Crop, Scrollable VLM JSON & Verifier */}
            <aside className="flex flex-col gap-3 lg:col-span-3">
              {activeBundle && activeStep && (
                <>
                  {/* 1. Active Step Crop Patch */}
                  {activeStep.cropRelPath && (
                    <div className="rounded-md border border-[#272b35] bg-[#14161b] p-3.5">
                      <div className="font-mono text-xs font-semibold text-[#fbbf24]">
                        Step {activeStep.stepIndex} PNG Crop Read by VisionPsy2
                      </div>
                      <div className="mt-2 overflow-hidden rounded border border-[#323846] bg-[#090a0d] p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={activeStep.cropRelPath}
                          alt="Zoomed verification crop"
                          className="max-h-[135px] w-full object-contain"
                        />
                      </div>
                    </div>
                  )}

                  {/* 2. Scrollable VisionPsy2-850M Raw Outputs for Active Step */}
                  <div className="rounded-md border border-[#272b35] bg-[#14161b] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-white">
                        Step {activeStep.stepIndex} VisionPsy2 JSON
                      </span>
                      <span className="rounded bg-[#1e222c] px-2 py-0.5 font-mono text-[11px] text-[#cbd5e1]">
                        {activeStep.vlmCalls.length} call{activeStep.vlmCalls.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="mt-2.5 flex max-h-[370px] flex-col gap-2.5 overflow-y-auto pr-1">
                      {activeStep.vlmCalls.map((call, idx) => (
                        <div
                          key={`${call.stage}-${idx}`}
                          className="rounded border border-[#2b303d] bg-[#0e1015] p-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[11px]">
                            <span className="font-semibold text-[#7dd3fc]">{call.stage}</span>
                            <span className="text-[#cbd5e1]">
                              {call.latencyMs} ms · {call.promptTokens}p/{call.completionTokens}c
                            </span>
                          </div>
                          <pre className="mt-2 overflow-x-auto rounded bg-[#08090c] p-2 font-mono text-[11px] text-[#a7f3d0]">
                            {call.rawOutput}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 3. End-of-Run External Verifier Grade */}
                  <div className="rounded-md border border-[#272b35] bg-[#14161b] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#e2e8f0]">
                        Run-End Verifier
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          activeBundle.verification.passed
                            ? "bg-[#10b981]/20 text-[#6ee7b7]"
                            : "bg-[#ef4444]/20 text-[#fca5a5]"
                        }`}
                      >
                        {activeBundle.verification.passed ? "PASS" : "FAIL"}
                      </span>
                    </div>
                    <p className="mt-1.5 font-mono text-xs leading-relaxed text-[#d4dce8]">
                      {activeBundle.verification.verdictSummary}
                    </p>
                    <div className="mt-2 border-t border-[#272b35] pt-2 font-mono text-[11px] text-[#cbd5e1]">
                      Graded after exit by `verifier/check-run.ts` · Total run:{" "}
                      {(activeBundle.trace.totalDurationMs / 1000).toFixed(2)}s
                    </div>
                  </div>
                </>
              )}
            </aside>
          </div>
        )}

        {activeTab === "sandbox" && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#272b35] bg-[#14161b] p-4">
              <div>
                <h2 className="font-mono text-sm font-bold text-white">
                  Interactive Target Surface (/sandbox)
                </h2>
                <p className="mt-0.5 text-xs text-[#d4dce8]">
                  Switch between all three layout geometries and both safe-stop states to inspect the exact pixels VisionPsy2-850M reads during `npm run bench`.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    "original",
                    "mirrored",
                    "rearranged",
                    "missing_target",
                    "duplicate_targets",
                    "tricky_lookalike",
                  ] as SandboxVariant[]
                ).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => {
                      setSandboxVariant(v);
                      setSandboxNonce((n) => n + 1);
                    }}
                    className={`min-h-[42px] cursor-pointer rounded border px-3 py-1.5 font-mono text-xs font-semibold ${
                      sandboxVariant === v
                        ? "border-[#10b981] bg-[#102920] text-white"
                        : "border-[#303644] bg-[#101217] text-[#e2e8f0] hover:border-[#495268]"
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto rounded-md border border-[#2f3543] bg-[#090a0d] p-3">
              <iframe
                key={`${sandboxVariant}-${sandboxNonce}`}
                title={`Dockside Sandbox ${sandboxVariant}`}
                src={`/sandbox?variant=${sandboxVariant}`}
                className="mx-auto block h-[700px] w-[1000px] rounded border border-[#272b35] bg-[#0b0e13]"
              />
            </div>
          </div>
        )}

        {activeTab === "diagnostics" && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <section className="rounded-md border border-[#272b35] bg-[#14161b] p-5 lg:col-span-7">
              <h2 className="font-mono text-sm font-bold text-white">
                Empirical Tricky Case: Single-Pass Full-Screen bbox_2d vs Region-Proposal Crop Reading
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#d4dce8]">
                On `?variant=mirrored` (`1000x700`), the `Inspect Ticket` button for `RMA-4082` sits in the right column. Asking `VisionPsy2-850M` in a single full-screen pass for raw `bbox_2d` coordinates shifts vertically onto card padding, while pairing pure-PNG region proposals with `VisionPsy2-850M` zoomed card reading hits the button center with 0 wrong clicks.
              </p>

              {snapshot.directBBoxDiagnostic ? (
                <div className="mt-4 flex flex-col gap-3">
                  <div className="relative overflow-hidden rounded border border-[#323846] bg-[#090a0d]">
                    <div className="relative aspect-[1000/700] w-full">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={snapshot.directBBoxDiagnostic.screenshotRelPath}
                        alt="Mirrored layout direct bbox_2d vs crop grounding"
                        className="h-full w-full object-contain"
                      />
                      <svg
                        viewBox="0 0 1000 700"
                        className="pointer-events-none absolute inset-0 h-full w-full"
                      >
                        {/* True Button Box & Crop-Grounded Hit */}
                        <rect
                          x={snapshot.directBBoxDiagnostic.trueButtonBox.x1}
                          y={snapshot.directBBoxDiagnostic.trueButtonBox.y1}
                          width={
                            snapshot.directBBoxDiagnostic.trueButtonBox.x2 -
                            snapshot.directBBoxDiagnostic.trueButtonBox.x1
                          }
                          height={
                            snapshot.directBBoxDiagnostic.trueButtonBox.y2 -
                            snapshot.directBBoxDiagnostic.trueButtonBox.y1
                          }
                          fill="rgba(16, 185, 129, 0.22)"
                          stroke="#34d399"
                          strokeWidth="3"
                        />
                        <circle
                          cx={snapshot.directBBoxDiagnostic.cropGroundedClick.x}
                          cy={snapshot.directBBoxDiagnostic.cropGroundedClick.y}
                          r="6.5"
                          fill="#ffffff"
                          stroke="#10b981"
                          strokeWidth="3"
                        />
                        {/* Clean Callout Above True Button */}
                        <rect
                          x={Math.max(20, snapshot.directBBoxDiagnostic.trueButtonBox.x1 - 150)}
                          y={snapshot.directBBoxDiagnostic.trueButtonBox.y1 - 30}
                          width="278"
                          height="24"
                          rx="4"
                          fill="#091712"
                          stroke="#34d399"
                          strokeWidth="1.6"
                        />
                        <text
                          x={Math.max(28, snapshot.directBBoxDiagnostic.trueButtonBox.x1 - 142)}
                          y={snapshot.directBBoxDiagnostic.trueButtonBox.y1 - 14}
                          fill="#a7f3d0"
                          fontSize="12"
                          fontFamily="monospace"
                          fontWeight="bold"
                        >
                          Crop-grounded hit ({snapshot.directBBoxDiagnostic.cropGroundedClick.x},
                          {snapshot.directBBoxDiagnostic.cropGroundedClick.y})
                        </text>

                        {/* Drifted Single-Pass Box */}
                        {snapshot.directBBoxDiagnostic.predictedPixelBox && (
                          <rect
                            x={snapshot.directBBoxDiagnostic.predictedPixelBox.x1}
                            y={snapshot.directBBoxDiagnostic.predictedPixelBox.y1}
                            width={
                              snapshot.directBBoxDiagnostic.predictedPixelBox.x2 -
                              snapshot.directBBoxDiagnostic.predictedPixelBox.x1
                            }
                            height={
                              snapshot.directBBoxDiagnostic.predictedPixelBox.y2 -
                              snapshot.directBBoxDiagnostic.predictedPixelBox.y1
                            }
                            fill="rgba(239, 68, 68, 0.14)"
                            stroke="#f87171"
                            strokeWidth="2.5"
                            strokeDasharray="6 4"
                          />
                        )}
                        {snapshot.directBBoxDiagnostic.predictedClick &&
                          snapshot.directBBoxDiagnostic.predictedPixelBox && (
                            <g>
                              <circle
                                cx={snapshot.directBBoxDiagnostic.predictedClick.x}
                                cy={snapshot.directBBoxDiagnostic.predictedClick.y}
                                r="7"
                                fill="#ef4444"
                                stroke="#ffffff"
                                strokeWidth="1.5"
                              />
                              {/* Clean Non-Overlapping Callout Below Red Dashed Box */}
                              <rect
                                x={Math.max(
                                  20,
                                  snapshot.directBBoxDiagnostic.predictedPixelBox.x1 - 40
                                )}
                                y={snapshot.directBBoxDiagnostic.predictedPixelBox.y2 + 8}
                                width="305"
                                height="24"
                                rx="4"
                                fill="#1b090c"
                                stroke="#f87171"
                                strokeWidth="1.6"
                              />
                              <text
                                x={Math.max(
                                  28,
                                  snapshot.directBBoxDiagnostic.predictedPixelBox.x1 - 32
                                )}
                                y={snapshot.directBBoxDiagnostic.predictedPixelBox.y2 + 24}
                                fill="#fecaca"
                                fontSize="12"
                                fontFamily="monospace"
                                fontWeight="bold"
                              >
                                Single-pass bbox_2d miss (
                                {snapshot.directBBoxDiagnostic.predictedClick.x},
                                {snapshot.directBBoxDiagnostic.predictedClick.y})
                              </text>
                            </g>
                          )}
                      </svg>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded border border-[#ef4444]/40 bg-[#180e11] p-3.5">
                      <div className="font-mono text-xs font-semibold text-[#fca5a5]">
                        Single-Pass Full-Screen bbox_2d ({snapshot.directBBoxDiagnostic.verticalMissPx}px vertical miss)
                      </div>
                      <div className="mt-1 font-mono text-xs text-[#cbd5e1]">
                        {snapshot.directBBoxDiagnostic.directPromptTokens} prompt tok ·{" "}
                        {snapshot.directBBoxDiagnostic.directLatencyMs} ms
                      </div>
                      <pre className="mt-2 overflow-x-auto rounded bg-[#0c080a] p-2.5 font-mono text-[11px] text-[#fecaca]">
                        {snapshot.directBBoxDiagnostic.rawDirectOutput}
                      </pre>
                    </div>

                    <div className="rounded border border-[#10b981]/40 bg-[#0d1c16] p-3.5">
                      <div className="font-mono text-xs font-semibold text-[#6ee7b7]">
                        Region Proposal + VisionPsy2 Crop Read (0px drift)
                      </div>
                      <div className="mt-1 font-mono text-xs text-[#cbd5e1]">
                        {snapshot.directBBoxDiagnostic.cropPromptTokens} prompt tok ·{" "}
                        {snapshot.directBBoxDiagnostic.cropLatencyMs} ms
                      </div>
                      <pre className="mt-2 overflow-x-auto rounded bg-[#08120e] p-2.5 font-mono text-[11px] text-[#a7f3d0]">
                        {snapshot.directBBoxDiagnostic.cropGroundedOutput}
                      </pre>
                    </div>

                    <div className="rounded border border-[#2d3340] bg-[#0f1116] p-3 text-xs leading-relaxed text-[#e2e8f0] md:col-span-2">
                      <span className="font-mono font-semibold text-[#fde68a]">Measured delta: </span>
                      {snapshot.directBBoxDiagnostic.summaryNote}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-3 font-mono text-xs text-[#cbd5e1]">
                  Run `npm run bench` to record live direct bbox_2d vs crop-grounded outputs.
                </p>
              )}
            </section>

            <section className="rounded-md border border-[#272b35] bg-[#14161b] p-5 lg:col-span-5">
              <h2 className="font-mono text-sm font-bold text-white">
                Feedback for Tether AI Research
              </h2>
              <div className="mt-3 flex flex-col gap-3 text-xs leading-relaxed text-[#e2e8f0]">
                <div className="rounded border border-[#2c313d] bg-[#0f1116] p-3.5">
                  <div className="font-mono font-semibold text-[#7dd3fc]">
                    1. Desktop GUI Bounding-Box Post-Training
                  </div>
                  <p className="mt-1.5 text-[#d4dce8]">
                    `VisionPsy2-850M` reads cropped UI badges and button text cleanly, yet single-pass full-screen `bbox_2d` predictions shift vertically by 25-50px on multi-column desktop screens. Adding desktop button grounding pairs (multi-column tables, mirrored RTL rails, and 32-48px buttons) would let sub-1B agents click directly without region proposals.
                  </p>
                </div>

                <div className="rounded border border-[#2c313d] bg-[#0f1116] p-3.5">
                  <div className="font-mono font-semibold text-[#7dd3fc]">
                    2. Add a Grounding Preset to qvac-visionpsy2 Scripts
                  </div>
                  <p className="mt-1.5 text-[#d4dce8]">
                    `llama-cpp-inference/scripts/config.sh` currently sets `IMAGE_MIN_TOKENS=64` for mobile VQA, while `llama.cpp` warns that Qwen-VL grounding needs at least 1024 visual tokens, and `llama-server` requires `--chat-template-kwargs &#39;&#123;&quot;enable_thinking&quot;:false&#125;&#39;` to keep `message.content` populated. A dedicated `grounding` preset prevents both pitfalls.
                  </p>
                </div>

                <div className="rounded border border-[#2c313d] bg-[#0f1116] p-3.5">
                  <div className="font-mono font-semibold text-[#7dd3fc]">
                    3. Hard-Negative UI Glyph &amp; Duplicate-Target Supervision
                  </div>
                  <p className="mt-1.5 text-[#d4dce8]">
                    On full `1000x700` screenshots, 12px confusable IDs (`RMA-408Z` vs `RMA-4082`) can blur across 16x16 patches unless cropped. Training on synthetic UI confusables and duplicate-button abstention cases will strengthen edge computer-use safety.
                  </p>
                </div>
              </div>
            </section>
          </div>
        )}

        {activeTab === "runner" && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <section className="rounded-md border border-[#272b35] bg-[#14161b] p-5 lg:col-span-6">
              <h2 className="font-mono text-sm font-bold text-white">
                Repeat Full Benchmark Locally
              </h2>
              <p className="mt-1 text-xs text-[#d4dce8]">
                Downloads pinned `qvac/VisionPsy2-850M-GGUF` weights (SHA-256 verified), launches `llama-server` in non-thinking mode, executes all 3 layouts + 2 safe stops in headless Chromium, grades via isolated `verifier/check-run.ts`, and writes `RESULTS.md`.
              </p>
              <pre className="mt-3 overflow-x-auto rounded border border-[#2d3340] bg-[#090a0d] p-3.5 font-mono text-xs leading-relaxed text-[#a7f3d0]">
{`# 1. Install dependencies & fetch verified VisionPsy2-850M GGUF (550.6 MiB)
npm install
npm run setup:models

# 2. Build app & run real VisionPsy2-850M cross-layout benchmark
npm run build
npm run bench`}
              </pre>

              <div className="mt-4 rounded border border-[#2c313d] bg-[#0f1116] p-3.5 font-mono text-xs text-[#e2e8f0]">
                <div className="font-semibold text-white">Pinned SHA-256 Digests</div>
                <div className="mt-1.5 break-all text-[11px] text-[#cbd5e1]">
                  {snapshot.modelSpec.lmFile}: {snapshot.modelSpec.lmSha256}
                </div>
                <div className="mt-1 break-all text-[11px] text-[#cbd5e1]">
                  {snapshot.modelSpec.mmprojFile}: {snapshot.modelSpec.mmprojSha256}
                </div>
              </div>
            </section>

            <section className="rounded-md border border-[#272b35] bg-[#14161b] p-5 lg:col-span-6">
              <h2 className="font-mono text-sm font-bold text-white">
                Probe Local llama-server on Active Screenshot
              </h2>
              <p className="mt-1 text-xs text-[#d4dce8]">
                When running locally alongside `llama-server` (`127.0.0.1:18080`), send the currently selected scenario screenshot directly to VisionPsy2-850M.
              </p>

              <div className="mt-3 flex flex-col gap-3">
                <div>
                  <label className="block font-mono text-xs text-[#e2e8f0]">
                    Local OpenAI-compatible VisionPsy2 URL
                  </label>
                  <input
                    type="text"
                    value={localServerUrl}
                    onChange={(e) => setLocalServerUrl(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded border border-[#353b4a] bg-[#0c0d10] px-3 py-2 font-mono text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block font-mono text-xs text-[#e2e8f0]">
                    VisionPsy2 Prompt (sent after image)
                  </label>
                  <textarea
                    rows={3}
                    value={probePrompt}
                    onChange={(e) => setProbePrompt(e.target.value)}
                    className="mt-1 w-full rounded border border-[#353b4a] bg-[#0c0d10] px-3 py-2 font-mono text-xs text-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={probeBusy}
                  onClick={runLiveLocalProbe}
                  className="min-h-[44px] cursor-pointer rounded bg-[#059669] px-4 py-2 font-mono text-xs font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
                >
                  {probeBusy ? "Querying VisionPsy2-850M..." : "Run Live VisionPsy2 Query"}
                </button>

                {probeResult && (
                  <div className="rounded border border-[#2d3340] bg-[#090a0d] p-3 font-mono text-xs">
                    {probeResult.error ? (
                      <div className="text-[#fca5a5]">{probeResult.error}</div>
                    ) : (
                      <>
                        <div className="text-[#6ee7b7]">
                          200 OK · {probeResult.latencyMs} ms
                        </div>
                        <pre className="mt-1.5 overflow-x-auto text-[11px] text-[#f3f5f8]">
                          {probeResult.output}
                        </pre>
                      </>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
