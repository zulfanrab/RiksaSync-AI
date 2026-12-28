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
  if (peri < Math.min(w, h) * 0.8) return out;

  for (const frac of [0.018, 0.028, 0.04, 0.055, 0.075, 0.1]) {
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
// 2. AUTO-CROP DOCUMENT CORNER DETECTION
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

  const target = Math.floor(nonZeroCount * 0.82);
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
            if (rowMaxX[ry] !== rowMinX[ry]) extremePts.push({ x: rowMaxX[ry], y: ry });
          }
        }
        const hull = convexHull(extremePts);
        const quads = hullToQuadCandidates(hull, w, h);
        for (const q of quads) candidates.push(q);
      }
    }
  }

  // Otsu bright-paper segmentation fallback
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

  const imgArea = w * h;
  let bestQuad: QuadCorners | null = null;
  let bestScore = 0;

  for (const q of candidates) {
    if (!isConvexValidQuad(q)) continue;
    const areaRatio = quadArea(q) / imgArea;
    if (areaRatio < 0.12 || areaRatio > 0.96) continue;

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

    const areaWeight = Math.sqrt(areaRatio);
    const score = avgSupport * 0.62 + areaWeight * 0.38;

    if (score > bestScore) {
      bestScore = score;
      bestQuad = q;
    }
  }

  if (!bestQuad || bestScore < 0.36) {
    return { corners: DEFAULT_INSET_CORNERS, detected: false, confidence: bestScore };
  }

  return {
    corners: [
      { x: clamp01(bestQuad[0].x / w), y: clamp01(bestQuad[0].y / h) },
      { x: clamp01(bestQuad[1].x / w), y: clamp01(bestQuad[1].y / h) },
      { x: clamp01(bestQuad[2].x / w), y: clamp01(bestQuad[2].y / h) },
      { x: clamp01(bestQuad[3].x / w), y: clamp01(bestQuad[3].y / h) },
    ],
    detected: true,
    confidence: Math.min(1, bestScore),
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// 3. PERSPECTIVE WARP & ROTATION (Dapat di-cache terpisah di Web Worker!)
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
// 4. FAST O(N) ILLUMINATION ESTIMATION & SHADOW REMOVAL (CAMSCANNER-GRADE)
// ──────────────────────────────────────────────────────────────────────────────

/** O(N) sliding-window max filter via monotonic deque */
function fastSeparableMaxFilter(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const deque = new Int32Array(Math.max(w, h) + 2);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let head = 0;
    let tail = 0;
    // Prime first radius elements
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

  // Vertical pass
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

/** O(N) prefix-sum separable box blur */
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
 * Menghilangkan bayangan tangan/lampu redup & white-balance kertas secara presisi
 * TANPA halo warna di sekitar stempel merah/biru atau tanda tangan.
 * - Menggunakan kanal akromatik min(R,G,B) agar piksel stempel/TTD berwarna tidak pernah
 *   dianggap sebagai latar kertas oleh max-filter.
 * - Koreksi temperatur lampu (kuning/redup) dilakukan secara seragam via white-balance
 *   piksel kertas netral, sementara peta bayangan lokal diproses secara skalar halus.
 */
function applyShadowRemoval(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number
): void {
  if (strength <= 0) return;

  const scale = Math.min(1, 220 / Math.max(w, h));
  const pw = Math.max(40, Math.round(w * scale));
  const ph = Math.max(40, Math.round(h * scale));

  const pLum = new Float32Array(pw * ph);
  const stepX = w / pw;
  const stepY = h / ph;

  // Akumulasi warna kertas netral terbaik untuk estimasi white-balance lampu ruangan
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

      let bestAchromatic = -1;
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
          // min(R,G,B) selalu tinggi pada kertas putih/krem, dan sangat rendah pada stempel/TTD/teks!
          const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
          const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
          const score = minC - (maxC - minC) * 0.35;
          if (score > bestAchromatic) {
            bestAchromatic = score;
            bestR = r;
            bestG = g;
            bestB = b;
          }
        }
      }

      const cellLum = 0.299 * bestR + 0.587 * bestG + 0.114 * bestB;
      pLum[py * pw + px] = cellLum;

      const chroma = Math.max(bestR, bestG, bestB) - Math.min(bestR, bestG, bestB);
      if (cellLum > 110 && chroma < 48) {
        wbSumR += bestR;
        wbSumG += bestG;
        wbSumB += bestB;
        wbCount++;
      }
    }
  }

  // Rasio white-balance global (mengubah kertas kuning lampu menjadi putih netral tanpa halo lokal)
  let wbGainR = 1;
  let wbGainG = 1;
  let wbGainB = 1;
  if (wbCount > 10) {
    const avgR = wbSumR / wbCount;
    const avgG = wbSumG / wbCount;
    const avgB = wbSumB / wbCount;
    const avgLum = Math.max(80, 0.299 * avgR + 0.587 * avgG + 0.114 * avgB);
    wbGainR = Math.max(0.82, Math.min(1.28, avgLum / Math.max(60, avgR)));
    wbGainG = Math.max(0.82, Math.min(1.28, avgLum / Math.max(60, avgG)));
    wbGainB = Math.max(0.82, Math.min(1.28, avgLum / Math.max(60, avgB)));
  }

  const maxRadius = Math.max(5, Math.round(Math.max(pw, ph) * 0.068));
  const blurRadius = Math.max(3, Math.round(maxRadius * 0.72));

  const bgLum = fastSeparableBoxBlur(
    fastSeparableBoxBlur(fastSeparableMaxFilter(pLum, pw, ph, maxRadius), pw, ph, blurRadius),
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
        72,
        bgLum[row0 + px0] * w00 + bgLum[row0 + px1] * w10 + bgLum[row1 + px0] * w01 + bgLum[row1 + px1] * w11
      );
      const gain = 255 / localBg;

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
// 5. CAMSCANNER-GRADE PRESET FILTERS
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Penajaman 5-tap selektif yang sangat cepat: melewati piksel kertas putih murni (>248)
 * sehingga teks jadi super tajam TANPA memunculkan bintik noise pada latar kertas.
 */
function applySelectiveSharpen(rgba: Uint8ClampedArray, w: number, h: number, amount: number): void {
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
      // Lewati area latar kertas putih murni (hemat ~75% CPU & nol noise kertas!)
      if (r0 > 248 && g0 > 248 && b0 > 248) continue;

      const avgR = (copy[i - stride] + copy[i + stride] + copy[i - 4] + copy[i + 4]) * 0.25;
      const avgG = (copy[i - stride + 1] + copy[i + stride + 1] + copy[i - 3] + copy[i + 5]) * 0.25;
      const avgB = (copy[i - stride + 2] + copy[i + stride + 2] + copy[i - 2] + copy[i + 6]) * 0.25;

      const dR = r0 - avgR;
      const dG = g0 - avgG;
      const dB = b0 - avgB;
      if (Math.abs(dR) > 3 || Math.abs(dG) > 3 || Math.abs(dB) > 3) {
        rgba[i] = clampByte(r0 + dR * amount + 0.5);
        rgba[i + 1] = clampByte(g0 + dG * amount + 0.5);
        rgba[i + 2] = clampByte(b0 + dB * amount + 0.5);
      }
    }
  }
}

/**
 * MAGIC COLOR v2 (Ala CamScanner):
 * 1. Illumination division menghilangkan bayangan & warna kuning/redup ruangan.
 * 2. Latar kertas bersih otomatis ditarik ke putih murni RGB(255,255,255).
 * 3. Teks & garis netral dipertegas jauh lebih hitam pekat (tidak abu-abu pudar).
 * 4. Stempel merah/biru/ungu, logo, dan tanda tangan pena diperkuat warna & kecerahannya.
 * 5. Selective sharpening mempertajam tepi huruf kecil tanpa noise pada kertas.
 */
function applyMagicColor(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 1.0);
  }

  // Hitung distribusi luminansi untuk auto white-point & black-point adaptif
  const n = w * h;
  const hist = new Uint32Array(256);
  const strideStep = n > 200000 ? 4 : 1;
  let sampled = 0;
  for (let i = 0; i < n; i += strideStep) {
    const o = i << 2;
    const lum = (0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]) | 0;
    hist[lum]++;
    sampled++;
  }

  // Cari persentil 85% (warna latar kertas) & 3% (tinta gelap)
  let acc = 0;
  let paperP85 = 235;
  let inkP03 = 38;
  let foundLow = false;
  const lowTarget = Math.max(1, (sampled * 0.025) | 0);
  const highTarget = (sampled * 0.72) | 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (!foundLow && acc >= lowTarget) {
      inkP03 = v;
      foundLow = true;
    }
    if (acc >= highTarget) {
      paperP85 = v;
      break;
    }
  }

  // Target white cutoff agresif agar latar kertas benar-benar putih bersih #FFFFFF
  const whiteCut = Math.max(196, Math.min(228, paperP85 - 10));
  const blackCut = Math.max(24, Math.min(82, inkP03 + 18));
  const span = Math.max(40, whiteCut - blackCut);

  // LUT kurva tinta tajam untuk piksel netral (teks & garis)
  const inkLut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    if (v <= blackCut) {
      inkLut[v] = 0;
    } else if (v >= whiteCut) {
      inkLut[v] = 255;
    } else {
      const t = (v - blackCut) / span;
      // Kurva kontras CamScanner: tinta gelap (<0.55) ditarik pekat, latar terang (>0.78) cepat naik ke putih
      const s = t * t * (3 - 2 * t);
      const crisp = t < 0.62 ? Math.pow(s, 1.32) : s;
      inkLut[v] = clampByte(crisp * 255 + 0.5);
    }
  }

  // LUT lebih lembut untuk piksel berwarna (stempel, tanda tangan biru, kop warna) agar tidak gosong/hilang
  const colorLut = new Uint8Array(256);
  const colorBlack = Math.max(14, blackCut - 16);
  const colorSpan = Math.max(50, whiteCut - colorBlack);
  for (let v = 0; v < 256; v++) {
    if (v <= colorBlack) colorLut[v] = 0;
    else if (v >= whiteCut) colorLut[v] = 255;
    else {
      const t = (v - colorBlack) / colorSpan;
      colorLut[v] = clampByte(Math.pow(t, 1.12) * 255 + 0.5);
    }
  }

  for (let i = 0; i < n; i++) {
    const o = i << 2;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];

    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const chroma = maxC - minC;

    if (chroma > 20) {
      // Area berwarna (stempel, TTD pena biru, logo berwarna)
      let cr = colorLut[r];
      let cg = colorLut[g];
      let cb = colorLut[b];
      const lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;
      // Boost saturasi kuat ala CamScanner Magic Color
      const sat = chroma > 35 ? 1.48 : 1.32;
      rgba[o] = clampByte(lum + (cr - lum) * sat + 0.5);
      rgba[o + 1] = clampByte(lum + (cg - lum) * sat + 0.5);
      rgba[o + 2] = clampByte(lum + (cb - lum) * sat + 0.5);
    } else if (minC >= whiteCut - 6) {
      // Kertas polos netral -> putih murni #FFFFFF (menghilangkan tint kuning/abu)
      rgba[o] = 255;
      rgba[o + 1] = 255;
      rgba[o + 2] = 255;
    } else {
      // Teks & garis netral -> hitam tegas & tajam
      const nr = inkLut[r];
      const ng = inkLut[g];
      const nb = inkLut[b];
      // Sedikit desaturasi pada area abu-abu dekat teks agar tidak muncul warna pelangi kromatik lensa HP
      const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      rgba[o] = clampByte(lum + (nr - lum) * 0.45 + 0.5);
      rgba[o + 1] = clampByte(lum + (ng - lum) * 0.45 + 0.5);
      rgba[o + 2] = clampByte(lum + (nb - lum) * 0.45 + 0.5);
    }
  }

  applySelectiveSharpen(rgba, w, h, 0.85);
}

/**
 * B&W TAJAM v2 (Adaptive Integral Image + Anti-Aliased Crisp Ink).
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

  const radius = Math.max(12, Math.min(34, Math.round(Math.min(w, h) * 0.024)));
  const rampHalf = 7;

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
      if (localMean > 218 && localMean - pix < 16) {
        outVal = 255;
      } else {
        const thresh = Math.max(64, Math.min(226, localMean * 0.89));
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
  const low = 28;
  const high = 224;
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

  applySelectiveSharpen(rgba, w, h, 0.7);
}

function applyLighten(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 0.65);
  }
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const g = Math.pow(v / 255, 0.8) * 255;
    const c = (g - 128) * 1.14 + 134;
    lut[v] = clampByte(c + 0.5);
  }
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    rgba[o] = lut[rgba[o]];
    rgba[o + 1] = lut[rgba[o + 1]];
    rgba[o + 2] = lut[rgba[o + 2]];
  }
  applySelectiveSharpen(rgba, w, h, 0.45);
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
  const cFactor = contrast >= 0 ? 1 + (contrast / 50) * 0.95 : 1 + (contrast / 50) * 0.65;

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

/**
 * Menerapkan filter + shadow removal + brightness/contrast pada buffer yang sudah di-warp.
 * Memungkinkan pergantian filter ~25-45ms tanpa mengulang warp perspektif!
 */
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
