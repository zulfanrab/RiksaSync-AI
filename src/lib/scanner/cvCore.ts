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

interface HoughLine {
  rho: number;
  theta: number;
  cosT: number;
  sinT: number;
  votes: number;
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

function getQuadAngleStats(q: QuadCorners): { valid: boolean; rectangularity: number } {
  let sign = 0;
  let maxDeviation = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const vx = c.x - b.x;
    const vy = c.y - b.y;
    const cross = ux * vy - uy * vx;
    if (Math.abs(cross) < 1e-4) return { valid: false, rectangularity: 0 };
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return { valid: false, rectangularity: 0 };

    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (lu < 16 || lv < 16) return { valid: false, rectangularity: 0 };
    const dot = (-ux * vx + -uy * vy) / (lu * lv);
    const deg = (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
    if (deg < 52 || deg > 128) return { valid: false, rectangularity: 0 };
    const dev = Math.abs(90 - deg);
    if (dev > maxDeviation) maxDeviation = dev;
  }
  return { valid: true, rectangularity: Math.max(0, 1 - maxDeviation / 38) };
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

function intersectHoughLines(l1: HoughLine, l2: HoughLine): Pt | null {
  const det = l1.cosT * l2.sinT - l2.cosT * l1.sinT;
  if (Math.abs(det) < 0.25) return null; // hindari garis hampir sejajar
  const x = (l2.sinT * l1.rho - l1.sinT * l2.rho) / det;
  const y = (l1.cosT * l2.rho - l2.cosT * l1.rho) / det;
  return { x, y };
}

function hullToQuadCandidates(hull: Pt[], w: number, h: number): QuadCorners[] {
  const out: QuadCorners[] = [];
  if (hull.length < 4) return out;
  const peri = polygonPerimeter(hull);
  if (peri < Math.min(w, h) * 0.75) return out;

  for (const frac of [0.018, 0.03, 0.045, 0.065, 0.09]) {
    const poly = approxClosedPolygon(hull, peri * frac);
    if (poly.length === 4) {
      out.push(orderQuadCorners(poly));
      break;
    }
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────────────────
// 2. AUTO-CROP v4: HOUGH-LINE QUADRILATERAL DETECTOR + CONTINUITY SCORING
//    (Memisahkan kertas terdepan meskipun menumpuk di atas kertas putih lain!)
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

function blur3x3Channel(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x2 = x + 1 < w ? x + 1 : w - 1;
      tmp[row + x] = (src[row + x0] + 2 * src[row + x] + src[row + x2]) * 0.25;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = (y > 0 ? y - 1 : 0) * w;
    const y1 = y * w;
    const y2 = (y + 1 < h ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      dst[y1 + x] = (tmp[y0 + x] + 2 * tmp[y1 + x] + tmp[y2 + x]) * 0.25;
    }
  }
  return dst;
}

/**
 * Hough Line Transform terarah berkecepatan tinggi (resolusi 1.5° x 2px, ~4x lebih ringan di CPU Android):
 * setiap piksel tepi hanya vote di ±1 bin sekitar arah normal gradiennya, lalu garis dibagi ke
 * 4 sisi (Atas/Bawah/Kiri/Kanan) sehingga pencarian kandidat quad berjalan dalam hitungan milidetik.
 */
function detectHoughQuadCandidates(
  edges: Uint8Array,
  nmsMask: Uint8Array,
  gxArr: Float32Array,
  gyArr: Float32Array,
  mag: Float32Array,
  creaseThresh: number,
  w: number,
  h: number
): QuadCorners[] {
  const diag = Math.ceil(Math.hypot(w, h));
  const rhoStep = Math.max(1, Math.round(Math.max(w, h) / 240));
  const rhoHalf = Math.ceil(diag / rhoStep);
  const rhoBins = rhoHalf * 2 + 1;
  const thetaStepDeg = 1.5;
  const thetaBins = Math.round(180 / thetaStepDeg); // 120 bin (resolusi 1.5°)
  const acc = new Float32Array(thetaBins * rhoBins);

  const cosTable = new Float32Array(thetaBins);
  const sinTable = new Float32Array(thetaBins);
  for (let t = 0; t < thetaBins; t++) {
    const rad = (t * thetaStepDeg * Math.PI) / 180;
    cosTable[t] = Math.cos(rad);
    sinTable[t] = Math.sin(rad);
  }

  const invThetaStep = 1 / thetaStepDeg;
  const invRhoStep = 1 / rhoStep;
  const radToDeg = 180 / Math.PI;

  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const idx = row + x;
      let weight = 0;
      if (edges[idx] === 2) {
        weight = 1.0 + Math.min(2.0, mag[idx] / 100);
      } else if (nmsMask[idx] && mag[idx] >= creaseThresh) {
        weight = 0.8;
      } else {
        continue;
      }

      let deg = Math.atan2(gyArr[idx], gxArr[idx]) * radToDeg;
      if (deg < 0) deg += 180;
      if (deg >= 180) deg -= 180;
      const tCenter = Math.round(deg * invThetaStep) % thetaBins;

      for (let dt = -1; dt <= 1; dt++) {
        let tb = tCenter + dt;
        if (tb < 0) tb += thetaBins;
        else if (tb >= thetaBins) tb -= thetaBins;
        const rBin = Math.round((x * cosTable[tb] + y * sinTable[tb]) * invRhoStep) + rhoHalf;
        if (rBin >= 0 && rBin < rhoBins) {
          acc[tb * rhoBins + rBin] += dt === 0 ? weight : weight * 0.52;
        }
      }
    }
  }

  // Non-maximum suppression cepat di ruang Hough
  const rawLines: HoughLine[] = [];
  const minVotes = Math.min(w, h) * 0.14;

  for (let t = 0; t < thetaBins; t++) {
    const base = t * rhoBins;
    for (let r = 2; r < rhoBins - 2; r++) {
      const v = acc[base + r];
      if (v < minVotes) continue;
      let isMax = true;
      for (let dt = -2; dt <= 2 && isMax; dt++) {
        const nt = (t + dt + thetaBins) % thetaBins;
        const nBase = nt * rhoBins;
        for (let dr = -2; dr <= 2; dr++) {
          if (dt === 0 && dr === 0) continue;
          const nr = r + dr;
          if (nr >= 0 && nr < rhoBins && acc[nBase + nr] > v) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) {
        rawLines.push({
          rho: (r - rhoHalf) * rhoStep,
          theta: (t * thetaStepDeg * Math.PI) / 180,
          cosT: cosTable[t],
          sinT: sinTable[t],
          votes: v,
        });
      }
    }
  }

  rawLines.sort((a, b) => b.votes - a.votes);

  const minDist = Math.min(w, h) * 0.04;
  const distinctLines: HoughLine[] = [];
  for (const line of rawLines) {
    let dup = false;
    for (const kept of distinctLines) {
      let dAngle = Math.abs(line.theta - kept.theta);
      if (dAngle > Math.PI * 0.5) dAngle = Math.PI - dAngle;
      if (dAngle < (10 * Math.PI) / 180) {
        const midX = w * 0.5;
        const midY = h * 0.5;
        const dist1 = midX * line.cosT + midY * line.sinT - line.rho;
        const dist2 = midX * kept.cosT + midY * kept.sinT - kept.rho;
        const sameDir = line.cosT * kept.cosT + line.sinT * kept.sinT >= 0;
        const sep = sameDir ? Math.abs(dist1 - dist2) : Math.abs(dist1 + dist2);
        if (sep < minDist) {
          dup = true;
          break;
        }
      }
    }
    if (!dup) {
      distinctLines.push(line);
      if (distinctLines.length >= 28) break;
    }
  }

  // Bagi langsung ke 4 sisi kertas (Atas/Bawah/Kiri/Kanan) agar tepi atas tipis tidak kalah slot dari garis bawah/tengah!
  const upperH: HoughLine[] = [];
  const lowerH: HoughLine[] = [];
  const leftV: HoughLine[] = [];
  const rightV: HoughLine[] = [];

  for (const l of distinctLines) {
    const deg = l.theta * radToDeg;
    if (deg >= 52 && deg <= 128) {
      const yMid = (l.rho - w * 0.5 * l.cosT) / (Math.abs(l.sinT) > 0.1 ? l.sinT : 1);
      if (yMid <= h * 0.52 && upperH.length < 6) upperH.push(l);
      if (yMid >= h * 0.48 && lowerH.length < 6) lowerH.push(l);
    } else if (deg <= 38 || deg >= 142) {
      const xMid = (l.rho - h * 0.5 * l.sinT) / (Math.abs(l.cosT) > 0.1 ? l.cosT : 1);
      if (xMid <= w * 0.52 && leftV.length < 6) leftV.push(l);
      if (xMid >= w * 0.48 && rightV.length < 6) rightV.push(l);
    }
  }

  const quads: QuadCorners[] = [];
  for (let i = 0; i < upperH.length; i++) {
    const hTop = upperH[i];
    const y1 = (hTop.rho - w * 0.5 * hTop.cosT) / (Math.abs(hTop.sinT) > 0.1 ? hTop.sinT : 1);
    for (let j = 0; j < lowerH.length; j++) {
      const hBot = lowerH[j];
      const y2 = (hBot.rho - w * 0.5 * hBot.cosT) / (Math.abs(hBot.sinT) > 0.1 ? hBot.sinT : 1);
      if (y2 - y1 < h * 0.28) continue;

      for (let a = 0; a < leftV.length; a++) {
        const vLeft = leftV[a];
        const x1 = (vLeft.rho - h * 0.5 * vLeft.sinT) / (Math.abs(vLeft.cosT) > 0.1 ? vLeft.cosT : 1);
        for (let b = 0; b < rightV.length; b++) {
          const vRight = rightV[b];
          const x2 = (vRight.rho - h * 0.5 * vRight.sinT) / (Math.abs(vRight.cosT) > 0.1 ? vRight.cosT : 1);
          if (x2 - x1 < w * 0.28) continue;

          const p1 = intersectHoughLines(hTop, vLeft);
          const p2 = intersectHoughLines(hTop, vRight);
          const p3 = intersectHoughLines(hBot, vRight);
          const p4 = intersectHoughLines(hBot, vLeft);
          if (!p1 || !p2 || !p3 || !p4) continue;

          const pts = [p1, p2, p3, p4];
          let inBounds = true;
          for (const p of pts) {
            if (p.x < -w * 0.05 || p.x > w * 1.05 || p.y < -h * 0.05 || p.y > h * 1.05) {
              inBounds = false;
              break;
            }
          }
          if (!inBounds) continue;

          const clamped = pts.map((p) => ({
            x: Math.max(0, Math.min(w - 1, p.x)),
            y: Math.max(0, Math.min(h - 1, p.y)),
          }));
          quads.push(orderQuadCorners(clamped));
        }
      }
    }
  }

  return quads;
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
  const lumMap = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const o = i << 2;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    rRaw[i] = r;
    gRaw[i] = g;
    bRaw[i] = b;
    lumMap[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // Blur adaptif: 3x3 untuk live preview kecil (<=280px) agar lipatan tipis tidak buram, 5x5 untuk foto capture
  const useLightBlur = Math.max(w, h) <= 280;
  const rBlur = useLightBlur ? blur3x3Channel(rRaw, w, h) : blur5x5Channel(rRaw, w, h);
  const gBlur = useLightBlur ? blur3x3Channel(gRaw, w, h) : blur5x5Channel(gRaw, w, h);
  const bBlur = useLightBlur ? blur3x3Channel(bRaw, w, h) : blur5x5Channel(bRaw, w, h);

  const mag = new Float32Array(n);
  const gxArr = new Float32Array(n);
  const gyArr = new Float32Array(n);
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
      gxArr[idx] = bestGx;
      gyArr[idx] = bestGy;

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

  // Ambang Canny cukup peka (76%) agar garis tipis batas kertas di atas kertas lain ikut tertangkap!
  const target = Math.floor(nonZeroCount * 0.76);
  let acc = 0;
  let highThresh = 36;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= target) {
      highThresh = Math.max(18, Math.min(130, b * 4));
      break;
    }
  }
  const lowThresh = highThresh * 0.38;
  // Ambang khusus lipatan/bayangan tipis kertas-di-atas-kertas putih (terlindungi oleh oriented alignment >= 0.80)
  const creaseThresh = Math.max(12, Math.min(22, highThresh * 0.24));

  const edges = new Uint8Array(n);
  const nmsMask = new Uint8Array(n);
  const strongStack: number[] = [];

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const m = mag[idx];
      if (m < creaseThresh) continue;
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
        nmsMask[idx] = 1;
        if (m >= highThresh) {
          edges[idx] = 2;
          strongStack.push(idx);
        } else if (m >= lowThresh) {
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

  // Strategy A (Utama): Hough-Line Quadrilateral Detection (tahan kertas bertumpuk!)
  const candidates: QuadCorners[] = detectHoughQuadCandidates(
    edges,
    nmsMask,
    gxArr,
    gyArr,
    mag,
    creaseThresh,
    w,
    h
  );

  // Strategy B (Cadangan): Connected Edge Components Convex Hull (untuk sudut miring ekstrem)
  const binEdge = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      if (edges[i] === 2 || edges[i - 1] === 2 || edges[i + 1] === 2 || edges[i - w] === 2 || edges[i + w] === 2) {
        binEdge[i] = 1;
      }
    }
  }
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
      stack.length = 0;
      stack.push(startIdx);
      let count = 0;
      let minX = x, maxX = x, minY = y, maxY = y;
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

        const nbs = [cur - 1, cur + 1, cur - w, cur + w];
        for (let k = 0; k < 4; k++) {
          const nb = nbs[k];
          if (nb >= 0 && nb < n && binEdge[nb] && !visited[nb]) {
            visited[nb] = 1;
            stack.push(nb);
          }
        }
      }

      if (maxX - minX > w * 0.28 && maxY - minY > h * 0.28 && count > 70) {
        const pts: Pt[] = [];
        for (let ry = minY; ry <= maxY; ry++) {
          if (rowMaxX[ry] >= 0) {
            pts.push({ x: rowMinX[ry], y: ry });
            if (rowMaxX[ry] !== rowMinX[ry]) pts.push({ x: rowMaxX[ry], y: ry });
          }
        }
        const hull = convexHull(pts);
        for (const q of hullToQuadCandidates(hull, w, h)) candidates.push(q);
      }
    }
  }

  // Score every candidate quad with:
  // 1) Oriented edge support + gap penalty
  // 2) Paper-boundary contrast (membedakan tepi LUAR kertas vs garis cetak/kop surat di DALAM kertas!)
  // 3) Rectangularity & area
  const imgArea = w * h;
  let bestQuad: QuadCorners | null = null;
  let bestScore = 0;

  for (const q of candidates) {
    const angleStats = getQuadAngleStats(q);
    if (!angleStats.valid) continue;

    const areaRatio = quadArea(q) / imgArea;
    if (areaRatio < 0.16 || areaRatio > 0.96) continue;

    const topL = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
    const botL = Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y);
    const leftL = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y);
    const rightL = Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y);
    const avgW = (topL + botL) * 0.5;
    const avgH = (leftL + rightL) * 0.5;
    const aspect = avgW / Math.max(1, avgH);
    if (aspect < 0.42 || aspect > 2.3) continue;

    const oppSymW = Math.min(topL, botL) / Math.max(1, Math.max(topL, botL));
    const oppSymH = Math.min(leftL, rightL) / Math.max(1, Math.max(leftL, rightL));
    if (oppSymW < 0.65 || oppSymH < 0.65) continue;

    const cx = (q[0].x + q[1].x + q[2].x + q[3].x) * 0.25;
    const cy = (q[0].y + q[1].y + q[2].y + q[3].y) * 0.25;

    let sumSideSupport = 0;
    let minSideSupport = 1;
    let worstGapRatio = 0;
    let sumBoundaryScore = 0;
    let printedLinePenalty = 0;
    const samplesPerSide = 22;
    const probeDist = Math.max(3, Math.round(Math.min(w, h) * 0.024));
    const probeDist2 = Math.max(probeDist + 2, Math.round(probeDist * 1.9));
    const probeDist3 = Math.max(probeDist2 + 2, Math.round(probeDist * 2.9));
    const edgeSearchRadius = Math.max(2, Math.min(3, Math.round(Math.min(w, h) / 85)));

    // Helper: cek apakah sisi tegak lurus (prevSide / nextSide) MASIH berlanjut keluar melewati sudut a/b
    // Garis internal kop surat / tabel memotong kertas -> kedua tepi kiri & kanan kertas terus berlanjut keluar!
    const measureRayContinuation = (origin: Pt, fromPt: Pt, maxStepPx: number): number => {
      const rdx = origin.x - fromPt.x;
      const rdy = origin.y - fromPt.y;
      const rLen = Math.hypot(rdx, rdy);
      if (rLen < 12) return 0;
      const ux = rdx / rLen;
      const uy = rdy / rLen;
      const rnx = -uy;
      const rny = ux;
      let rayHits = 0;
      const steps = 6;
      for (let k = 1; k <= steps; k++) {
        const dist = (k / steps) * maxStepPx;
        const rx = origin.x + ux * dist;
        const ry = origin.y + uy * dist;
        if (rx < 2 || rx >= w - 2 || ry < 2 || ry >= h - 2) break;
        let found = false;
        for (let off = -edgeSearchRadius; off <= edgeSearchRadius; off++) {
          const sx = Math.round(rx + rnx * off);
          const sy = Math.round(ry + rny * off);
          if (sx >= 1 && sx < w - 1 && sy >= 1 && sy < h - 1) {
            const pIdx = sy * w + sx;
            const m = mag[pIdx];
            if (m >= creaseThresh) {
              const align = Math.abs(gxArr[pIdx] * rnx + gyArr[pIdx] * rny) / Math.max(1, m);
              if (align >= 0.78) {
                found = true;
                break;
              }
            }
          }
        }
        if (found) rayHits++;
      }
      return rayHits / steps;
    };

    for (let s = 0; s < 4; s++) {
      const a = q[s];
      const b = q[(s + 1) % 4];
      const prevCorner = q[(s + 3) % 4];
      const nextCorner = q[(s + 2) % 4];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 16) continue;
      // Normal mengarah ke DALAM quad (menuju centroid)
      let nx = -dy / len;
      let ny = dx / len;
      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5;
      if ((cx - midX) * nx + (cy - midY) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }

      let hits = 0;
      let curGap = 0;
      let maxGap = 0;
      let brightInsideCount = 0;
      let darkerOutsideCount = 0;
      let strongContrastCount = 0;
      let samePaperBothSidesCount = 0;

      for (let k = 1; k < samplesPerSide; k++) {
        const t = k / samplesPerSide;
        const px = a.x + dx * t;
        const py = a.y + dy * t;
        let hit = false;

        for (let off = -edgeSearchRadius; off <= edgeSearchRadius; off++) {
          const sx = Math.round(px + nx * off);
          const sy = Math.round(py + ny * off);
          if (sx >= 1 && sx < w - 1 && sy >= 1 && sy < h - 1) {
            const pIdx = sy * w + sx;
            const m = mag[pIdx];
            if (m >= creaseThresh) {
              const align = Math.abs(gxArr[pIdx] * nx + gyArr[pIdx] * ny) / Math.max(1, m);
              // Tepi kuat (>= lowThresh) cukup align 0.72; tepi tipis kertas-di-atas-kertas butuh align tajam >= 0.82
              const reqAlign = m >= lowThresh ? 0.72 : 0.82;
              if (align >= reqAlign) {
                hit = true;
                break;
              }
            }
          }
        }

        if (hit) {
          hits++;
          curGap = 0;
        } else {
          curGap++;
          if (curGap > maxGap) maxGap = curGap;
        }

        // Ambil nilai MAX kecerahan kertas di 3 kedalaman agar teks di atas garis kop surat tidak menipu jadi "latar gelap"!
        const sampleLum = (ox: number, oy: number) => {
          const cx0 = Math.max(0, Math.min(w - 1, Math.round(ox)));
          const cy0 = Math.max(0, Math.min(h - 1, Math.round(oy)));
          return lumMap[cy0 * w + cx0];
        };
        const inLum = Math.max(
          sampleLum(px + nx * probeDist, py + ny * probeDist),
          sampleLum(px + nx * probeDist2, py + ny * probeDist2)
        );
        const outLum1 = sampleLum(px - nx * probeDist, py - ny * probeDist);
        const outLum2 = sampleLum(px - nx * probeDist2, py - ny * probeDist2);
        const outLum3 = sampleLum(px - nx * probeDist3, py - ny * probeDist3);
        const outPaperLum = Math.max(outLum1, outLum2, outLum3);

        if (inLum > 125) brightInsideCount++;
        if (inLum - outPaperLum > 16) {
          darkerOutsideCount++;
          if (inLum - outPaperLum > 42) strongContrastCount++;
        } else if (Math.abs(inLum - outPaperLum) < 16 && inLum > 135 && outPaperLum > 135) {
          // Di kedua sisi garis sama-sama ada kertas putih identik -> ciri khas garis kop surat / border internal!
          samePaperBothSidesCount++;
        }
      }

      const denom = samplesPerSide - 1;
      const sideRatio = hits / denom;
      const gapRatio = maxGap / denom;
      sumSideSupport += sideRatio;
      if (sideRatio < minSideSupport) minSideSupport = sideRatio;
      if (gapRatio > worstGapRatio) worstGapRatio = gapRatio;

      const outsideContrastRatio = darkerOutsideCount / denom;
      const strongContrastRatio = strongContrastCount / denom;
      const insidePaperRatio = brightInsideCount / denom;
      const internalLineRatio = samePaperBothSidesCount / denom;

      // Bonus ekstra untuk tepi yang memiliki kontras kertas-vs-meja nyata bahkan di sebagian sisi (seperti kertas bertumpuk!)
      sumBoundaryScore +=
        outsideContrastRatio * 0.55 +
        Math.min(1, strongContrastRatio * 2.2) * 0.25 +
        insidePaperRatio * 0.2;

      // Deteksi garis internal (kop surat / garis tabel):
      // (1) Hampir seluruh panjang garis diapit kertas putih identik di kedua sisi (tanpa ada latar gelap sama sekali)
      if (internalLineRatio > 0.72 && outsideContrastRatio < 0.14) {
        printedLinePenalty += 0.28;
      }
      // (2) Kedua sisi tegak lurus kiri & kanan masih berlanjut kuat keluar melewati ujung garis ini + kertas putih berlanjut!
      const extSpan = Math.max(10, Math.round(Math.min(w, h) * 0.08));
      const contA = measureRayContinuation(a, prevCorner, extSpan);
      const contB = measureRayContinuation(b, nextCorner, extSpan);
      if (contA >= 0.6 && contB >= 0.6 && internalLineRatio > 0.55) {
        printedLinePenalty += 0.32;
      }
    }

    const avgSupport = sumSideSupport * 0.25;
    if (minSideSupport < 0.34 || avgSupport < 0.52) continue;

    // Sampel kecerahan 4 titik sudut bagian dalam -> kertas asli terang di keempat sudut!
    let brightCornerSum = 0;
    let minCornerLum = 255;
    for (let k = 0; k < 4; k++) {
      const ix = Math.max(0, Math.min(w - 1, Math.round(q[k].x + (cx - q[k].x) * 0.14)));
      const iy = Math.max(0, Math.min(h - 1, Math.round(q[k].y + (cy - q[k].y) * 0.14)));
      const lum = lumMap[iy * w + ix];
      brightCornerSum += lum;
      if (lum < minCornerLum) minCornerLum = lum;
    }
    const cornerUniformity = Math.min(1, minCornerLum / Math.max(60, brightCornerSum * 0.25));

    const continuityScore = avgSupport * 0.45 + minSideSupport * 0.35 + (1 - worstGapRatio) * 0.2;
    const boundaryScore = sumBoundaryScore * 0.25;
    const geomScore = angleStats.rectangularity * 0.55 + Math.min(oppSymW, oppSymH) * 0.45;
    const areaScore = Math.min(1, Math.sqrt(areaRatio / 0.85));

    const score =
      continuityScore * 0.36 +
      boundaryScore * 0.24 +
      geomScore * 0.16 +
      cornerUniformity * 0.12 +
      areaScore * 0.12 -
      printedLinePenalty;

    if (score > bestScore) {
      bestScore = score;
      bestQuad = q;
    }
  }

  if (!bestQuad || bestScore < 0.46) {
    return { corners: DEFAULT_INSET_CORNERS, detected: false, confidence: bestScore };
  }

  // Sedikit inset 0.8% (~1.5mm di A4) agar bayangan garis tepi gelap luar kertas bersih sempurna
  const cx = (bestQuad[0].x + bestQuad[1].x + bestQuad[2].x + bestQuad[3].x) * 0.25;
  const cy = (bestQuad[0].y + bestQuad[1].y + bestQuad[2].y + bestQuad[3].y) * 0.25;
  const pull = 0.008;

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
// 4. RETINEX SHADOW REMOVAL (Spotless White Corners & Zero Color Halo)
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

function applyShadowRemoval(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number
): void {
  if (strength <= 0) return;

  const scale = Math.min(1, 220 / Math.max(w, h));
  const pw = Math.max(44, Math.round(w * scale));
  const ph = Math.max(44, Math.round(h * scale));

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
      if (cellLum > 100 && chroma < 52) {
        wbSumR += bestR;
        wbSumG += bestG;
        wbSumB += bestB;
        wbCount++;
      }
    }
  }

  let wbGainR = 1;
  let wbGainG = 1;
  let wbGainB = 1;
  if (wbCount > 10) {
    const avgR = wbSumR / wbCount;
    const avgG = wbSumG / wbCount;
    const avgB = wbSumB / wbCount;
    const avgLum = Math.max(80, 0.299 * avgR + 0.587 * avgG + 0.114 * avgB);
    wbGainR = Math.max(0.84, Math.min(1.28, avgLum / Math.max(60, avgR)));
    wbGainG = Math.max(0.84, Math.min(1.28, avgLum / Math.max(60, avgG)));
    wbGainB = Math.max(0.84, Math.min(1.28, avgLum / Math.max(60, avgB)));
  }

  // Radius sedikit lebih rapat (~4.2%) agar bayangan lipatan/pojok langsung rata ke putih murni!
  const maxRadius = Math.max(4, Math.round(Math.max(pw, ph) * 0.042));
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
        55,
        bgLum[row0 + px0] * w00 + bgLum[row0 + px1] * w10 + bgLum[row1 + px0] * w01 + bgLum[row1 + px1] * w11
      );
      const gain = 256 / localBg;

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
// 5. CAMSCANNER "ENHANCE / MAGIC COLOR" v4 — JET-BLACK RAZOR TEXT + WHITE PAPER
// ──────────────────────────────────────────────────────────────────────────────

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
      if (Math.abs(dR) > 2 || Math.abs(dG) > 2 || Math.abs(dB) > 2) {
        rgba[i] = clampByte(r0 + dR * amount + 0.5);
        rgba[i + 1] = clampByte(g0 + dG * amount + 0.5);
        rgba[i + 2] = clampByte(b0 + dB * amount + 0.5);
      }
    }
  }
}

/**
 * MAGIC COLOR v4 (Menyamai CamScanner "Enhance"):
 * 1. Retinex shadow removal meratakan bayangan, lipatan, dan sudut abu-abu jadi putih murni #FFFFFF.
 * 2. Kurva penguatan tinta pekat (blackPt=62, whitePt=228, gamma=1.78) menarik teks cetak 9pt &
 *    tulisan pulpen yang tadinya abu-abu (110-165) menjadi HITAM PEKAT TAJAM seperti fotokopi laser,
 *    sementara tepi anti-aliased huruf tipis (170-220) tetap halus kontinu (tidak patah).
 * 3. Piksel berwarna (logo NGS, stempel merah/biru, tabel hijau pastel, link biru) tetap memakai
 *    kurva ramah-warna + saturasi hidup sehingga tidak gosong dan tidak berlubang putih.
 * 4. Gaussian Unsharp Mask (0.72) mempertajam kontur huruf tanpa menimbulkan bercak pada kertas putih.
 */
function applyMagicColor(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 1.0);
  }

  // Kurva tinta netral ala CamScanner Enhance: teks cetak & goresan pulpen tipis tegas hitam pekat,
  // kertas putih bersih >=236 -> #FFFFFF murni tanpa memakan garis tipis panah/tanda tangan!
  const inkBlack = 52;
  const inkWhite = 236;
  const inkSpan = inkWhite - inkBlack;
  const inkLut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    if (v <= inkBlack) {
      inkLut[v] = 0;
    } else if (v >= inkWhite) {
      inkLut[v] = 255;
    } else {
      const t = (v - inkBlack) / inkSpan;
      inkLut[v] = clampByte(Math.pow(t, 1.82) * 255 + 0.5);
    }
  }

  // Kurva ramah warna untuk logo, stempel, tanda tangan biru & header tabel pastel
  const colBlack = 24;
  const colWhite = 240;
  const colSpan = colWhite - colBlack;
  const colorLut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    if (v <= colBlack) colorLut[v] = 0;
    else if (v >= colWhite) colorLut[v] = 255;
    else {
      const t = (v - colBlack) / colSpan;
      colorLut[v] = clampByte(Math.pow(t, 1.25) * 255 + 0.5);
    }
  }

  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];

    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const chroma = maxC - minC;

    if (chroma > 20) {
      // Elemen berwarna (logo, stempel, TTD pulpen biru, header tabel hijau pastel)
      const cr = colorLut[r];
      const cg = colorLut[g];
      const cb = colorLut[b];
      const lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;
      const sat = chroma > 34 ? 1.32 : 1.22;
      rgba[o] = clampByte(lum + (cr - lum) * sat + 0.5);
      rgba[o + 1] = clampByte(lum + (cg - lum) * sat + 0.5);
      rgba[o + 2] = clampByte(lum + (cb - lum) * sat + 0.5);
    } else if (minC >= inkWhite) {
      // Latar kertas bersih murni #FFFFFF (menghapus noda abu-abu pojok!)
      rgba[o] = 255;
      rgba[o + 1] = 255;
      rgba[o + 2] = 255;
    } else {
      // Teks hitam, tulisan pulpen gelap, garis tabel -> hitam tegas ala CamScanner!
      const nr = inkLut[r];
      const ng = inkLut[g];
      const nb = inkLut[b];
      // Blending halus untuk piksel sedikit berwarna (chroma 10..20) agar transisi mulus tanpa batas kasar
      const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      const keepChroma = chroma > 12 ? 0.65 : 0.2;
      rgba[o] = clampByte(lum + (nr - lum) * keepChroma + 0.5);
      rgba[o + 1] = clampByte(lum + (ng - lum) * keepChroma + 0.5);
      rgba[o + 2] = clampByte(lum + (nb - lum) * keepChroma + 0.5);
    }
  }

  applyCleanUnsharpMask(rgba, w, h, 0.82);
}

/**
 * B&W TAJAM v4 (Adaptive Integral Image + Anti-Aliasing Halus).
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
  const rampHalf = 11;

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
        const thresh = Math.max(64, Math.min(228, localMean * 0.88));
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
  const low = 55;
  const high = 228;
  const invSpan = 1 / (high - low);

  for (let i = 0; i < n; i++) {
    const o = i << 2;
    const lum = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
    let val: number;
    if (lum <= low) val = 0;
    else if (lum >= high) val = 255;
    else {
      const t = (lum - low) * invSpan;
      val = clampByte(Math.pow(t, 1.65) * 255 + 0.5);
    }
    rgba[o] = val;
    rgba[o + 1] = val;
    rgba[o + 2] = val;
  }

  applyCleanUnsharpMask(rgba, w, h, 0.65);
}

function applyLighten(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 0.72);
  }
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const g = Math.pow(v / 255, 0.85) * 255;
    const c = (g - 128) * 1.15 + 134;
    lut[v] = clampByte(c + 0.5);
  }
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    rgba[o] = lut[rgba[o]];
    rgba[o + 1] = lut[rgba[o + 1]];
    rgba[o + 2] = lut[rgba[o + 2]];
  }
  applyCleanUnsharpMask(rgba, w, h, 0.42);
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
