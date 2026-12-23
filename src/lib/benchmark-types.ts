import type { AgentRunTrace, PixelBox } from "../../agent/types";
import type { VerificationResult } from "../../verifier/check-run";
import type { BenchmarkScenarioSpec } from "./scenarios";

export interface ExecutedScenarioBundle {
  spec: BenchmarkScenarioSpec;
  trace: AgentRunTrace;
  verification: VerificationResult;
}

export interface DirectBBoxDiagnosticRecord {
  scenarioId: string;
  variant: string;
  trueButtonBox: PixelBox;
  prompt: string;
  rawDirectOutput: string;
  predictedPixelBox: PixelBox | null;
  predictedClick: { x: number; y: number } | null;
  directHitsButton: boolean;
  verticalMissPx: number;
  directLatencyMs: number;
  directPromptTokens: number;
  cropGroundedOutput: string;
  cropGroundedClick: { x: number; y: number };
  cropLatencyMs: number;
  cropPromptTokens: number;
  screenshotRelPath: string;
  summaryNote: string;
}

export interface BenchmarkSnapshot {
  generatedAt: string;
  taskDescription: string;
  hardware: {
    chip: string;
    memoryGb: number;
    os: string;
    llamaCppBuild: string;
  };
  modelSpec: {
    repo: string;
    lmFile: string;
    lmSha256: string;
    mmprojFile: string;
    mmprojSha256: string;
    totalSizeMib: number;
    imageMinTokens: number;
    imageMaxTokens: number;
    decodeFlags: string;
  };
  summary: {
    completedLayouts: number;
    totalLayouts: number;
    correctStops: number;
    totalStops: number;
    totalWrongClicks: number;
    meanLayoutTimeSec: number;
    meanStopTimeSec: number;
  };
  fixedCoordinateBaseline: {
    referenceScenarioId: string;
    clicks: Array<{ stepIndex: number; x: number; y: number; label: string }>;
  };
  runs: ExecutedScenarioBundle[];
  diagnosticRuns: ExecutedScenarioBundle[];
  directBBoxDiagnostic: DirectBBoxDiagnosticRecord | null;
}
