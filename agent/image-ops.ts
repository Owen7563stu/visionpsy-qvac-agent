import { PNG } from "pngjs";
import type { BBox1000, PixelBox } from "./types";

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeBBox1000(raw: unknown): BBox1000 | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const x1 = clamp(Math.min(nums[0], nums[2]), 0, 1000);
  const y1 = clamp(Math.min(nums[1], nums[3]), 0, 1000);
  const x2 = clamp(Math.max(nums[0], nums[2]), 0, 1000);
  const y2 = clamp(Math.max(nums[1], nums[3]), 0, 1000);
  if (x2 - x1 < 4 || y2 - y1 < 4) return null;
  return [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2)];
}

export function bbox1000ToPixelBox(
  bbox: BBox1000,
  width: number,
  height: number
): PixelBox {
  return {
    x1: clamp(Math.round((bbox[0] / 1000) * width), 0, width - 1),
    y1: clamp(Math.round((bbox[1] / 1000) * height), 0, height - 1),
    x2: clamp(Math.round((bbox[2] / 1000) * width), 1, width),
    y2: clamp(Math.round((bbox[3] / 1000) * height), 1, height),
  };
}

export function boxCenter(box: PixelBox): { x: number; y: number } {
  return {
    x: Math.round((box.x1 + box.x2) / 2),
    y: Math.round((box.y1 + box.y2) / 2),
  };
}

export function deduplicateBoxes(
  boxes: Array<{ label: string; bbox1000: BBox1000; pixelBox: PixelBox }>,
  minCenterDistancePx = 42
): Array<{ label: string; bbox1000: BBox1000; pixelBox: PixelBox }> {
  const kept: Array<{ label: string; bbox1000: BBox1000; pixelBox: PixelBox }> = [];
  for (const candidate of boxes) {
    const c = boxCenter(candidate.pixelBox);
    const duplicateEmit = kept.some((existing) => {
      const ec = boxCenter(existing.pixelBox);
      return Math.hypot(c.x - ec.x, c.y - ec.y) < minCenterDistancePx;
    });
    if (!duplicateEmit) {
      kept.push(candidate);
    }
  }
  return kept;
}

export function buildExpandedCropWindow(
  targetBox: PixelBox,
  imageWidth: number,
  imageHeight: number,
  minWidth: number,
  minHeight: number,
  paddingPx = 28
): PixelBox {
  const cx = (targetBox.x1 + targetBox.x2) / 2;
  const cy = (targetBox.y1 + targetBox.y2) / 2;
  const halfW = Math.max((targetBox.x2 - targetBox.x1) / 2 + paddingPx, minWidth / 2);
  const halfH = Math.max((targetBox.y2 - targetBox.y1) / 2 + paddingPx, minHeight / 2);

  let x1 = Math.round(cx - halfW);
  let y1 = Math.round(cy - halfH);
  let x2 = Math.round(cx + halfW);
  let y2 = Math.round(cy + halfH);

  if (x1 < 0) {
    x2 = Math.min(imageWidth, x2 - x1);
    x1 = 0;
  }
  if (y1 < 0) {
    y2 = Math.min(imageHeight, y2 - y1);
    y1 = 0;
  }
  if (x2 > imageWidth) {
    x1 = Math.max(0, x1 - (x2 - imageWidth));
    x2 = imageWidth;
  }
  if (y2 > imageHeight) {
    y1 = Math.max(0, y1 - (y2 - imageHeight));
    y2 = imageHeight;
  }

  return { x1, y1, x2, y2 };
}

export function cropPngBuffer(
  pngBuffer: Buffer,
  cropBox: PixelBox
): Buffer {
  const src = PNG.sync.read(pngBuffer);
  const x1 = clamp(cropBox.x1, 0, src.width - 2);
  const y1 = clamp(cropBox.y1, 0, src.height - 2);
  const x2 = clamp(cropBox.x2, x1 + 2, src.width);
  const y2 = clamp(cropBox.y2, y1 + 2, src.height);
  const w = x2 - x1;
  const h = y2 - y1;

  const dst = new PNG({ width: w, height: h });
  PNG.bitblt(src, dst, x1, y1, w, h, 0, 0);
  return PNG.sync.write(dst);
}

export function mapCropBBox1000ToFullScreen(
  cropBBox1000: BBox1000,
  cropBox: PixelBox
): PixelBox {
  const cropW = cropBox.x2 - cropBox.x1;
  const cropH = cropBox.y2 - cropBox.y1;
  return {
    x1: Math.round(cropBox.x1 + (cropBBox1000[0] / 1000) * cropW),
    y1: Math.round(cropBox.y1 + (cropBBox1000[1] / 1000) * cropH),
    x2: Math.round(cropBox.x1 + (cropBBox1000[2] / 1000) * cropW),
    y2: Math.round(cropBox.y1 + (cropBBox1000[3] / 1000) * cropH),
  };
}

function setPixel(png: PNG, x: number, y: number, r: number, g: number, b: number, a = 255) {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
  const idx = (png.width * y + x) << 2;
  png.data[idx] = r;
  png.data[idx + 1] = g;
  png.data[idx + 2] = b;
  png.data[idx + 3] = a;
}

function drawRectOutline(
  png: PNG,
  box: PixelBox,
  color: [number, number, number],
  thickness = 2
) {
  for (let t = 0; t < thickness; t++) {
    for (let x = box.x1 - t; x <= box.x2 + t; x++) {
      setPixel(png, x, box.y1 - t, color[0], color[1], color[2]);
      setPixel(png, x, box.y2 + t, color[0], color[1], color[2]);
    }
    for (let y = box.y1 - t; y <= box.y2 + t; y++) {
      setPixel(png, box.x1 - t, y, color[0], color[1], color[2]);
      setPixel(png, box.x2 + t, y, color[0], color[1], color[2]);
    }
  }
}

function drawCrosshair(
  png: PNG,
  cx: number,
  cy: number,
  color: [number, number, number]
) {
  for (let r = -12; r <= 12; r++) {
    for (let t = -1; t <= 1; t++) {
      setPixel(png, cx + r, cy + t, color[0], color[1], color[2]);
      setPixel(png, cx + t, cy + r, color[0], color[1], color[2]);
    }
  }
  for (let dx = -4; dx <= 4; dx++) {
    for (let dy = -4; dy <= 4; dy++) {
      if (dx * dx + dy * dy <= 16) {
        setPixel(png, cx + dx, cy + dy, 255, 255, 255);
      }
    }
  }
}

export function renderAnnotatedOverlayPng(
  pngBuffer: Buffer,
  options: {
    stage1Boxes?: PixelBox[];
    cropWindow?: PixelBox;
    refinedBox?: PixelBox;
    clickPoint?: { x: number; y: number };
    isAbstention?: boolean;
  }
): Buffer {
  const png = PNG.sync.read(pngBuffer);

  if (options.cropWindow) {
    drawRectOutline(png, options.cropWindow, [245, 158, 11], 1);
  }
  for (const box of options.stage1Boxes ?? []) {
    drawRectOutline(
      png,
      box,
      options.isAbstention ? [245, 158, 11] : [56, 189, 248],
      2
    );
  }
  if (options.refinedBox) {
    drawRectOutline(png, options.refinedBox, [16, 185, 129], 3);
  }
  if (options.clickPoint) {
    drawCrosshair(png, options.clickPoint.x, options.clickPoint.y, [16, 185, 129]);
  }

  return PNG.sync.write(png);
}
