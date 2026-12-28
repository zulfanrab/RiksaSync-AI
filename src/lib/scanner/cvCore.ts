/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DEFAULT_INSET_CORNERS,
  type NormalizedPoint,
  type PageRotation,
  type QuadCorners,
  type ScanFilterPreset,
} from '../../types/scanner';

export interface CornerDetectionResult {
  corners: QuadCorners;
  detected: boolean;
  confidence: number;
}

export interface ProcessDocumentOptions {
  corners: QuadCorners;
  rotation: PageRotation;
  filter: ScanFilterPreset;
  brightness: number; // -50..50
  contrast: number; // -50..50
  shadowRemoval: boolean;
  maxDimension: number;
}

export interface ProcessedImageResult {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

interface Pt {
  x: number;
  y: number;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// ──────────────────────────────────────────────────────────────────────────────
// 1. GEOMETRY & CORNER ORDERING
// ──────────────────────────────────────────────────────────────────────────────

export function orderQuadCorners(pts: Pt[]): QuadCorners {
  if (pts.length !== 4) return DEFAULT_INSET_CORNERS;

  // Sort by centroid angle first to guarantee non-self-intersecting cycle
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25;

  const sortedByAngle = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );

  // Find Top-Left (minimum x + y) and rotate cyclic order starting at TL (clockwise in screen coords)
  let tlIdx = 0;
  let bestSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = sortedByAngle[i].x + sortedByAngle[i].y;
    if (s < bestSum) {
      bestSum = s;
      tlIdx = i;
    }
  }

  const ordered: Pt[] = [
    sortedByAngle[tlIdx],
    sortedByAngle[(tlIdx + 1) % 4],
    sortedByAngle[(tlIdx + 2) % 4],
    sortedByAngle[(tlIdx + 3) % 4],
  ];

  // Ensure clockwise orientation in screen coordinates (positive signed shoelace area)
  const area2 =
    (ordered[1].x - ordered[0].x) * (ordered[2].y - ordered[0].y) -
    (ordered[1].y - ordered[0].y) * (ordered[2].x - ordered[0].x);
  if (area2 < 0) {
    const tmp = ordered[1];
    ordered[1] = ordered[3];
    ordered[3] = tmp;
  }

  return [
    { x: ordered[0].x, y: ordered[0].y },
    { x: ordered[1].x, y: ordered[1].y },
    { x: ordered[2].x, y: ordered[2].y },
    { x: ordered[3].x, y: ordered[3].y },
  ];
}

function quadArea(q: QuadCorners): number {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const p1 = q[i];
    const p2 = q[(i + 1) % 4];
    a += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(a) * 0.5;
}

function isConvexValidQuad(q: QuadCorners): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const vx = c.x - b.x;
    const vy = c.y - b.y;
    const cross = ux * vy - uy * vx;
    if (Math.abs(cross) < 1e-4) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;

    // Interior angle check (45°..138°)
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (lu < 12 || lv < 12) return false;
    const dot = (-ux * vx + -uy * vy) / (lu * lv);
    const deg = (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
    if (deg < 44 || deg > 138) return false;
  }
  return true;
}

function convexHull(points: Pt[]): Pt[] {
  if (points.length <= 3) return points;
  const pts = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function polygonPerimeter(pts: Pt[]): number {
  let peri = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    peri += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return peri;
}

function pointToSegDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function rdpOpen(pts: Pt[], eps: number): Pt[] {
  if (pts.length <= 2) return pts;
  let maxDist = 0;
  let idx = 0;
  const start = pts[0];
  const end = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegDist(pts[i], start, end);
    if (d > maxDist) {
      maxDist = d;
      idx = i;
    }
  }
  if (maxDist > eps) {
    const left = rdpOpen(pts.slice(0, idx + 1), eps);
    const right = rdpOpen(pts.slice(idx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [start, end];
}

function approxClosedPolygon(hull: Pt[], eps: number): Pt[] {
  if (hull.length <= 4) return hull;
  // Split at the two farthest vertices for stable closed-loop RDP
  let idxA = 0;
  let idxB = Math.floor(hull.length / 2);
  let maxD = -1;
  for (let i = 0; i < hull.length; i++) {
    const opp = (i + Math.floor(hull.length / 2)) % hull.length;
    const d = Math.hypot(hull[i].x - hull[opp].x, hull[i].y - hull[opp].y);
    if (d > maxD) {
      maxD = d;
      idxA = i;
      idxB = opp;
    }
  }
  const chain1: Pt[] = [];
  for (let k = idxA; ; k = (k + 1) % hull.length) {
    chain1.push(hull[k]);
    if (k === idxB) break;
  }
  const chain2: Pt[] = [];
  for (let k = idxB; ; k = (k + 1) % hull.length) {
    chain2.push(hull[k]);
    if (k === idxA) break;
  }
  const s1 = rdpOpen(chain1, eps);
  const s2 = rdpOpen(chain2, eps);
  return s1.slice(0, -1).concat(s2.slice(0, -1));
}

function intersectLines(a1: Pt, a2: Pt, b1: Pt, b2: Pt): Pt | null {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-4) return null;
  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / denom;
  return { x: a1.x + t * dax, y: a1.y + t * day };
}

/**
 * Mencoba menyederhanakan convex hull menjadi 4 sudut kertas:
 * 1) Sweep epsilon RDP untuk mencari tepat 4 sudut.
 * 2) Jika jari/bayangan memotong sudut sehingga jadi 5-7 sudut, ambil 4 sisi terpanjang
 *    lalu cari perpotongan garisnya untuk merekonstruksi sudut yang terpotong.
 */
function hullToQuadCandidates(hull: Pt[], w: number, h: number): QuadCorners[] {
  const out: QuadCorners[] = [];
  if (hull.length < 4) return out;
  const peri = polygonPerimeter(hull);
  if (peri < Math.min(w, h) * 0.8) return out;

  for (const frac of [0.018, 0.028, 0.04, 0.055, 0.075, 0.1]) {
    const poly = approxClosedPolygon(hull, peri * frac);
    if (poly.length === 4) {
      out.push(orderQuadCorners(poly));
      break;
    }
  }

  // Rekonstruksi quad dari 4 sisi terpanjang (ampuh bila 1 sudut tertutup jari)
  const polyMid = approxClosedPolygon(hull, peri * 0.02);
  if (polyMid.length >= 4 && polyMid.length <= 10) {
    const edges = polyMid.map((p, i) => {
      const q = polyMid[(i + 1) % polyMid.length];
      return { a: p, b: q, len: Math.hypot(q.x - p.x, q.y - p.y), idx: i };
    });
    const top4 = [...edges]
      .sort((e1, e2) => e2.len - e1.len)
      .slice(0, 4)
      .sort((e1, e2) => e1.idx - e2.idx);

    const corners: Pt[] = [];
    let valid = true;
    for (let i = 0; i < 4; i++) {
      const e1 = top4[i];
      const e2 = top4[(i + 1) % 4];
      const inter = intersectLines(e1.a, e1.b, e2.a, e2.b);
      if (!inter || inter.x < -w * 0.08 || inter.x > w * 1.08 || inter.y < -h * 0.08 || inter.y > h * 1.08) {
        valid = false;
        break;
      }
      corners.push({
        x: Math.max(0, Math.min(w - 1, inter.x)),
        y: Math.max(0, Math.min(h - 1, inter.y)),
      });
    }
    if (valid && corners.length === 4) {
      out.push(orderQuadCorners(corners));
    }
  }

  return out;
}

// ──────────────────────────────────────────────────────────────────────────────
// 2. AUTO-CROP DOCUMENT CORNER DETECTION (Multi-channel Sobel/Canny + Paper Seg)
// ──────────────────────────────────────────────────────────────────────────────

function blur5x5Channel(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  // Horizontal [1, 4, 6, 4, 1] / 16
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = x > 1 ? x - 2 : 0;
      const x1 = x > 0 ? x - 1 : 0;
      const x3 = x + 1 < w ? x + 1 : w - 1;
      const x4 = x + 2 < w ? x + 2 : w - 1;
      tmp[row + x] =
        (src[row + x0] + 4 * src[row + x1] + 6 * src[row + x] + 4 * src[row + x3] + src[row + x4]) * 0.0625;
    }
  }
  // Vertical [1, 4, 6, 4, 1] / 16
  for (let y = 0; y < h; y++) {
    const y0 = (y > 1 ? y - 2 : 0) * w;
    const y1 = (y > 0 ? y - 1 : 0) * w;
    const y2 = y * w;
    const y3 = (y + 1 < h ? y + 1 : h - 1) * w;
    const y4 = (y + 2 < h ? y + 2 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      dst[y2 + x] =
        (tmp[y0 + x] + 4 * tmp[y1 + x] + 6 * tmp[y2 + x] + 4 * tmp[y3 + x] + tmp[y4 + x]) * 0.0625;
    }
  }
  return dst;
}

export function detectDocumentCorners(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): CornerDetectionResult {
  const n = w * h;
  if (w < 40 || h < 40 || rgba.length < n * 4) {
    return { corners: DEFAULT_INSET_CORNERS, detected: false, confidence: 0 };
  }

  // Extract channels
  const rRaw = new Float32Array(n);
  const gRaw = new Float32Array(n);
  const bRaw = new Float32Array(n);
  const paperScore = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    rRaw[i] = r;
    gRaw[i] = g;
    bRaw[i] = b;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    paperScore[i] = Math.max(0, lum - 0.75 * chroma);
  }

  const rBlur = blur5x5Channel(rRaw, w, h);
  const gBlur = blur5x5Channel(gRaw, w, h);
  const bBlur = blur5x5Channel(bRaw, w, h);

  // Multi-channel Sobel gradient (menangkap tepi kertas putih pada meja kayu/terang)
  const mag = new Float32Array(n);
  const dir = new Uint8Array(n); // 0:0°, 1:45°, 2:90°, 3:135°
  const hist = new Uint32Array(256);
  let nonZeroCount = 0;

  for (let y = 1; y < h - 1; y++) {
    const rowM = (y - 1) * w;
    const row = y * w;
    const rowP = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      let bestM = 0;
      let bestGx = 0;
      let bestGy = 0;

      for (let c = 0; c < 3; c++) {
        const ch = c === 0 ? rBlur : c === 1 ? gBlur : bBlur;
        const gx =
          -ch[rowM + x - 1] + ch[rowM + x + 1] -
          2 * ch[row + x - 1] + 2 * ch[row + x + 1] -
          ch[rowP + x - 1] + ch[rowP + x + 1];
        const gy =
          -ch[rowM + x - 1] - 2 * ch[rowM + x] - ch[rowM + x + 1] +
          ch[rowP + x - 1] + 2 * ch[rowP + x] + ch[rowP + x + 1];
        const m = Math.hypot(gx, gy);
        if (m > bestM) {
          bestM = m;
          bestGx = gx;
          bestGy = gy;
        }
      }

      mag[idx] = bestM;
      if (bestM > 8) {
        const bin = Math.min(255, (bestM * 0.25) | 0);
        hist[bin]++;
        nonZeroCount++;
      }

      let angle = (Math.atan2(bestGy, bestGx) * 180) / Math.PI;
      if (angle < 0) angle += 180;
      if (angle < 22.5 || angle >= 157.5) dir[idx] = 0;
      else if (angle < 67.5) dir[idx] = 1;
      else if (angle < 112.5) dir[idx] = 2;
      else dir[idx] = 3;
    }
  }

  // Adaptive Canny high/low thresholds
  let target = Math.floor(nonZeroCount * 0.82);
  let acc = 0;
  let highThresh = 48;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= target) {
      highThresh = Math.max(26, Math.min(160, b * 4));
      break;
    }
  }
  const lowThresh = highThresh * 0.42;

  // Non-max suppression + strong/weak classification
  const edges = new Uint8Array(n); // 0=none, 1=weak, 2=strong
  const strongStack: number[] = [];

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const m = mag[idx];
      if (m < lowThresh) continue;
      let m1 = 0;
      let m2 = 0;
      const d = dir[idx];
      if (d === 0) {
        m1 = mag[idx - 1];
        m2 = mag[idx + 1];
      } else if (d === 1) {
        m1 = mag[idx - w + 1];
        m2 = mag[idx + w - 1];
      } else if (d === 2) {
        m1 = mag[idx - w];
        m2 = mag[idx + w];
      } else {
        m1 = mag[idx - w - 1];
        m2 = mag[idx + w + 1];
      }
      if (m >= m1 && m >= m2) {
        if (m >= highThresh) {
          edges[idx] = 2;
          strongStack.push(idx);
        } else {
          edges[idx] = 1;
        }
      }
    }
  }

  // Hysteresis tracking
  while (strongStack.length > 0) {
    const idx = strongStack.pop()!;
    const x = idx % w;
    const y = (idx - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny <= 0 || ny >= h - 1) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx <= 0 || nx >= w - 1) continue;
        const nIdx = ny * w + nx;
        if (edges[nIdx] === 1) {
          edges[nIdx] = 2;
          strongStack.push(nIdx);
        }
      }
    }
  }

  // Morphological dilation (2 passes) to bridge small gaps from fingers/shadows
  let binEdge = new Uint8Array(n);
  for (let i = 0; i < n; i++) binEdge[i] = edges[i] === 2 ? 1 : 0;

  for (let pass = 0; pass < 2; pass++) {
    const next = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        if (
          binEdge[i] ||
          binEdge[i - 1] ||
          binEdge[i + 1] ||
          binEdge[i - w] ||
          binEdge[i + w]
        ) {
          next[i] = 1;
        }
      }
    }
    binEdge = next;
  }

  // Connected components of edges -> candidate quads (lossless per-row minX/maxX for exact O(H) convex hull)
  const candidates: QuadCorners[] = [];
  const visited = new Uint8Array(n);
  const stack: number[] = [];
  const rowMinX = new Int32Array(h);
  const rowMaxX = new Int32Array(h);

  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const startIdx = row + x;
      if (!binEdge[startIdx] || visited[startIdx]) continue;

      visited[startIdx] = 1;
      stack.push(startIdx);
      let count = 0;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      rowMinX.fill(w);
      rowMaxX.fill(-1);

      while (stack.length > 0) {
        const cur = stack.pop()!;
        count++;
        const cx = cur % w;
        const cy = (cur - cx) / w;
        if (cx < rowMinX[cy]) rowMinX[cy] = cx;
        if (cx > rowMaxX[cy]) rowMaxX[cy] = cx;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [cur - 1, cur + 1, cur - w, cur + w, cur - w - 1, cur - w + 1, cur + w - 1, cur + w + 1];
        for (let k = 0; k < neighbors.length; k++) {
          const nb = neighbors[k];
          if (nb >= 0 && nb < n && binEdge[nb] && !visited[nb]) {
            visited[nb] = 1;
            stack.push(nb);
          }
        }
      }

      const bw = maxX - minX;
      const bh = maxY - minY;
      if (bw > w * 0.25 && bh > h * 0.25 && count > 80) {
        const extremePts: Pt[] = [];
        for (let ry = minY; ry <= maxY; ry++) {
          if (rowMaxX[ry] >= 0) {
            extremePts.push({ x: rowMinX[ry], y: ry });
            if (rowMaxX[ry] !== rowMinX[ry]) {
              extremePts.push({ x: rowMaxX[ry], y: ry });
            }
          }
        }
        const hull = convexHull(extremePts);
        const quads = hullToQuadCandidates(hull, w, h);
        for (const q of quads) candidates.push(q);
      }
    }
  }

  // Secondary candidate: Bright-paper Otsu segmentation (ampuh untuk kertas di meja gelap)
  const segHist = new Uint32Array(256);
  for (let i = 0; i < n; i++) segHist[clampByte(paperScore[i])]++;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * segHist[t];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let otsuThresh = 128;
  for (let t = 0; t < 256; t++) {
    wB += segHist[t];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += t * segHist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      otsuThresh = t;
    }
  }

  if (otsuThresh > 55 && otsuThresh < 225) {
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) mask[i] = paperScore[i] >= otsuThresh ? 1 : 0;

    const visMask = new Uint8Array(n);
    let bestBlobBorder: Pt[] = [];
    let bestBlobArea = 0;

    for (let y = 2; y < h - 2; y += 2) {
      for (let x = 2; x < w - 2; x += 2) {
        const idx = y * w + x;
        if (!mask[idx] || visMask[idx]) continue;
        visMask[idx] = 1;
        stack.push(idx);
        let area = 0;
        let bMinY = y;
        let bMaxY = y;
        rowMinX.fill(w);
        rowMaxX.fill(-1);

        while (stack.length > 0) {
          const cur = stack.pop()!;
          area++;
          const cx = cur % w;
          const cy = (cur - cx) / w;
          if (cx < rowMinX[cy]) rowMinX[cy] = cx;
          if (cx > rowMaxX[cy]) rowMaxX[cy] = cx;
          if (cy < bMinY) bMinY = cy;
          if (cy > bMaxY) bMaxY = cy;

          if (cx > 0 && mask[cur - 1] && !visMask[cur - 1]) {
            visMask[cur - 1] = 1;
            stack.push(cur - 1);
          }
          if (cx < w - 1 && mask[cur + 1] && !visMask[cur + 1]) {
            visMask[cur + 1] = 1;
            stack.push(cur + 1);
          }
          if (cy > 0 && mask[cur - w] && !visMask[cur - w]) {
            visMask[cur - w] = 1;
            stack.push(cur - w);
          }
          if (cy < h - 1 && mask[cur + w] && !visMask[cur + w]) {
            visMask[cur + w] = 1;
            stack.push(cur + w);
          }
        }

        if (area > bestBlobArea && area < n * 0.94 && area > n * 0.14) {
          bestBlobArea = area;
          const borderPts: Pt[] = [];
          for (let ry = bMinY; ry <= bMaxY; ry++) {
            if (rowMaxX[ry] >= 0) {
              borderPts.push({ x: rowMinX[ry], y: ry });
              if (rowMaxX[ry] !== rowMinX[ry]) borderPts.push({ x: rowMaxX[ry], y: ry });
            }
          }
          bestBlobBorder = borderPts;
        }
      }
    }

    if (bestBlobBorder.length > 40) {
      const hull = convexHull(bestBlobBorder);
      const quads = hullToQuadCandidates(hull, w, h);
      for (const q of quads) candidates.push(q);
    }
  }

  // Score all candidate quads using edge support + geometry + area
  const imgArea = w * h;
  let bestQuad: QuadCorners | null = null;
  let bestScore = 0;

  for (const q of candidates) {
    if (!isConvexValidQuad(q)) continue;
    const areaRatio = quadArea(q) / imgArea;
    if (areaRatio < 0.12 || areaRatio > 0.96) continue;

    // Sample gradient support along all 4 sides
    let totalSupport = 0;
    let strongSides = 0;
    const samplesPerSide = 22;

    for (let s = 0; s < 4; s++) {
      const a = q[s];
      const b = q[(s + 1) % 4];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 15) continue;
      const nx = -dy / len;
      const ny = dx / len;
      let sideHits = 0;

      for (let k = 1; k < samplesPerSide; k++) {
        const t = k / samplesPerSide;
        const px = a.x + dx * t;
        const py = a.y + dy * t;
        let localMax = 0;
        for (let off = -3; off <= 3; off++) {
          const sx = Math.round(px + nx * off);
          const sy = Math.round(py + ny * off);
          if (sx >= 1 && sx < w - 1 && sy >= 1 && sy < h - 1) {
            const m = mag[sy * w + sx];
            if (m > localMax) localMax = m;
          }
        }
        if (localMax >= lowThresh) sideHits++;
      }

      const sideRatio = sideHits / (samplesPerSide - 1);
      totalSupport += sideRatio;
      if (sideRatio >= 0.42) strongSides++;
    }

    const avgSupport = totalSupport * 0.25;
    if (strongSides < 3 && avgSupport < 0.45) continue;

    // Area preference (prefer substantial document smoothly without capping early)
    const areaWeight = Math.sqrt(areaRatio);
    const score = avgSupport * 0.62 + areaWeight * 0.38;

    if (score > bestScore) {
      bestScore = score;
      bestQuad = q;
    }
  }

  if (!bestQuad || bestScore < 0.36) {
    return {
      corners: DEFAULT_INSET_CORNERS,
      detected: false,
      confidence: bestScore,
    };
  }

  // Normalize to 0..1
  const normalized: QuadCorners = [
    { x: clamp01(bestQuad[0].x / w), y: clamp01(bestQuad[0].y / h) },
    { x: clamp01(bestQuad[1].x / w), y: clamp01(bestQuad[1].y / h) },
    { x: clamp01(bestQuad[2].x / w), y: clamp01(bestQuad[2].y / h) },
    { x: clamp01(bestQuad[3].x / w), y: clamp01(bestQuad[3].y / h) },
  ];

  return {
    corners: normalized,
    detected: true,
    confidence: Math.min(1, bestScore),
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// 3. PERSPECTIVE WARP (Exact 3x3 Homography + Bilinear Interpolation)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Solve 8x8 linear system A * x = b via Gaussian elimination with partial pivoting.
 */
function solve8x8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  return M.map((row) => row[n]);
}

function computeHomography(src: Pt[], dst: Pt[]): Float64Array | null {
  // Maps dst -> src (inverse mapping for artifact-free perspective warp)
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const x = dst[i].x;
    const y = dst[i].y;
    const u = src[i].x;
    const v = src[i].y;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const h = solve8x8(A, b);
  if (!h) return null;
  return new Float64Array([h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1]);
}

function warpPerspective(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  cornersNorm: QuadCorners,
  maxDimension: number
): ProcessedImageResult {
  const srcPts: Pt[] = cornersNorm.map((p) => ({
    x: clamp01(p.x) * (srcW - 1),
    y: clamp01(p.y) * (srcH - 1),
  }));

  const topW = Math.hypot(srcPts[1].x - srcPts[0].x, srcPts[1].y - srcPts[0].y);
  const botW = Math.hypot(srcPts[2].x - srcPts[3].x, srcPts[2].y - srcPts[3].y);
  const leftH = Math.hypot(srcPts[3].x - srcPts[0].x, srcPts[3].y - srcPts[0].y);
  const rightH = Math.hypot(srcPts[2].x - srcPts[1].x, srcPts[2].y - srcPts[1].y);

  let rawW = Math.max(64, Math.round(Math.max(topW, botW)));
  let rawH = Math.max(64, Math.round(Math.max(leftH, rightH)));

  const longSide = Math.max(rawW, rawH);
  if (longSide > maxDimension) {
    const scale = maxDimension / longSide;
    rawW = Math.max(64, Math.round(rawW * scale));
    rawH = Math.max(64, Math.round(rawH * scale));
  }

  const dstW = rawW;
  const dstH = rawH;

  const dstPts: Pt[] = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 },
  ];

  const H = computeHomography(srcPts, dstPts);
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  if (!H) {
    // Fallback copy if degenerate quad
    out.set(srcRgba.subarray(0, out.length));
    return { rgba: out, width: dstW, height: dstH };
  }

  const h0 = H[0], h1 = H[1], h2 = H[2];
  const h3 = H[3], h4 = H[4], h5 = H[5];
  const h6 = H[6], h7 = H[7], h8 = H[8];
  const maxSx = srcW - 1.001;
  const maxSy = srcH - 1.001;

  for (let y = 0; y < dstH; y++) {
    const wy0 = h1 * y + h2;
    const wy1 = h4 * y + h5;
    const wy2 = h7 * y + h8;
    let outIdx = y * dstW * 4;

    for (let x = 0; x < dstW; x++) {
      const wInv = 1 / (h6 * x + wy2);
      let sx = (h0 * x + wy0) * wInv;
      let sy = (h3 * x + wy1) * wInv;

      if (sx < 0) sx = 0;
      else if (sx > maxSx) sx = maxSx;
      if (sy < 0) sy = 0;
      else if (sy > maxSy) sy = maxSy;

      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const fx1 = 1 - fx;
      const fy1 = 1 - fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + srcW * 4;
      const i11 = i01 + 4;

      const w00 = fx1 * fy1;
      const w10 = fx * fy1;
      const w01 = fx1 * fy;
      const w11 = fx * fy;

      out[outIdx] = (srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11 + 0.5) | 0;
      out[outIdx + 1] =
        (srcRgba[i00 + 1] * w00 + srcRgba[i10 + 1] * w10 + srcRgba[i01 + 1] * w01 + srcRgba[i11 + 1] * w11 + 0.5) | 0;
      out[outIdx + 2] =
        (srcRgba[i00 + 2] * w00 + srcRgba[i10 + 2] * w10 + srcRgba[i01 + 2] * w01 + srcRgba[i11 + 2] * w11 + 0.5) | 0;
      out[outIdx + 3] = 255;
      outIdx += 4;
    }
  }

  return { rgba: out, width: dstW, height: dstH };
}

function rotateRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  rotation: PageRotation
): ProcessedImageResult {
  if (rotation === 0) return { rgba, width: w, height: h };

  const outW = rotation === 180 ? w : h;
  const outH = rotation === 180 ? h : w;
  const out = new Uint8ClampedArray(outW * outH * 4);

  if (rotation === 90) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4;
        const dx = h - 1 - y;
        const dy = x;
        const d = (dy * outW + dx) * 4;
        out[d] = rgba[s];
        out[d + 1] = rgba[s + 1];
        out[d + 2] = rgba[s + 2];
        out[d + 3] = 255;
      }
    }
  } else if (rotation === 180) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4;
        const d = ((h - 1 - y) * outW + (w - 1 - x)) * 4;
        out[d] = rgba[s];
        out[d + 1] = rgba[s + 1];
        out[d + 2] = rgba[s + 2];
        out[d + 3] = 255;
      }
    }
  } else {
    // 270
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4;
        const dx = y;
        const dy = w - 1 - x;
        const d = (dy * outW + dx) * 4;
        out[d] = rgba[s];
        out[d + 1] = rgba[s + 1];
        out[d + 2] = rgba[s + 2];
        out[d + 3] = 255;
      }
    }
  }

  return { rgba: out, width: outW, height: outH };
}

// ──────────────────────────────────────────────────────────────────────────────
// 4. SHADOW REMOVAL (Local Illumination Estimation & Divide Normalization)
// ──────────────────────────────────────────────────────────────────────────────

function separableMaxFilter(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let m = 0;
      for (let k = x0; k <= x1; k++) {
        const v = src[row + k];
        if (v > m) m = v;
      }
      tmp[row + x] = m;
    }
  }

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      let m = 0;
      for (let k = y0; k <= y1; k++) {
        const v = tmp[k * w + x];
        if (v > m) m = v;
      }
      dst[y * w + x] = m;
    }
  }

  return dst;
}

function separableBoxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let sum = 0;
      for (let k = x0; k <= x1; k++) sum += src[row + k];
      tmp[row + x] = sum / (x1 - x0 + 1);
    }
  }

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      let sum = 0;
      for (let k = y0; k <= y1; k++) sum += tmp[k * w + x];
      dst[y * w + x] = sum / (y1 - y0 + 1);
    }
  }

  return dst;
}

/**
 * Menghilangkan bayangan tangan/lampu redup secara merata tanpa menghilangkan warna
 * stempel, tanda tangan, atau logo perusahaan.
 */
function applyShadowRemoval(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number
): void {
  if (strength <= 0) return;

  // Proxy resolusi rendah (~160px sisi terpanjang) agar super cepat & halus
  const scale = Math.min(1, 160 / Math.max(w, h));
  const pw = Math.max(32, Math.round(w * scale));
  const ph = Math.max(32, Math.round(h * scale));

  const pR = new Float32Array(pw * ph);
  const pG = new Float32Array(pw * ph);
  const pB = new Float32Array(pw * ph);

  const stepX = w / pw;
  const stepY = h / ph;

  // Gunakan nilai 90th-like max lokal per sel agar teks tipis langsung terabaikan
  for (let py = 0; py < ph; py++) {
    const sy0 = Math.min(h - 1, Math.floor(py * stepY));
    const sy1 = Math.min(h - 1, Math.max(sy0, Math.floor((py + 1) * stepY) - 1));
    const syMid = (sy0 + sy1) >> 1;
    for (let px = 0; px < pw; px++) {
      const sx0 = Math.min(w - 1, Math.floor(px * stepX));
      const sx1 = Math.min(w - 1, Math.max(sx0, Math.floor((px + 1) * stepX) - 1));
      const sxMid = (sx0 + sx1) >> 1;

      // Sample 3 titik dalam sel dan ambil rata-rata 2 tertinggi
      const i1 = (sy0 * w + sx0) * 4;
      const i2 = (syMid * w + sxMid) * 4;
      const i3 = (sy1 * w + sx1) * 4;
      const pIdx = py * pw + px;
      pR[pIdx] = Math.max(rgba[i1], rgba[i2], rgba[i3]);
      pG[pIdx] = Math.max(rgba[i1 + 1], rgba[i2 + 1], rgba[i3 + 1]);
      pB[pIdx] = Math.max(rgba[i1 + 2], rgba[i2 + 2], rgba[i3 + 2]);
    }
  }

  const maxRadius = Math.max(4, Math.round(Math.max(pw, ph) * 0.055));
  const blurRadius = Math.max(2, Math.round(maxRadius * 0.65));

  const bgR = separableBoxBlur(separableBoxBlur(separableMaxFilter(pR, pw, ph, maxRadius), pw, ph, blurRadius), pw, ph, blurRadius);
  const bgG = separableBoxBlur(separableBoxBlur(separableMaxFilter(pG, pw, ph, maxRadius), pw, ph, blurRadius), pw, ph, blurRadius);
  const bgB = separableBoxBlur(separableBoxBlur(separableMaxFilter(pB, pw, ph, maxRadius), pw, ph, blurRadius), pw, ph, blurRadius);

  const invStrength = 1 - strength;
  const rxScale = (pw - 1) / Math.max(1, w - 1);
  const ryScale = (ph - 1) / Math.max(1, h - 1);

  for (let y = 0; y < h; y++) {
    const fyFull = y * ryScale;
    const py0 = Math.min(ph - 2, fyFull | 0);
    const py1 = py0 + 1;
    const fy = fyFull - py0;
    const fy1 = 1 - fy;
    const row0 = py0 * pw;
    const row1 = py1 * pw;
    let idx = y * w * 4;

    for (let x = 0; x < w; x++) {
      const fxFull = x * rxScale;
      const px0 = Math.min(pw - 2, fxFull | 0);
      const px1 = px0 + 1;
      const fx = fxFull - px0;
      const fx1 = 1 - fx;

      const w00 = fx1 * fy1;
      const w10 = fx * fy1;
      const w01 = fx1 * fy;
      const w11 = fx * fy;

      // Floor 86 mencegah header/blok warna gelap berubah pucat abu-abu,
      // sementara bayangan tangan/ruangan redup (90..215) naik mulus ke putih 255
      const bR = Math.max(86, bgR[row0 + px0] * w00 + bgR[row0 + px1] * w10 + bgR[row1 + px0] * w01 + bgR[row1 + px1] * w11);
      const bG = Math.max(86, bgG[row0 + px0] * w00 + bgG[row0 + px1] * w10 + bgG[row1 + px0] * w01 + bgG[row1 + px1] * w11);
      const bB = Math.max(86, bgB[row0 + px0] * w00 + bgB[row0 + px1] * w10 + bgB[row1 + px0] * w01 + bgB[row1 + px1] * w11);

      const sR = rgba[idx];
      const sG = rgba[idx + 1];
      const sB = rgba[idx + 2];

      const nR = Math.min(255, (sR * 255) / bR);
      const nG = Math.min(255, (sG * 255) / bG);
      const nB = Math.min(255, (sB * 255) / bB);

      rgba[idx] = clampByte(sR * invStrength + nR * strength + 0.5);
      rgba[idx + 1] = clampByte(sG * invStrength + nG * strength + 0.5);
      rgba[idx + 2] = clampByte(sB * invStrength + nB * strength + 0.5);
      idx += 4;
    }
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// 5. PRESET FILTERS (Magic Color, B&W Tajam, Grayscale, Terangkan, Asli)
// ──────────────────────────────────────────────────────────────────────────────

function applyUnsharpMask(rgba: Uint8ClampedArray, w: number, h: number, amount: number): void {
  if (amount <= 0 || w < 3 || h < 3) return;
  const copy = new Uint8ClampedArray(rgba);
  const stride = w * 4;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[i + c];
        const blur =
          (copy[i - stride - 4 + c] +
            2 * copy[i - stride + c] +
            copy[i - stride + 4 + c] +
            2 * copy[i - 4 + c] +
            4 * center +
            2 * copy[i + 4 + c] +
            copy[i + stride - 4 + c] +
            2 * copy[i + stride + c] +
            copy[i + stride + 4 + c]) *
          0.0625;
        const diff = center - blur;
        if (Math.abs(diff) > 5) {
          rgba[i + c] = clampByte(center + diff * amount + 0.5);
        }
      }
    }
  }
}

function applyMagicColor(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 1.0);
  }

  // Tone curve LUT: dorong latar kertas (>225) jadi putih murni 255 & pertegas tinta gelap
  const toneLut = new Uint8Array(256);
  const lowClip = 22;
  const highClip = 228;
  const span = highClip - lowClip;
  for (let v = 0; v < 256; v++) {
    if (v <= lowClip) {
      toneLut[v] = 0;
    } else if (v >= highClip) {
      toneLut[v] = 255;
    } else {
      const t = (v - lowClip) / span;
      // Gentle S-curve (teks lebih hitam tajam, kertas lebih putih bersih)
      const curved = t < 0.5 ? 2 * t * t * 0.25 + t * 0.75 : 1 - (1 - t) * (1 - t) * 0.5 - (1 - t) * 0.5;
      toneLut[v] = clampByte(curved * 255 + 0.5);
    }
  }

  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    let r = toneLut[rgba[o]];
    let g = toneLut[rgba[o + 1]];
    let b = toneLut[rgba[o + 2]];

    // Penguatan saturasi selektif hanya pada piksel berwarna (stempel, logo, TTD pena biru)
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;
    if (chroma > 16) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const satBoost = 1.24;
      r = clampByte(lum + (r - lum) * satBoost + 0.5);
      g = clampByte(lum + (g - lum) * satBoost + 0.5);
      b = clampByte(lum + (b - lum) * satBoost + 0.5);
    } else if (minC > 224) {
      // Kertas netral sangat terang -> putih bersih tanpa tint warna
      r = 255;
      g = 255;
      b = 255;
    }

    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
  }

  applyUnsharpMask(rgba, w, h, 0.35);
}

/**
 * B&W Tajam (Adaptive Bradley-Roth Integral Image + Anti-Aliased Ramp).
 * Teks kecil & tabel tetap terbaca tajam tanpa gerigi kasar.
 */
function applySharpBW(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 1.0);
  }

  const n = w * h;
  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    gray[i] = (0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2] + 0.5) | 0;
  }

  // 2D Integral Image (Summed-Area Table) O(N)
  const iw = w + 1;
  const integral = new Float64Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const gRow = y * w;
    const iPrev = y * iw;
    const iCur = (y + 1) * iw;
    for (let x = 0; x < w; x++) {
      rowSum += gray[gRow + x];
      integral[iCur + x + 1] = integral[iPrev + x + 1] + rowSum;
    }
  }

  const radius = Math.max(12, Math.min(36, Math.round(Math.min(w, h) * 0.022)));
  const rampHalf = 9;

  for (let y = 0; y < h; y++) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(h - 1, y + radius);
    const rTop = y1 * iw;
    const rBot = (y2 + 1) * iw;
    const dy = y2 - y1 + 1;

    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(w - 1, x + radius);
      const count = dy * (x2 - x1 + 1);
      const sum = integral[rBot + x2 + 1] - integral[rTop + x2 + 1] - integral[rBot + x1] + integral[rTop + x1];
      const localMean = sum / count;

      const pix = gray[y * w + x];
      let outVal: number;

      // Area kertas polos yang seragam terang -> murni putih tanpa bintik noise
      if (localMean > 224 && localMean - pix < 14) {
        outVal = 255;
      } else {
        const thresh = Math.max(58, Math.min(230, localMean * 0.88));
        if (pix <= thresh - rampHalf) {
          outVal = 0;
        } else if (pix >= thresh + rampHalf) {
          outVal = 255;
        } else {
          outVal = clampByte(((pix - (thresh - rampHalf)) / (rampHalf * 2)) * 255 + 0.5);
        }
      }

      const o = (y * w + x) * 4;
      rgba[o] = outVal;
      rgba[o + 1] = outVal;
      rgba[o + 2] = outVal;
    }
  }
}

function applyGrayscale(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 1.0);
  }
  const n = w * h;
  const low = 20;
  const high = 232;
  const scale = 255 / (high - low);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const lum = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
    const stretched = clampByte((lum - low) * scale + 0.5);
    rgba[o] = stretched;
    rgba[o + 1] = stretched;
    rgba[o + 2] = stretched;
  }

  applyUnsharpMask(rgba, w, h, 0.28);
}

function applyLighten(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 0.55);
  }
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const g = Math.pow(v / 255, 0.84) * 255;
    const c = (g - 128) * 1.08 + 132;
    lut[v] = clampByte(c + 0.5);
  }
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    rgba[o] = lut[rgba[o]];
    rgba[o + 1] = lut[rgba[o + 1]];
    rgba[o + 2] = lut[rgba[o + 2]];
  }
}

function applyBrightnessContrast(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  brightness: number,
  contrast: number
): void {
  if (brightness === 0 && contrast === 0) return;

  const bOffset = (brightness / 50) * 65; // -65..+65
  const cFactor = contrast >= 0 ? 1 + (contrast / 50) * 0.9 : 1 + (contrast / 50) * 0.65;

  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = clampByte((v - 128) * cFactor + 128 + bOffset + 0.5);
  }

  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    rgba[o] = lut[rgba[o]];
    rgba[o + 1] = lut[rgba[o + 1]];
    rgba[o + 2] = lut[rgba[o + 2]];
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// 6. FULL DOCUMENT PROCESSING PIPELINE
// ──────────────────────────────────────────────────────────────────────────────

export function processDocumentPipeline(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  options: ProcessDocumentOptions
): ProcessedImageResult {
  // 1. Perspective warp
  const warped = warpPerspective(srcRgba, srcW, srcH, options.corners, options.maxDimension);

  // 2. Rotation (0 / 90 / 180 / 270)
  const oriented = rotateRgba(warped.rgba, warped.width, warped.height, options.rotation);

  // 3. Preset filter + shadow removal
  switch (options.filter) {
    case 'magic':
      applyMagicColor(oriented.rgba, oriented.width, oriented.height, options.shadowRemoval);
      break;
    case 'bw':
      applySharpBW(oriented.rgba, oriented.width, oriented.height, options.shadowRemoval);
      break;
    case 'grayscale':
      applyGrayscale(oriented.rgba, oriented.width, oriented.height, options.shadowRemoval);
      break;
    case 'lighten':
      applyLighten(oriented.rgba, oriented.width, oriented.height, options.shadowRemoval);
      break;
    case 'original':
    default:
      if (options.shadowRemoval) {
        applyShadowRemoval(oriented.rgba, oriented.width, oriented.height, 0.35);
      }
      break;
  }

  // 4. Fine-tuning brightness & contrast
  applyBrightnessContrast(oriented.rgba, oriented.width, oriented.height, options.brightness, options.contrast);

  return oriented;
}
