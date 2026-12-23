import { PNG } from "pngjs";
import type { PixelBox } from "./types";

export interface DetectedButtonRegion {
  id: number;
  box: PixelBox;
  centerX: number;
  centerY: number;
  kind: "primary_blue" | "commit_emerald" | "option_light" | "secondary_slate";
}

function classifyButtonPixel(
  r: number,
  g: number,
  b: number
): DetectedButtonRegion["kind"] | null {
  // Solid royal blue action button (e.g. #2563eb -> 37, 99, 235)
  if (b >= 185 && b - r >= 110 && b - g >= 70) {
    return "primary_blue";
  }
  // Solid emerald commit / selected button (e.g. #10b981 -> 16, 185, 129)
  if (g >= 145 && g - r >= 90 && b >= 95 && b <= 185) {
    return "commit_emerald";
  }
  // Crisp light-slate tactile option button (e.g. #e2e8f0 -> 226, 232, 240)
  if (r >= 205 && g >= 210 && b >= 220 && Math.abs(r - b) <= 30) {
    return "option_light";
  }
  // Secondary slate button (#334155 -> 51, 65, 85)
  if (r >= 46 && r <= 62 && g >= 58 && g <= 74 && b >= 78 && b <= 96) {
    return "secondary_slate";
  }
  return null;
}

/**
 * Pure-pixel connected-component detector operating strictly on PNG RGBA bytes.
 * Never touches DOM, HTML, CSS, or accessibility trees.
 */
export function detectInteractiveRegionsFromPng(
  pngBuffer: Buffer
): DetectedButtonRegion[] {
  const png = PNG.sync.read(pngBuffer);
  const step = 2;
  const gw = Math.floor(png.width / step);
  const gh = Math.floor(png.height / step);

  const grid = new Uint8Array(gw * gh);
  const kindCode: Record<DetectedButtonRegion["kind"], number> = {
    primary_blue: 1,
    commit_emerald: 2,
    option_light: 3,
    secondary_slate: 4,
  };
  const codeToKind: Record<number, DetectedButtonRegion["kind"]> = {
    1: "primary_blue",
    2: "commit_emerald",
    3: "option_light",
    4: "secondary_slate",
  };

  for (let gy = 0; gy < gh; gy++) {
    const py = gy * step;
    for (let gx = 0; gx < gw; gx++) {
      const px = gx * step;
      const idx = (png.width * py + px) << 2;
      const k = classifyButtonPixel(png.data[idx], png.data[idx + 1], png.data[idx + 2]);
      if (k) {
        grid[gy * gw + gx] = kindCode[k];
      }
    }
  }

  const visited = new Uint8Array(gw * gh);
  const regions: Array<Omit<DetectedButtonRegion, "id">> = [];
  const queueX = new Int32Array(gw * gh);
  const queueY = new Int32Array(gw * gh);

  for (let sy = 0; sy < gh; sy++) {
    for (let sx = 0; sx < gw; sx++) {
      const startIdx = sy * gw + sx;
      const code = grid[startIdx];
      if (code === 0 || visited[startIdx]) continue;

      let head = 0;
      let tail = 0;
      queueX[tail] = sx;
      queueY[tail] = sy;
      tail++;
      visited[startIdx] = 1;

      let minX = sx;
      let maxX = sx;
      let minY = sy;
      let maxY = sy;
      let count = 0;

      while (head < tail) {
        const cx = queueX[head];
        const cy = queueY[head];
        head++;
        count++;

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const nIdx = ny * gw + nx;
          if (!visited[nIdx] && grid[nIdx] === code) {
            visited[nIdx] = 1;
            queueX[tail] = nx;
            queueY[tail] = ny;
            tail++;
          }
        }
      }

      const box: PixelBox = {
        x1: minX * step,
        y1: minY * step,
        x2: Math.min(png.width, (maxX + 1) * step),
        y2: Math.min(png.height, (maxY + 1) * step),
      };
      const w = box.x2 - box.x1;
      const h = box.y2 - box.y1;
      const bboxCells = (maxX - minX + 1) * (maxY - minY + 1);
      const fillRatio = count / Math.max(1, bboxCells);

      // Keep button-shaped rectangular fills (exclude thin borders or full-panel banners)
      if (w >= 80 && w <= 560 && h >= 32 && h <= 80 && fillRatio >= 0.45) {
        regions.push({
          box,
          centerX: Math.round((box.x1 + box.x2) / 2),
          centerY: Math.round((box.y1 + box.y2) / 2),
          kind: codeToKind[code],
        });
      }
    }
  }

  // Sort in natural visual reading order (top-to-bottom, then left-to-right)
  regions.sort((a, b) => {
    if (Math.abs(a.centerY - b.centerY) > 20) {
      return a.centerY - b.centerY;
    }
    return a.centerX - b.centerX;
  });

  return regions.map((r, i) => ({
    id: i + 1,
    ...r,
  }));
}

/**
 * Computes a single-card context crop around one queue button using only the spatial
 * distribution of detected pixel buttons (vertical stack vs horizontal row).
 */
export function computeQueueCardContextCrop(
  target: DetectedButtonRegion,
  peers: DetectedButtonRegion[],
  imageWidth: number,
  imageHeight: number
): PixelBox {
  const xs = peers.map((p) => p.centerX);
  const ys = peers.map((p) => p.centerY);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);

  if (spanX > spanY) {
    // Horizontal card strip (e.g. rearranged top deck): narrow X, tall Y upward to capture card header
    return {
      x1: Math.max(0, target.centerX - 155),
      y1: Math.max(0, target.box.y1 - 125),
      x2: Math.min(imageWidth, target.centerX + 155),
      y2: Math.min(imageHeight, target.box.y2 + 14),
    };
  }

  // Vertical card column (e.g. original left rail or mirrored right rail):
  // extend across the card toward its text column without bleeding into the opposite workspace pane.
  if (target.centerX < imageWidth / 2) {
    return {
      x1: Math.max(12, target.box.x1 - 265),
      y1: Math.max(0, target.centerY - 56),
      x2: Math.min(imageWidth - 12, target.box.x2 + 18),
      y2: Math.min(imageHeight, target.centerY + 56),
    };
  }

  return {
    x1: Math.max(12, target.box.x1 - 18),
    y1: Math.max(0, target.centerY - 56),
    x2: Math.min(imageWidth - 12, target.box.x2 + 265),
    y2: Math.min(imageHeight, target.centerY + 56),
  };
}
