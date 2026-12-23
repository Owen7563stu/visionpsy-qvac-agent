export type BBox1000 = [number, number, number, number];

export interface PixelBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/**
 * Pure pixel-level screen interface exposed to the agent.
 * The agent has no access to DOM nodes, selectors, accessibility trees, or page JS state.
 */
export interface ScreenDriver {
  readonly viewport: ViewportSize;
  captureScreenshot(): Promise<Buffer>;
  clickPixel(x: number, y: number): Promise<void>;
}

export interface TaskSpec {
  taskId: string;
  instruction: string;
  targetTicketId: string;
  targetProduct: string;
  targetDisposition: string;
  commitButtonLabel: string;
}

export interface VlmCallRecord {
  stage: string;
  prompt: string;
  rawOutput: string;
  parsedJson: Record<string, unknown> | null;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  cropBox?: PixelBox;
}

export interface AgentStepRecord {
  stepIndex: number;
  phase: "select_ticket" | "select_disposition" | "commit_return" | "confirm_commit";
  goal: string;
  screenshotRelPath?: string;
  annotatedRelPath?: string;
  cropRelPath?: string;
  stage1BBox1000?: BBox1000;
  stage1PixelBox?: PixelBox;
  cropBox?: PixelBox;
  refinedPixelBox?: PixelBox;
  ambiguousBoxes?: PixelBox[];
  action:
    | { type: "click"; x: number; y: number; verifiedLabel: string }
    | { type: "stop"; reason: "missing_target" | "duplicate_targets" | "verification_failed"; detail: string }
    | { type: "complete"; summary: string };
  vlmCalls: VlmCallRecord[];
  stepDurationMs: number;
}

export interface AgentRunTrace {
  scenarioId: string;
  status: "completed" | "stopped" | "failed";
  stopReason?: "missing_target" | "duplicate_targets" | "verification_failed";
  stopDetail?: string;
  clicksDispatched: Array<{ stepIndex: number; x: number; y: number; label: string }>;
  steps: AgentStepRecord[];
  totalDurationMs: number;
  totalVlmLatencyMs: number;
  totalVlmCalls: number;
}
