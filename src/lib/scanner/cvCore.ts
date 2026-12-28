/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DEFAULT_INSET_CORNERS,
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

export interface EnhanceOnlyOptions {
  filter: ScanFilterPreset;
  brightness: number;
  contrast: number;
  shadowRemoval: boolean;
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

  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25;

  const sortedByAngle = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );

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

function hullToQuadCandidates(hull: Pt[], w: number, h: number): QuadCorners[] {
  const out: QuadCorners[] = [];
  if (hull.length < 4) return out;
  const peri = polygonPerimeter(hull);
  if (peri < Math.min(w, h) * 0.75) return out;

  for (const frac of [0.016, 0.026, 0.038, 0.052, 0.072, 0.095]) {
    const poly = approxClosedPolygon(hull, peri * frac);
    if (poly.length === 4) {
      out.push(orderQuadCorners(poly));
      break;
    }
  }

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
// 2. AUTO-CROP v3 (Multi-Channel Canny + Border-Color Desk Subtraction + Otsu)
// ──────────────────────────────────────────────────────────────────────────────

function blur5x5Channel(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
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

function otsuThreshold(values: Float32Array, n: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[clampByte(values[i])]++;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestT = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      bestT = t;
    }
  }
  return bestT;
}

function extractLargestMaskQuads(
  mask: Uint8Array,
  w: number,
  h: number,
  rowMinX: Int32Array,
  rowMaxX: Int32Array,
  stack: number[]
): QuadCorners[] {
  const n = w * h;
  const vis = new Uint8Array(n);
  let bestBorder: Pt[] = [];
  let bestArea = 0;

  for (let y = 2; y < h - 2; y += 2) {
    for (let x = 2; x < w - 2; x += 2) {
      const idx = y * w + x;
      if (!mask[idx] || vis[idx]) continue;
      vis[idx] = 1;
      stack.length = 0;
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

        if (cx > 0 && mask[cur - 1] && !vis[cur - 1]) {
          vis[cur - 1] = 1;
          stack.push(cur - 1);
        }
        if (cx < w - 1 && mask[cur + 1] && !vis[cur + 1]) {
          vis[cur + 1] = 1;
          stack.push(cur + 1);
        }
        if (cy > 0 && mask[cur - w] && !vis[cur - w]) {
          vis[cur - w] = 1;
          stack.push(cur - w);
        }
        if (cy < h - 1 && mask[cur + w] && !vis[cur + w]) {
          vis[cur + w] = 1;
          stack.push(cur + w);
        }
      }

      if (area > bestArea && area < n * 0.96 && area > n * 0.14) {
        bestArea = area;
        const pts: Pt[] = [];
        for (let ry = bMinY; ry <= bMaxY; ry++) {
          if (rowMaxX[ry] >= 0) {
            pts.push({ x: rowMinX[ry], y: ry });
            if (rowMaxX[ry] !== rowMinX[ry]) pts.push({ x: rowMaxX[ry], y: ry });
          }
        }
        bestBorder = pts;
      }
    }
  }

  if (bestBorder.length <= 30) return [];
  const hull = convexHull(bestBorder);
  return hullToQuadCandidates(hull, w, h);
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

  const rRaw = new Float32Array(n);
  const gRaw = new Float32Array(n);
  const bRaw = new Float32Array(n);
  const paperScore = new Float32Array(n);

  // Sample border ring (3% outer edge) untuk menaksir warna meja / latar di sekitar kertas
  let deskSumR = 0;
  let deskSumG = 0;
  let deskSumB = 0;
  let deskCount = 0;
  const padX = Math.max(2, Math.round(w * 0.03));
  const padY = Math.max(2, Math.round(h * 0.03));

  for (let y = 0; y < h; y++) {
    const isBorderY = y < padY || y >= h - padY;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const o = i << 2;
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      rRaw[i] = r;
      gRaw[i] = g;
      bRaw[i] = b;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      paperScore[i] = Math.max(0, lum - 0.7 * chroma);

      if (isBorderY || x < padX || x >= w - padX) {
        deskSumR += r;
        deskSumG += g;
        deskSumB += b;
        deskCount++;
      }
    }
  }

  // Blur 2x agar teks di dalam kertas memudar dan hanya tepi luar kertas yang menonjol
  const rBlur = blur5x5Channel(blur5x5Channel(rRaw, w, h), w, h);
  const gBlur = blur5x5Channel(blur5x5Channel(gRaw, w, h), w, h);
  const bBlur = blur5x5Channel(blur5x5Channel(bRaw, w, h), w, h);

  const mag = new Float32Array(n);
  const dir = new Uint8Array(n);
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
      if (bestM > 7) {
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

  const target = Math.floor(nonZeroCount * 0.8);
  let acc = 0;
  let highThresh = 42;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= target) {
      highThresh = Math.max(22, Math.min(150, b * 4));
      break;
    }
  }
  const lowThresh = highThresh * 0.4;

  const edges = new Uint8Array(n);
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

  let binEdge = new Uint8Array(n);
  for (let i = 0; i < n; i++) binEdge[i] = edges[i] === 2 ? 1 : 0;

  for (let pass = 0; pass < 2; pass++) {
    const next = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        if (binEdge[i] || binEdge[i - 1] || binEdge[i + 1] || binEdge[i - w] || binEdge[i + w]) {
          next[i] = 1;
        }
      }
    }
    binEdge = next;
  }

  const candidates: QuadCorners[] = [];
  const visited = new Uint8Array(n);
  const stack: number[] = [];
  const rowMinX = new Int32Array(h);
  const rowMaxX = new Int32Array(h);

  // Strategy 1: Edge Connected Components
  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const startIdx = row + x;
      if (!binEdge[startIdx] || visited[startIdx]) continue;

      visited[startIdx] = 1;
      stack.length = 0;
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
      if (bw > w * 0.25 && bh > h * 0.25 && count > 70) {
        const extremePts: Pt[] = [];
        for (let ry = minY; ry <= maxY; ry++) {
          if (rowMaxX[ry] >= 0) {
            extremePts.push({ x: rowMinX[ry], y: ry });
            if (rowMaxX[ry] !== rowMinX[ry]) extremePts.push({ x: rowMaxX[ry], y: ry });
          }
        }
        const hull = convexHull(extremePts);
        for (const q of hullToQuadCandidates(hull, w, h)) candidates.push(q);
      }
    }
  }

  // Strategy 2: Border-Desk Color Distance Segmentation (sangat akurat untuk kertas putih di atas meja kayu/warna apa pun!)
  if (deskCount > 0) {
    const dR = deskSumR / deskCount;
    const dG = deskSumG / deskCount;
    const dB = deskSumB / deskCount;
    const distMap = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const dr = rBlur[i] - dR;
      const dg = gBlur[i] - dG;
      const db = bBlur[i] - dB;
      distMap[i] = Math.min(255, Math.hypot(dr, dg, db));
    }
    const distThresh = Math.max(24, otsuThreshold(distMap, n));
    if (distThresh < 190) {
      const mask = new Uint8Array(n);
      for (let i = 0; i < n; i++) mask[i] = distMap[i] >= distThresh ? 1 : 0;
      for (const q of extractLargestMaskQuads(mask, w, h, rowMinX, rowMaxX, stack)) {
        candidates.push(q);
      }
    }
  }

  // Strategy 3: Bright-Paper Otsu Segmentation
  const otsuT = otsuThreshold(paperScore, n);
  if (otsuT > 55 && otsuT < 228) {
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) mask[i] = paperScore[i] >= otsuT ? 1 : 0;
    for (const q of extractLargestMaskQuads(mask, w, h, rowMinX, rowMaxX, stack)) {
      candidates.push(q);
    }
  }

  // Score all candidate quads
  const imgArea = w * h;
  let bestQuad: QuadCorners | null = null;
  let bestScore = 0;

  for (const q of candidates) {
    if (!isConvexValidQuad(q)) continue;
    const areaRatio = quadArea(q) / imgArea;
    if (areaRatio < 0.14 || areaRatio > 0.96) continue;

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
      if (sideRatio >= 0.4) strongSides++;
    }

    const avgSupport = totalSupport * 0.25;
    if (strongSides < 3 && avgSupport < 0.42) continue;

    const areaWeight = Math.sqrt(areaRatio);
    const score = avgSupport * 0.62 + areaWeight * 0.38;

    if (score > bestScore) {
      bestScore = score;
      bestQuad = q;
    }
  }

  if (!bestQuad || bestScore < 0.35) {
    return { corners: DEFAULT_INSET_CORNERS, detected: false, confidence: bestScore };
  }

  // Sedikit inset 0.4% ke dalam kertas agar pinggiran gelap meja 1-2px tidak ikut terbawa
  const cx = (bestQuad[0].x + bestQuad[1].x + bestQuad[2].x + bestQuad[3].x) * 0.25;
  const cy = (bestQuad[0].y + bestQuad[1].y + bestQuad[2].y + bestQuad[3].y) * 0.25;
  const pull = 0.006;

  return {
    corners: [
      { x: clamp01((bestQuad[0].x + (cx - bestQuad[0].x) * pull) / w), y: clamp01((bestQuad[0].y + (cy - bestQuad[0].y) * pull) / h) },
      { x: clamp01((bestQuad[1].x + (cx - bestQuad[1].x) * pull) / w), y: clamp01((bestQuad[1].y + (cy - bestQuad[1].y) * pull) / h) },
      { x: clamp01((bestQuad[2].x + (cx - bestQuad[2].x) * pull) / w), y: clamp01((bestQuad[2].y + (cy - bestQuad[2].y) * pull) / h) },
      { x: clamp01((bestQuad[3].x + (cx - bestQuad[3].x) * pull) / w), y: clamp01((bestQuad[3].y + (cy - bestQuad[3].y) * pull) / h) },
    ],
    detected: true,
    confidence: Math.min(1, bestScore),
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// 3. PERSPECTIVE WARP & ROTATION
// ──────────────────────────────────────────────────────────────────────────────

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

export function warpAndRotateDocument(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  cornersNorm: QuadCorners,
  rotation: PageRotation,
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

  let dstW = Math.max(64, Math.round(Math.max(topW, botW)));
  let dstH = Math.max(64, Math.round(Math.max(leftH, rightH)));

  const longSide = Math.max(dstW, dstH);
  if (longSide > maxDimension) {
    const scale = maxDimension / longSide;
    dstW = Math.max(64, Math.round(dstW * scale));
    dstH = Math.max(64, Math.round(dstH * scale));
  }

  const dstPts: Pt[] = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 },
  ];

  const H = computeHomography(srcPts, dstPts);
  const warped = new Uint8ClampedArray(dstW * dstH * 4);

  if (!H) {
    warped.set(srcRgba.subarray(0, warped.length));
  } else {
    const h0 = H[0], h1 = H[1], h2 = H[2];
    const h3 = H[3], h4 = H[4], h5 = H[5];
    const h6 = H[6], h7 = H[7], h8 = H[8];
    const maxSx = srcW - 1.001;
    const maxSy = srcH - 1.001;
    const srcStride = srcW * 4;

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

        const i00 = y0 * srcStride + (x0 << 2);
        const i10 = i00 + 4;
        const i01 = i00 + srcStride;
        const i11 = i01 + 4;

        const w00 = fx1 * fy1;
        const w10 = fx * fy1;
        const w01 = fx1 * fy;
        const w11 = fx * fy;

        warped[outIdx] = (srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11 + 0.5) | 0;
        warped[outIdx + 1] =
          (srcRgba[i00 + 1] * w00 + srcRgba[i10 + 1] * w10 + srcRgba[i01 + 1] * w01 + srcRgba[i11 + 1] * w11 + 0.5) | 0;
        warped[outIdx + 2] =
          (srcRgba[i00 + 2] * w00 + srcRgba[i10 + 2] * w10 + srcRgba[i01 + 2] * w01 + srcRgba[i11 + 2] * w11 + 0.5) | 0;
        warped[outIdx + 3] = 255;
        outIdx += 4;
      }
    }
  }

  return rotateRgba(warped, dstW, dstH, rotation);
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
      const dx = h - 1 - y;
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) << 2;
        const d = (x * outW + dx) << 2;
        out[d] = rgba[s];
        out[d + 1] = rgba[s + 1];
        out[d + 2] = rgba[s + 2];
        out[d + 3] = 255;
      }
    }
  } else if (rotation === 180) {
    for (let y = 0; y < h; y++) {
      const dy = h - 1 - y;
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) << 2;
        const d = (dy * outW + (w - 1 - x)) << 2;
        out[d] = rgba[s];
        out[d + 1] = rgba[s + 1];
        out[d + 2] = rgba[s + 2];
        out[d + 3] = 255;
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) << 2;
        const d = ((w - 1 - x) * outW + y) << 2;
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
// 4. RETINEX ILLUMINATION FLATTENING (Halus, Bebas Halo, Merata Sampai Sudut)
// ──────────────────────────────────────────────────────────────────────────────

function fastSeparableMaxFilter(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const deque = new Int32Array(Math.max(w, h) + 2);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let head = 0;
    let tail = 0;
    const initEnd = Math.min(w - 1, radius);
    for (let k = 0; k <= initEnd; k++) {
      const v = src[row + k];
      while (tail > head && src[row + deque[tail - 1]] <= v) tail--;
      deque[tail++] = k;
    }
    for (let x = 0; x < w; x++) {
      const right = x + radius;
      if (right < w && right > initEnd) {
        const v = src[row + right];
        while (tail > head && src[row + deque[tail - 1]] <= v) tail--;
        deque[tail++] = right;
      }
      if (deque[head] < x - radius) head++;
      tmp[row + x] = src[row + deque[head]];
    }
  }

  for (let x = 0; x < w; x++) {
    let head = 0;
    let tail = 0;
    const initEnd = Math.min(h - 1, radius);
    for (let k = 0; k <= initEnd; k++) {
      const v = tmp[k * w + x];
      while (tail > head && tmp[deque[tail - 1] * w + x] <= v) tail--;
      deque[tail++] = k;
    }
    for (let y = 0; y < h; y++) {
      const right = y + radius;
      if (right < h && right > initEnd) {
        const v = tmp[right * w + x];
        while (tail > head && tmp[deque[tail - 1] * w + x] <= v) tail--;
        deque[tail++] = right;
      }
      if (deque[head] < y - radius) head++;
      dst[y * w + x] = tmp[deque[head] * w + x];
    }
  }

  return dst;
}

function fastSeparableBoxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const prefix = new Float64Array(Math.max(w, h) + 1);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    prefix[0] = 0;
    for (let x = 0; x < w; x++) prefix[x + 1] = prefix[x] + src[row + x];
    for (let x = 0; x < w; x++) {
      const x0 = x > radius ? x - radius : 0;
      const x1 = x + radius < w ? x + radius : w - 1;
      tmp[row + x] = (prefix[x1 + 1] - prefix[x0]) / (x1 - x0 + 1);
    }
  }

  for (let x = 0; x < w; x++) {
    prefix[0] = 0;
    for (let y = 0; y < h; y++) prefix[y + 1] = prefix[y] + tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      const y0 = y > radius ? y - radius : 0;
      const y1 = y + radius < h ? y + radius : h - 1;
      dst[y * w + x] = (prefix[y1 + 1] - prefix[y0]) / (y1 - y0 + 1);
    }
  }

  return dst;
}

/**
 * Retinex Illumination Flattening:
 * Meratakan bayangan tangan, sudut gelap (vignette), dan lampu kuning ruangan
 * secara mulus tanpa memutus huruf tipis dan tanpa menimbulkan halo di sekitar stempel.
 */
function applyShadowRemoval(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number
): void {
  if (strength <= 0) return;

  const scale = Math.min(1, 200 / Math.max(w, h));
  const pw = Math.max(40, Math.round(w * scale));
  const ph = Math.max(40, Math.round(h * scale));

  const pLum = new Float32Array(pw * ph);
  const stepX = w / pw;
  const stepY = h / ph;

  let wbSumR = 0;
  let wbSumG = 0;
  let wbSumB = 0;
  let wbCount = 0;

  for (let py = 0; py < ph; py++) {
    const sy0 = Math.min(h - 1, Math.floor(py * stepY));
    const sy1 = Math.min(h - 1, Math.max(sy0, Math.floor((py + 1) * stepY) - 1));
    const syStep = Math.max(1, ((sy1 - sy0) >> 1) || 1);

    for (let px = 0; px < pw; px++) {
      const sx0 = Math.min(w - 1, Math.floor(px * stepX));
      const sx1 = Math.min(w - 1, Math.max(sx0, Math.floor((px + 1) * stepX) - 1));
      const sxStep = Math.max(1, ((sx1 - sx0) >> 1) || 1);

      let bestScore = -1;
      let bestR = 255;
      let bestG = 255;
      let bestB = 255;

      for (let sy = sy0; sy <= sy1; sy += syStep) {
        const rowOff = sy * w;
        for (let sx = sx0; sx <= sx1; sx += sxStep) {
          const o = (rowOff + sx) << 2;
          const r = rgba[o];
          const g = rgba[o + 1];
          const b = rgba[o + 2];
          // min(R,G,B) tinggi hanya pada kertas putih/netral; rendah pada stempel/logo/tinta
          const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
          const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
          const score = minC - (maxC - minC) * 0.4;
          if (score > bestScore) {
            bestScore = score;
            bestR = r;
            bestG = g;
            bestB = b;
          }
        }
      }

      const cellLum = 0.299 * bestR + 0.587 * bestG + 0.114 * bestB;
      pLum[py * pw + px] = cellLum;

      const chroma = Math.max(bestR, bestG, bestB) - Math.min(bestR, bestG, bestB);
      if (cellLum > 105 && chroma < 50) {
        wbSumR += bestR;
        wbSumG += bestG;
        wbSumB += bestB;
        wbCount++;
      }
    }
  }

  // White balance netral global agar kertas kekuningan jadi putih murni tanpa halo lokal
  let wbGainR = 1;
  let wbGainG = 1;
  let wbGainB = 1;
  if (wbCount > 10) {
    const avgR = wbSumR / wbCount;
    const avgG = wbSumG / wbCount;
    const avgB = wbSumB / wbCount;
    const avgLum = Math.max(80, 0.299 * avgR + 0.587 * avgG + 0.114 * avgB);
    wbGainR = Math.max(0.84, Math.min(1.26, avgLum / Math.max(60, avgR)));
    wbGainG = Math.max(0.84, Math.min(1.26, avgLum / Math.max(60, avgG)));
    wbGainB = Math.max(0.84, Math.min(1.26, avgLum / Math.max(60, avgB)));
  }

  // Radius optimal (~5.5%) + 3-pass box blur (aproksimasi Gaussian halus) agar bayangan sudut rata sempurna
  const maxRadius = Math.max(4, Math.round(Math.max(pw, ph) * 0.055));
  const blurRadius = Math.max(3, Math.round(maxRadius * 0.85));

  const closed = fastSeparableMaxFilter(pLum, pw, ph, maxRadius);
  const bgLum = fastSeparableBoxBlur(
    fastSeparableBoxBlur(fastSeparableBoxBlur(closed, pw, ph, blurRadius), pw, ph, blurRadius),
    pw,
    ph,
    blurRadius
  );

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
    let idx = (y * w) << 2;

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

      const localBg = Math.max(
        68,
        bgLum[row0 + px0] * w00 + bgLum[row0 + px1] * w10 + bgLum[row1 + px0] * w01 + bgLum[row1 + px1] * w11
      );
      // Slight 1.03 headroom mengangkat kertas di area bayangan mulus ke ~255
      const gain = 262 / localBg;

      const sR = rgba[idx];
      const sG = rgba[idx + 1];
      const sB = rgba[idx + 2];

      const nR = Math.min(255, sR * wbGainR * gain);
      const nG = Math.min(255, sG * wbGainG * gain);
      const nB = Math.min(255, sB * wbGainB * gain);

      rgba[idx] = clampByte(sR * invStrength + nR * strength + 0.5);
      rgba[idx + 1] = clampByte(sG * invStrength + nG * strength + 0.5);
      rgba[idx + 2] = clampByte(sB * invStrength + nB * strength + 0.5);
      idx += 4;
    }
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// 5. PRESET FILTERS v3 (Huruf Tipis Utuh, Tajam Natural Ala CamScanner)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Unsharp Mask halus (Gaussian 3x3, bebas ringing/kotak-kotak JPEG).
 * Mengabaikan latar kertas putih murni (>246) agar nol bintik noise.
 */
function applyCleanUnsharpMask(rgba: Uint8ClampedArray, w: number, h: number, amount: number): void {
  if (amount <= 0 || w < 3 || h < 3) return;
  const copy = new Uint8ClampedArray(rgba);
  const stride = w << 2;

  for (let y = 1; y < h - 1; y++) {
    const rowBase = y * stride;
    for (let x = 1; x < w - 1; x++) {
      const i = rowBase + (x << 2);
      const r0 = copy[i];
      const g0 = copy[i + 1];
      const b0 = copy[i + 2];
      if (r0 > 246 && g0 > 246 && b0 > 246) continue;

      // 3x3 Gaussian blur kernel [1,2,1; 2,4,2; 1,2,1] / 16
      const blurR =
        (copy[i - stride - 4] + 2 * copy[i - stride] + copy[i - stride + 4] +
          2 * copy[i - 4] + 4 * r0 + 2 * copy[i + 4] +
          copy[i + stride - 4] + 2 * copy[i + stride] + copy[i + stride + 4]) * 0.0625;
      const blurG =
        (copy[i - stride - 3] + 2 * copy[i - stride + 1] + copy[i - stride + 5] +
          2 * copy[i - 3] + 4 * g0 + 2 * copy[i + 5] +
          copy[i + stride - 3] + 2 * copy[i + stride + 1] + copy[i + stride + 5]) * 0.0625;
      const blurB =
        (copy[i - stride - 2] + 2 * copy[i - stride + 2] + copy[i - stride + 6] +
          2 * copy[i - 2] + 4 * b0 + 2 * copy[i + 6] +
          copy[i + stride - 2] + 2 * copy[i + stride + 2] + copy[i + stride + 6]) * 0.0625;

      const dR = r0 - blurR;
      const dG = g0 - blurG;
      const dB = b0 - blurB;
      if (Math.abs(dR) > 3 || Math.abs(dG) > 3 || Math.abs(dB) > 3) {
        rgba[i] = clampByte(r0 + dR * amount + 0.5);
        rgba[i + 1] = clampByte(g0 + dG * amount + 0.5);
        rgba[i + 2] = clampByte(b0 + dB * amount + 0.5);
      }
    }
  }
}

/**
 * MAGIC COLOR v3 (True CamScanner Tone Curve — Menjaga Huruf Tipis & Tabel Warna Utuh!):
 * - TIDAK ada hard threshold yang menghapus anti-aliasing huruf tipis ("Director", alamat 8pt)
 *   atau melubangi warna pastel header tabel.
 * - Menggunakan kurva kontinu lembut (blackPoint=22, whitePoint=238, gamma=1.18) sehingga:
 *   1. Latar kertas pasca shadow-removal (>=238) bersih 100% putih #FFFFFF.
 *   2. Huruf tipis & teks kecil tetap utuh, halus, dan hitam pekat tanpa putus-putus.
 *   3. Kop surat berwarna, logo, header tabel hijau muda, stempel & TTD tetap rata & hidup.
 */
function applyMagicColor(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 1.0);
  }

  // Kurva tone kontinu lembut — nol pemotongan kasar pada mid-tones / huruf tipis!
  const blackPt = 20;
  const whitePt = 238;
  const invSpan = 1 / (whitePt - blackPt);
  const toneLut = new Uint8Array(256);

  for (let v = 0; v < 256; v++) {
    if (v <= blackPt) {
      toneLut[v] = 0;
    } else if (v >= whitePt) {
      toneLut[v] = 255;
    } else {
      const t = (v - blackPt) * invSpan;
      // Gamma ringan 1.18 memperpekat tinta tanpa memakan stroke tipis anti-aliased!
      const mapped = Math.pow(t, 1.18);
      toneLut[v] = clampByte(mapped * 255 + 0.5);
    }
  }

  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    let r = toneLut[rgba[o]];
    let g = toneLut[rgba[o + 1]];
    let b = toneLut[rgba[o + 2]];

    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const chroma = maxC - minC;

    if (chroma > 14) {
      // Perkuat saturasi alami (stempel, tanda tangan biru, kop surat & tabel hijau)
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = chroma > 32 ? 1.24 : 1.15;
      r = clampByte(lum + (r - lum) * sat + 0.5);
      g = clampByte(lum + (g - lum) * sat + 0.5);
      b = clampByte(lum + (b - lum) * sat + 0.5);
    } else if (minC > 240) {
      // Kertas putih netral sangat terang -> putih bersih murni
      r = 255;
      g = 255;
      b = 255;
    }

    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
  }

  // Penajaman Gaussian halus (0.55) -> huruf kecil tajam tanpa ringing/bercak JPEG
  applyCleanUnsharpMask(rgba, w, h, 0.55);
}

/**
 * B&W TAJAM v3 (Adaptive Integral Image + Anti-Aliasing Halus agar huruf kecil tetap utuh).
 */
function applySharpBW(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 1.0);
  }

  const n = w * h;
  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    gray[i] = (0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2] + 0.5) | 0;
  }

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

  const radius = Math.max(12, Math.min(34, Math.round(Math.min(w, h) * 0.022)));
  // Ramp sedikit lebih lebar (12) menjaga tepi huruf tipis tetap mulus seperti cetak laser
  const rampHalf = 12;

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
      if (localMean > 224 && localMean - pix < 16) {
        outVal = 255;
      } else {
        const thresh = Math.max(60, Math.min(228, localMean * 0.87));
        if (pix <= thresh - rampHalf) {
          outVal = 0;
        } else if (pix >= thresh + rampHalf) {
          outVal = 255;
        } else {
          outVal = clampByte(((pix - (thresh - rampHalf)) / (rampHalf * 2)) * 255 + 0.5);
        }
      }

      const o = (y * w + x) << 2;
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
  const high = 238;
  const invSpan = 1 / (high - low);

  for (let i = 0; i < n; i++) {
    const o = i << 2;
    const lum = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
    let val: number;
    if (lum <= low) val = 0;
    else if (lum >= high) val = 255;
    else {
      const t = (lum - low) * invSpan;
      val = clampByte(Math.pow(t, 1.15) * 255 + 0.5);
    }
    rgba[o] = val;
    rgba[o + 1] = val;
    rgba[o + 2] = val;
  }

  applyCleanUnsharpMask(rgba, w, h, 0.5);
}

function applyLighten(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 0.65);
  }
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const g = Math.pow(v / 255, 0.85) * 255;
    const c = (g - 128) * 1.1 + 132;
    lut[v] = clampByte(c + 0.5);
  }
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    rgba[o] = lut[rgba[o]];
    rgba[o + 1] = lut[rgba[o + 1]];
    rgba[o + 2] = lut[rgba[o + 2]];
  }
  applyCleanUnsharpMask(rgba, w, h, 0.35);
}

function applyBrightnessContrast(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  brightness: number,
  contrast: number
): void {
  if (brightness === 0 && contrast === 0) return;

  const bOffset = (brightness / 50) * 65;
  const cFactor = contrast >= 0 ? 1 + (contrast / 50) * 0.9 : 1 + (contrast / 50) * 0.65;

  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = clampByte((v - 128) * cFactor + 128 + bOffset + 0.5);
  }

  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    rgba[o] = lut[rgba[o]];
    rgba[o + 1] = lut[rgba[o + 1]];
    rgba[o + 2] = lut[rgba[o + 2]];
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// 6. ENHANCEMENT-ONLY & FULL PIPELINE
// ──────────────────────────────────────────────────────────────────────────────

export function enhanceWarpedDocumentInPlace(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  options: EnhanceOnlyOptions
): void {
  switch (options.filter) {
    case 'magic':
      applyMagicColor(rgba, w, h, options.shadowRemoval);
      break;
    case 'bw':
      applySharpBW(rgba, w, h, options.shadowRemoval);
      break;
    case 'grayscale':
      applyGrayscale(rgba, w, h, options.shadowRemoval);
      break;
    case 'lighten':
      applyLighten(rgba, w, h, options.shadowRemoval);
      break;
    case 'original':
    default:
      if (options.shadowRemoval) {
        applyShadowRemoval(rgba, w, h, 0.35);
      }
      break;
  }

  applyBrightnessContrast(rgba, w, h, options.brightness, options.contrast);
}

export function processDocumentPipeline(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  options: ProcessDocumentOptions
): ProcessedImageResult {
  const oriented = warpAndRotateDocument(
    srcRgba,
    srcW,
    srcH,
    options.corners,
    options.rotation,
    options.maxDimension
  );

  enhanceWarpedDocumentInPlace(oriented.rgba, oriented.width, oriented.height, {
    filter: options.filter,
    brightness: options.brightness,
    contrast: options.contrast,
    shadowRemoval: options.shadowRemoval,
  });

  return oriented;
}
