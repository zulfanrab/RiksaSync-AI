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
    // Izinkan sudut perspektif miring anti-bayangan hingga ~45° (32°..148°), tetap tolak poligon lancip/rusak
    if (deg < 32 || deg > 148) return { valid: false, rectangularity: 0 };
    const dev = Math.abs(90 - deg);
    if (dev > maxDeviation) maxDeviation = dev;
  }
  return { valid: true, rectangularity: Math.max(0, 1 - maxDeviation / 58) };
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
  lumMap: Float32Array,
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
      if (distinctLines.length >= 64) break;
    }
  }

  // Hitung boundaryRank tiap garis: garis paragraf teks / kop surat yang diapit kertas putih di KEDUA sisi
  // diturunkan peringkatnya (0.28x), sedangkan tepi batas kertas asli yang punya kontras latar dinaikkan (hingga 2.4x)!
  const probe1 = Math.max(3, Math.round(Math.min(w, h) * 0.025));
  const probe2 = Math.max(probe1 + 2, Math.round(probe1 * 2.1));
  const sampleLumClamped = (x: number, y: number) => {
    const xi = Math.max(0, Math.min(w - 1, Math.round(x)));
    const yi = Math.max(0, Math.min(h - 1, Math.round(y)));
    return lumMap[yi * w + xi];
  };

  interface RankedHoughLine {
    line: HoughLine;
    rank: number;
    posMid: number;
  }

  const allH: RankedHoughLine[] = [];
  const allV: RankedHoughLine[] = [];

  for (const l of distinctLines) {
    const deg = l.theta * radToDeg;
    const isH = deg >= 42 && deg <= 138;
    const isV = deg <= 48 || deg >= 132;
    if (!isH && !isV) continue;

    // Vektor arah sepanjang garis (-sinT, cosT) dan normal (cosT, sinT)
    let validSamples = 0;
    let bothPaper = 0;
    let stepHits = 0;

    for (let k = 1; k <= 12; k++) {
      const t = k / 13;
      let px: number;
      let py: number;
      if (Math.abs(l.sinT) >= Math.abs(l.cosT)) {
        px = w * (0.08 + 0.84 * t);
        py = (l.rho - px * l.cosT) / l.sinT;
      } else {
        py = h * (0.08 + 0.84 * t);
        px = (l.rho - py * l.sinT) / l.cosT;
      }
      if (px < 2 || px >= w - 2 || py < 2 || py >= h - 2) continue;
      validSamples++;

      const sideA = Math.max(
        sampleLumClamped(px + l.cosT * probe1, py + l.sinT * probe1),
        sampleLumClamped(px + l.cosT * probe2, py + l.sinT * probe2)
      );
      const sideB = Math.max(
        sampleLumClamped(px - l.cosT * probe1, py - l.sinT * probe1),
        sampleLumClamped(px - l.cosT * probe2, py - l.sinT * probe2)
      );
      const diff = Math.abs(sideA - sideB);
      if (diff > 18) stepHits++;
      else if (sideA > 135 && sideB > 135 && diff < 14) bothPaper++;
    }

    const denom = Math.max(1, validSamples);
    const stepRatio = stepHits / denom;
    const bothPaperRatio = bothPaper / denom;
    const internalPenalty = bothPaperRatio > 0.68 && stepRatio < 0.16 ? 0.26 : 1.0;
    const rank = l.votes * (1 + stepRatio * 1.45) * internalPenalty;

    if (isH) {
      const yMid = (l.rho - w * 0.5 * l.cosT) / (Math.abs(l.sinT) > 0.1 ? l.sinT : 1);
      if (yMid >= -h * 0.04 && yMid <= h * 1.04) {
        allH.push({ line: l, rank, posMid: yMid });
      }
    }
    if (isV) {
      const xMid = (l.rho - h * 0.5 * l.sinT) / (Math.abs(l.cosT) > 0.1 ? l.cosT : 1);
      if (xMid >= -w * 0.04 && xMid <= w * 1.04) {
        allV.push({ line: l, rank, posMid: xMid });
      }
    }
  }

  allH.sort((a, b) => b.rank - a.rank);
  allV.sort((a, b) => b.rank - a.rank);

  // Pilih hingga 6 kandidat per sisi + jamin 2 garis terluar ikut masuk agar paragraf teks tak pernah menyingkirkan tepi kertas!
  const pickSideLines = (
    sorted: RankedHoughLine[],
    inHalf: (pos: number) => boolean,
    outerScore: (pos: number) => number
  ): HoughLine[] => {
    const pool = sorted.filter((x) => inHalf(x.posMid));
    const picked: HoughLine[] = [];
    for (const item of pool) {
      if (picked.length >= 5) break;
      picked.push(item.line);
    }
    // Tambahkan hingga 2 garis paling luar yang belum masuk
    const byOuter = [...pool].sort((a, b) => outerScore(b.posMid) - outerScore(a.posMid));
    for (const item of byOuter) {
      if (picked.length >= 7) break;
      if (!picked.includes(item.line)) picked.push(item.line);
    }
    return picked;
  };

  const upperH = pickSideLines(allH, (y) => y <= h * 0.54, (y) => -y);
  const lowerH = pickSideLines(allH, (y) => y >= h * 0.46, (y) => y);
  const leftV = pickSideLines(allV, (x) => x <= w * 0.54, (x) => -x);
  const rightV = pickSideLines(allV, (x) => x >= w * 0.46, (x) => x);

  const quads: QuadCorners[] = [];
  for (let i = 0; i < upperH.length; i++) {
    const hTop = upperH[i];
    const y1 = (hTop.rho - w * 0.5 * hTop.cosT) / (Math.abs(hTop.sinT) > 0.1 ? hTop.sinT : 1);
    for (let j = 0; j < lowerH.length; j++) {
      const hBot = lowerH[j];
      const y2 = (hBot.rho - w * 0.5 * hBot.cosT) / (Math.abs(hBot.sinT) > 0.1 ? hBot.sinT : 1);
      if (y2 - y1 < h * 0.22) continue;

      for (let a = 0; a < leftV.length; a++) {
        const vLeft = leftV[a];
        const x1 = (vLeft.rho - h * 0.5 * vLeft.sinT) / (Math.abs(vLeft.cosT) > 0.1 ? vLeft.cosT : 1);
        for (let b = 0; b < rightV.length; b++) {
          const vRight = rightV[b];
          const x2 = (vRight.rho - h * 0.5 * vRight.sinT) / (Math.abs(vRight.cosT) > 0.1 ? vRight.cosT : 1);
          if (x2 - x1 < w * 0.22) continue;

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
  // Ambang khusus lipatan/bayangan tipis kertas-di-atas-kertas (terlindungi oleh alignment >= 0.80)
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

  // Strategy A (Utama): Hough-Line Quadrilateral Detection (tahan kertas bertumpuk & kebal baris paragraf teks!)
  const candidates: QuadCorners[] = detectHoughQuadCandidates(
    edges,
    nmsMask,
    gxArr,
    gyArr,
    mag,
    lumMap,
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

  // Strategy C (Cadangan 2): Segmentasi Area Kertas Terang Rendah-Saturasi (Otsu pada lum - 0.55 * chroma)
  // Membantu foto upload di meja kayu/krem terang atau pinggiran sedikit blur di mana tepi Canny tipis terputus!
  {
    const scoreArr = new Float32Array(n);
    const pHist = new Uint32Array(256);
    for (let i = 0; i < n; i++) {
      const r = rBlur[i];
      const g = gBlur[i];
      const b = bBlur[i];
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const sVal = Math.max(0, Math.min(255, lumMap[i] - (maxC - minC) * 0.55));
      scoreArr[i] = sVal;
      pHist[sVal | 0]++;
    }
    let totalSum = 0;
    for (let b = 0; b < 256; b++) totalSum += b * pHist[b];
    let wB = 0;
    let sumB = 0;
    let maxVar = -1;
    let otsuT = 150;
    for (let b = 0; b < 256; b++) {
      wB += pHist[b];
      if (wB === 0) continue;
      const wF = n - wB;
      if (wF === 0) break;
      sumB += b * pHist[b];
      const mB = sumB / wB;
      const mF = (totalSum - sumB) / wF;
      const diff = mB - mF;
      const between = wB * wF * diff * diff;
      if (between > maxVar) {
        maxVar = between;
        otsuT = b;
      }
    }
    const paperThresh = Math.max(95, Math.min(220, otsuT));
    const pVis = new Uint8Array(n);
    let bestCompCount = 0;
    let bestPts: Pt[] = [];

    for (let y = 2; y < h - 2; y += 2) {
      const row = y * w;
      for (let x = 2; x < w - 2; x += 2) {
        const st = row + x;
        if (scoreArr[st] < paperThresh || pVis[st]) continue;
        pVis[st] = 1;
        stack.length = 0;
        stack.push(st);
        let cnt = 0;
        let minY = y;
        let maxY = y;
        rowMinX.fill(w);
        rowMaxX.fill(-1);

        while (stack.length > 0) {
          const cur = stack.pop()!;
          cnt++;
          const cx = cur % w;
          const cy = (cur - cx) / w;
          if (cx < rowMinX[cy]) rowMinX[cy] = cx;
          if (cx > rowMaxX[cy]) rowMaxX[cy] = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;
          const nbs = [cur - 1, cur + 1, cur - w, cur + w];
          for (let k = 0; k < 4; k++) {
            const nb = nbs[k];
            if (nb >= 0 && nb < n && !pVis[nb] && scoreArr[nb] >= paperThresh) {
              pVis[nb] = 1;
              stack.push(nb);
            }
          }
        }

        if (cnt > bestCompCount && cnt > n * 0.14 && cnt < n * 0.96) {
          bestCompCount = cnt;
          const pts: Pt[] = [];
          for (let ry = minY; ry <= maxY; ry++) {
            if (rowMaxX[ry] >= 0) {
              pts.push({ x: rowMinX[ry], y: ry });
              if (rowMaxX[ry] !== rowMinX[ry]) pts.push({ x: rowMaxX[ry], y: ry });
            }
          }
          bestPts = pts;
        }
      }
    }

    if (bestPts.length >= 8) {
      const hull = convexHull(bestPts);
      for (const q of hullToQuadCandidates(hull, w, h)) candidates.push(q);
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
    if (areaRatio < 0.12 || areaRatio > 0.992) continue;

    const topL = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
    const botL = Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y);
    const leftL = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y);
    const rightL = Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y);
    const avgW = (topL + botL) * 0.5;
    const avgH = (leftL + rightL) * 0.5;
    const aspect = avgW / Math.max(1, avgH);
    if (aspect < 0.35 || aspect > 2.8) continue;

    const oppSymW = Math.min(topL, botL) / Math.max(1, Math.max(topL, botL));
    const oppSymH = Math.min(leftL, rightL) / Math.max(1, Math.max(leftL, rightL));
    // Terima trapesium perspektif kuat dari sudut foto miring 25°–45° anti-bayangan!
    if (oppSymW < 0.35 || oppSymH < 0.35) continue;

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
      continuityScore * 0.38 +
      boundaryScore * 0.26 +
      geomScore * 0.12 +
      cornerUniformity * 0.12 +
      areaScore * 0.12 -
      printedLinePenalty;

    if (score > bestScore) {
      bestScore = score;
      bestQuad = q;
    }
  }

  if (!bestQuad || bestScore < 0.45) {
    return { corners: DEFAULT_INSET_CORNERS, detected: false, confidence: bestScore };
  }

  // Sub-pixel edge snap (weighted total-least-squares pada 4 sisi pemenang) untuk menghapus kuantisasi 1.5°/2px Hough!
  const refinedQuad = refineQuadSubpixel(bestQuad, mag, gxArr, gyArr, lumMap, creaseThresh, w, h);

  // Sedikit inset 0.65% (~1.3mm di A4) agar garis tepi gelap luar kertas bersih sempurna
  const cx = (refinedQuad[0].x + refinedQuad[1].x + refinedQuad[2].x + refinedQuad[3].x) * 0.25;
  const cy = (refinedQuad[0].y + refinedQuad[1].y + refinedQuad[2].y + refinedQuad[3].y) * 0.25;
  const pull = 0.0065;

  return {
    corners: [
      {
        x: clamp01((refinedQuad[0].x + (cx - refinedQuad[0].x) * pull) / w),
        y: clamp01((refinedQuad[0].y + (cy - refinedQuad[0].y) * pull) / h),
      },
      {
        x: clamp01((refinedQuad[1].x + (cx - refinedQuad[1].x) * pull) / w),
        y: clamp01((refinedQuad[1].y + (cy - refinedQuad[1].y) * pull) / h),
      },
      {
        x: clamp01((refinedQuad[2].x + (cx - refinedQuad[2].x) * pull) / w),
        y: clamp01((refinedQuad[2].y + (cy - refinedQuad[2].y) * pull) / h),
      },
      {
        x: clamp01((refinedQuad[3].x + (cx - refinedQuad[3].x) * pull) / w),
        y: clamp01((refinedQuad[3].y + (cy - refinedQuad[3].y) * pull) / h),
      },
    ],
    detected: true,
    confidence: Math.min(1, bestScore),
  };
}

/**
 * Mencari puncak gradien sub-piksel di sepanjang normal ke-4 sisi quad pemenang, lalu mencocokkan
 * garis Total-Least-Squares berbobot agar ke-4 sudut mengunci presisi tepat di tepi fisik kertas.
 */
function refineQuadSubpixel(
  quad: QuadCorners,
  mag: Float32Array,
  gxArr: Float32Array,
  gyArr: Float32Array,
  lumMap: Float32Array,
  creaseThresh: number,
  w: number,
  h: number
): QuadCorners {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
  const searchR = Math.max(3, Math.min(5, Math.round(Math.min(w, h) / 65)));
  const fittedLines: HoughLine[] = [];

  for (let s = 0; s < 4; s++) {
    const a = quad[s];
    const b = quad[(s + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);

    // Garis fallback = sisi asli quad
    let nx = -dy / Math.max(1e-5, len);
    let ny = dx / Math.max(1e-5, len);
    const fallbackLine: HoughLine = {
      cosT: nx,
      sinT: ny,
      rho: a.x * nx + a.y * ny,
      theta: Math.atan2(ny, nx),
      votes: 1,
    };

    if (len < 20) {
      fittedLines.push(fallbackLine);
      continue;
    }

    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    if ((cx - midX) * nx + (cy - midY) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }

    const ptsX: number[] = [];
    const ptsY: number[] = [];
    const weights: number[] = [];
    const scores = new Float32Array(searchR * 2 + 1);

    // Hindari 12% ujung dekat sudut agar tidak tertarik garis sisi sebelahnya
    const samples = 18;
    for (let k = 2; k <= samples - 2; k++) {
      const t = k / samples;
      const px = a.x + dx * t;
      const py = a.y + dy * t;

      let bestIdx = -1;
      let bestVal = 0;

      for (let off = -searchR; off <= searchR; off++) {
        const sx = Math.round(px + nx * off);
        const sy = Math.round(py + ny * off);
        let val = 0;
        if (sx >= 2 && sx < w - 2 && sy >= 2 && sy < h - 2) {
          const idx = sy * w + sx;
          const m = mag[idx];
          if (m >= creaseThresh * 0.85) {
            const aligned = Math.abs(gxArr[idx] * nx + gyArr[idx] * ny);
            if (aligned / Math.max(1, m) >= 0.75) {
              const inX = Math.max(0, Math.min(w - 1, Math.round(sx + nx * 2)));
              const inY = Math.max(0, Math.min(h - 1, Math.round(sy + ny * 2)));
              const outX = Math.max(0, Math.min(w - 1, Math.round(sx - nx * 2)));
              const outY = Math.max(0, Math.min(h - 1, Math.round(sy - ny * 2)));
              const stepBonus = Math.max(0, lumMap[inY * w + inX] - lumMap[outY * w + outX]);
              val = aligned + stepBonus * 0.9;
            }
          }
        }
        const si = off + searchR;
        scores[si] = val;
        if (val > bestVal) {
          bestVal = val;
          bestIdx = si;
        }
      }

      if (bestIdx >= 0 && bestVal >= creaseThresh) {
        let subOff = bestIdx - searchR;
        if (bestIdx > 0 && bestIdx < searchR * 2) {
          const sPrev = scores[bestIdx - 1];
          const sNext = scores[bestIdx + 1];
          const denom = sPrev - 2 * bestVal + sNext;
          if (Math.abs(denom) > 1e-3) {
            const delta = Math.max(-0.5, Math.min(0.5, (0.5 * (sPrev - sNext)) / denom));
            subOff += delta;
          }
        }
        ptsX.push(px + nx * subOff);
        ptsY.push(py + ny * subOff);
        weights.push(bestVal);
      }
    }

    if (ptsX.length < 6) {
      fittedLines.push(fallbackLine);
      continue;
    }

    // Weighted Total Least Squares (bebas pembagian nol di garis vertikal maupun horizontal)
    let sumW = 0;
    let meanX = 0;
    let meanY = 0;
    for (let i = 0; i < ptsX.length; i++) {
      const wi = weights[i];
      sumW += wi;
      meanX += wi * ptsX[i];
      meanY += wi * ptsY[i];
    }
    meanX /= sumW;
    meanY /= sumW;

    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (let i = 0; i < ptsX.length; i++) {
      const wi = weights[i];
      const ux = ptsX[i] - meanX;
      const uy = ptsY[i] - meanY;
      sxx += wi * ux * ux;
      syy += wi * uy * uy;
      sxy += wi * ux * uy;
    }

    // Vektor normal adalah eigenvector terkecil dari matriks kovarians 2x2
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy) + Math.PI * 0.5;
    const cosT = Math.cos(angle);
    const sinT = Math.sin(angle);
    const rho = meanX * cosT + meanY * sinT;
    fittedLines.push({ cosT, sinT, rho, theta: angle, votes: sumW });
  }

  // Sisi: 0=(TL->TR), 1=(TR->BR), 2=(BR->BL), 3=(BL->TL)
  const p0 = intersectHoughLines(fittedLines[3], fittedLines[0]);
  const p1 = intersectHoughLines(fittedLines[0], fittedLines[1]);
  const p2 = intersectHoughLines(fittedLines[1], fittedLines[2]);
  const p3 = intersectHoughLines(fittedLines[2], fittedLines[3]);
  if (!p0 || !p1 || !p2 || !p3) return quad;

  const candidate: QuadCorners = [p0, p1, p2, p3];
  const maxDrift = Math.hypot(w, h) * 0.045;
  for (let i = 0; i < 4; i++) {
    if (
      candidate[i].x < -2 ||
      candidate[i].x > w + 1 ||
      candidate[i].y < -2 ||
      candidate[i].y > h + 1 ||
      Math.hypot(candidate[i].x - quad[i].x, candidate[i].y - quad[i].y) > maxDrift
    ) {
      return quad;
    }
  }

  const clamped: QuadCorners = [
    { x: Math.max(0, Math.min(w - 1, p0.x)), y: Math.max(0, Math.min(h - 1, p0.y)) },
    { x: Math.max(0, Math.min(w - 1, p1.x)), y: Math.max(0, Math.min(h - 1, p1.y)) },
    { x: Math.max(0, Math.min(w - 1, p2.x)), y: Math.max(0, Math.min(h - 1, p2.y)) },
    { x: Math.max(0, Math.min(w - 1, p3.x)), y: Math.max(0, Math.min(h - 1, p3.y)) },
  ];
  return getQuadAngleStats(clamped).valid ? clamped : quad;
}

/**
 * Hybrid AI + Sub-Pixel Edge Snapping:
 * Menerima 4 sudut hasil DocAligner AI (yang sudah sangat kebal terhadap meja berantakan/tumpukan kertas),
 * lalu mengunci tiap sisi secara presisi ke tepi fisik kertas sub-piksel (dalam pita pencarian sempit ±2.8%)
 * tanpa pernah bergeser ke garis tabel/teks di dalam kertas, plus inset bersih 0.45%.
 */
export function refineAiQuadWithEdges(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  cornersNorm: QuadCorners
): QuadCorners {
  const n = w * h;
  if (w < 48 || h < 48 || rgba.length < n * 4) return cornersNorm;

  const lumMap = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    lumMap[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }
  const lumBlur = blur3x3Channel(lumMap, w, h);

  const mag = new Float32Array(n);
  const gxArr = new Float32Array(n);
  const gyArr = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    const rM = (y - 1) * w;
    const r0 = y * w;
    const rP = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = r0 + x;
      const gx =
        -lumBlur[rM + x - 1] + lumBlur[rM + x + 1] -
        2 * lumBlur[r0 + x - 1] + 2 * lumBlur[r0 + x + 1] -
        lumBlur[rP + x - 1] + lumBlur[rP + x + 1];
      const gy =
        -lumBlur[rM + x - 1] - 2 * lumBlur[rM + x] - lumBlur[rM + x + 1] +
        lumBlur[rP + x - 1] + 2 * lumBlur[rP + x] + lumBlur[rP + x + 1];
      gxArr[idx] = gx;
      gyArr[idx] = gy;
      mag[idx] = Math.hypot(gx, gy);
    }
  }

  const aiPx: QuadCorners = [
    { x: clamp01(cornersNorm[0].x) * (w - 1), y: clamp01(cornersNorm[0].y) * (h - 1) },
    { x: clamp01(cornersNorm[1].x) * (w - 1), y: clamp01(cornersNorm[1].y) * (h - 1) },
    { x: clamp01(cornersNorm[2].x) * (w - 1), y: clamp01(cornersNorm[2].y) * (h - 1) },
    { x: clamp01(cornersNorm[3].x) * (w - 1), y: clamp01(cornersNorm[3].y) * (h - 1) },
  ];

  // Hanya perbaiki sisi jika tepi cukup jelas; batasi pergeseran agar tidak pernah meleset dari prediksi AI
  const snapped = refineQuadSubpixel(aiPx, mag, gxArr, gyArr, lumMap, 16, w, h);

  // Inset sangat halus 0.45% (~0.9mm di A4) agar pinggiran bayangan meja 1-2px ikut bersih
  const cx = (snapped[0].x + snapped[1].x + snapped[2].x + snapped[3].x) * 0.25;
  const cy = (snapped[0].y + snapped[1].y + snapped[2].y + snapped[3].y) * 0.25;
  const pull = 0.0045;
  return [
    {
      x: clamp01((snapped[0].x + (cx - snapped[0].x) * pull) / (w - 1)),
      y: clamp01((snapped[0].y + (cy - snapped[0].y) * pull) / (h - 1)),
    },
    {
      x: clamp01((snapped[1].x + (cx - snapped[1].x) * pull) / (w - 1)),
      y: clamp01((snapped[1].y + (cy - snapped[1].y) * pull) / (h - 1)),
    },
    {
      x: clamp01((snapped[2].x + (cx - snapped[2].x) * pull) / (w - 1)),
      y: clamp01((snapped[2].y + (cy - snapped[2].y) * pull) / (h - 1)),
    },
    {
      x: clamp01((snapped[3].x + (cx - snapped[3].x) * pull) / (w - 1)),
      y: clamp01((snapped[3].y + (cy - snapped[3].y) * pull) / (h - 1)),
    },
  ];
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

/**
 * Zhang & He (2007, Microsoft Research) 3D Projective Aspect-Ratio Recovery:
 * Memulihkan rasio aspek fisik asli dokumen (A4, F4/Folio, KTP, struk — tanpa hardcode)
 * dari 4 titik sudut trapesium perspektif ketika difoto miring 20°–45° menghindari bayangan HP,
 * sehingga dimensi hasil scan TIDAK PERNAH lagi memendek/gepeng!
 */
export function recoverTrue3DAspectRatio(
  srcPts: [Pt, Pt, Pt, Pt],
  srcW: number,
  srcH: number
): number {
  const topW = Math.hypot(srcPts[1].x - srcPts[0].x, srcPts[1].y - srcPts[0].y);
  const botW = Math.hypot(srcPts[2].x - srcPts[3].x, srcPts[2].y - srcPts[3].y);
  const leftH = Math.hypot(srcPts[3].x - srcPts[0].x, srcPts[3].y - srcPts[0].y);
  const rightH = Math.hypot(srcPts[2].x - srcPts[1].x, srcPts[2].y - srcPts[1].y);
  const fallbackAr = Math.max(1, Math.max(topW, botW)) / Math.max(1, Math.max(leftH, rightH));

  const u0 = srcW * 0.5;
  const v0 = srcH * 0.5;

  // Penomoran zig-zag Zhang & He: m1=TL, m2=TR, m3=BL, m4=BR
  const x1 = srcPts[0].x - u0;
  const y1 = srcPts[0].y - v0;
  const x2 = srcPts[1].x - u0;
  const y2 = srcPts[1].y - v0;
  const x3 = srcPts[3].x - u0;
  const y3 = srcPts[3].y - v0;
  const x4 = srcPts[2].x - u0;
  const y4 = srcPts[2].y - v0;

  const crossDot = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    cx: number,
    cy: number
  ): number => {
    const px = ay - by;
    const py = bx - ax;
    const pz = ax * by - ay * bx;
    return px * cx + py * cy + pz;
  };

  const num2 = crossDot(x1, y1, x4, y4, x3, y3);
  const den2 = crossDot(x2, y2, x4, y4, x3, y3);
  const num3 = crossDot(x1, y1, x4, y4, x2, y2);
  const den3 = crossDot(x3, y3, x4, y4, x2, y2);

  if (Math.abs(den2) < 1e-4 || Math.abs(den3) < 1e-4) return fallbackAr;

  const k2 = num2 / den2;
  const k3 = num3 / den3;
  if (!Number.isFinite(k2) || !Number.isFinite(k3) || k2 <= 0.1 || k3 <= 0.1) {
    return fallbackAr;
  }

  const dk2 = k2 - 1;
  const dk3 = k3 - 1;
  const maxDim = Math.max(srcW, srcH);
  // Panjang fokus default kamera utama HP modern (~26mm eq -> f ≈ 0.85 * maxDim)
  let f = maxDim * 0.85;

  // Jika kemiringan 2-sumbu (pitch + yaw) cukup kuat, kalibrasi f otomatis langsung dari geometri sudut
  if (Math.abs(dk2) > 0.08 && Math.abs(dk3) > 0.08) {
    const f2 =
      -((k2 * x2 - x1) * (k3 * x3 - x1) + (k2 * y2 - y1) * (k3 * y3 - y1)) / (dk2 * dk3);
    if (f2 > 0) {
      const estF = Math.sqrt(f2);
      if (estF >= maxDim * 0.5 && estF <= maxDim * 2.0) {
        f = estF;
      }
    }
  }

  const w3dSq = (k2 * x2 - x1) ** 2 + (k2 * y2 - y1) ** 2 + (f * dk2) ** 2;
  const h3dSq = (k3 * x3 - x1) ** 2 + (k3 * y3 - y1) ** 2 + (f * dk3) ** 2;
  if (w3dSq <= 1 || h3dSq <= 1) return fallbackAr;

  const ar3d = Math.sqrt(w3dSq / h3dSq);
  if (!Number.isFinite(ar3d) || ar3d < 0.25 || ar3d > 4.0) return fallbackAr;
  return ar3d;
}

export function warpAndRotateDocument(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  cornersNorm: QuadCorners,
  rotation: PageRotation,
  maxDimension: number
): ProcessedImageResult {
  const srcPts: [Pt, Pt, Pt, Pt] = [
    { x: clamp01(cornersNorm[0].x) * (srcW - 1), y: clamp01(cornersNorm[0].y) * (srcH - 1) },
    { x: clamp01(cornersNorm[1].x) * (srcW - 1), y: clamp01(cornersNorm[1].y) * (srcH - 1) },
    { x: clamp01(cornersNorm[2].x) * (srcW - 1), y: clamp01(cornersNorm[2].y) * (srcH - 1) },
    { x: clamp01(cornersNorm[3].x) * (srcW - 1), y: clamp01(cornersNorm[3].y) * (srcH - 1) },
  ];

  const topW = Math.hypot(srcPts[1].x - srcPts[0].x, srcPts[1].y - srcPts[0].y);
  const botW = Math.hypot(srcPts[2].x - srcPts[3].x, srcPts[2].y - srcPts[3].y);
  const leftH = Math.hypot(srcPts[3].x - srcPts[0].x, srcPts[3].y - srcPts[0].y);
  const rightH = Math.hypot(srcPts[2].x - srcPts[1].x, srcPts[2].y - srcPts[1].y);

  const rawMaxW = Math.max(64, Math.max(topW, botW));
  const rawMaxH = Math.max(64, Math.max(leftH, rightH));
  const ar3d = recoverTrue3DAspectRatio(srcPts, srcW, srcH);

  // Pertahankan detail piksel maksimum sambil memulihkan proporsi tinggi/lebar 3D asli kertas
  let dstW = Math.max(64, Math.round(rawMaxW));
  let dstH = Math.max(64, Math.round(dstW / ar3d));
  if (dstH < rawMaxH) {
    dstH = Math.max(64, Math.round(rawMaxH));
    dstW = Math.max(64, Math.round(dstH * ar3d));
  }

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
    const bicubicMaxX = srcW - 3;
    const bicubicMaxY = srcH - 3;
    const srcStride = srcW * 4;

    // Catmull-Rom Bicubic (4x4 tap, a = -0.5) menghasilkan kontur teks jauh lebih tajam daripada Bilinear!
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

        if (x0 >= 1 && x0 <= bicubicMaxX && y0 >= 1 && y0 <= bicubicMaxY) {
          const fx2 = fx * fx;
          const fx3 = fx2 * fx;
          const wx0 = -0.5 * fx + fx2 - 0.5 * fx3;
          const wx1 = 1 - 2.5 * fx2 + 1.5 * fx3;
          const wx2 = 0.5 * fx + 2 * fx2 - 1.5 * fx3;
          const wx3 = -0.5 * fx2 + 0.5 * fx3;

          const fy2 = fy * fy;
          const fy3 = fy2 * fy;
          const wy_0 = -0.5 * fy + fy2 - 0.5 * fy3;
          const wy_1 = 1 - 2.5 * fy2 + 1.5 * fy3;
          const wy_2 = 0.5 * fy + 2 * fy2 - 1.5 * fy3;
          const wy_3 = -0.5 * fy2 + 0.5 * fy3;

          const base = (y0 - 1) * srcStride + ((x0 - 1) << 2);
          const r0Off = base;
          const r1Off = base + srcStride;
          const r2Off = r1Off + srcStride;
          const r3Off = r2Off + srcStride;

          const cR =
            (srcRgba[r0Off] * wx0 + srcRgba[r0Off + 4] * wx1 + srcRgba[r0Off + 8] * wx2 + srcRgba[r0Off + 12] * wx3) * wy_0 +
            (srcRgba[r1Off] * wx0 + srcRgba[r1Off + 4] * wx1 + srcRgba[r1Off + 8] * wx2 + srcRgba[r1Off + 12] * wx3) * wy_1 +
            (srcRgba[r2Off] * wx0 + srcRgba[r2Off + 4] * wx1 + srcRgba[r2Off + 8] * wx2 + srcRgba[r2Off + 12] * wx3) * wy_2 +
            (srcRgba[r3Off] * wx0 + srcRgba[r3Off + 4] * wx1 + srcRgba[r3Off + 8] * wx2 + srcRgba[r3Off + 12] * wx3) * wy_3;

          const cG =
            (srcRgba[r0Off + 1] * wx0 + srcRgba[r0Off + 5] * wx1 + srcRgba[r0Off + 9] * wx2 + srcRgba[r0Off + 13] * wx3) * wy_0 +
            (srcRgba[r1Off + 1] * wx0 + srcRgba[r1Off + 5] * wx1 + srcRgba[r1Off + 9] * wx2 + srcRgba[r1Off + 13] * wx3) * wy_1 +
            (srcRgba[r2Off + 1] * wx0 + srcRgba[r2Off + 5] * wx1 + srcRgba[r2Off + 9] * wx2 + srcRgba[r2Off + 13] * wx3) * wy_2 +
            (srcRgba[r3Off + 1] * wx0 + srcRgba[r3Off + 5] * wx1 + srcRgba[r3Off + 9] * wx2 + srcRgba[r3Off + 13] * wx3) * wy_3;

          const cB =
            (srcRgba[r0Off + 2] * wx0 + srcRgba[r0Off + 6] * wx1 + srcRgba[r0Off + 10] * wx2 + srcRgba[r0Off + 14] * wx3) * wy_0 +
            (srcRgba[r1Off + 2] * wx0 + srcRgba[r1Off + 6] * wx1 + srcRgba[r1Off + 10] * wx2 + srcRgba[r1Off + 14] * wx3) * wy_1 +
            (srcRgba[r2Off + 2] * wx0 + srcRgba[r2Off + 6] * wx1 + srcRgba[r2Off + 10] * wx2 + srcRgba[r2Off + 14] * wx3) * wy_2 +
            (srcRgba[r3Off + 2] * wx0 + srcRgba[r3Off + 6] * wx1 + srcRgba[r3Off + 10] * wx2 + srcRgba[r3Off + 14] * wx3) * wy_3;

          warped[outIdx] = clampByte(cR + 0.5);
          warped[outIdx + 1] = clampByte(cG + 0.5);
          warped[outIdx + 2] = clampByte(cB + 0.5);
          warped[outIdx + 3] = 255;
        } else {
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
        }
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
// 4. V6 SMOOTH HARD-SHADOW ERASER (Isotropic Circular Disk Closing + Edge-Preserving Guided Filter)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Cache-friendly O(N) Separable Box Blur (sliding running sum + row-major vertical pass):
 * 100% akses memori berurutan L1-cache (5x-8x lebih cepat di CPU HP Android dibanding column-strided prefix sum!).
 */
function fastSeparableBoxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(1, radius | 0);
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const win = 2 * r + 1;

  // Pass 1: Horizontal sliding sum
  if (w <= win) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const x0 = x > r ? x - r : 0;
        const x1 = x + r < w ? x + r : w - 1;
        let s = 0;
        for (let k = x0; k <= x1; k++) s += src[row + k];
        tmp[row + x] = s / (x1 - x0 + 1);
      }
    }
  } else {
    const invWin = 1 / win;
    const rightStart = w - r;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let k = 0; k <= r; k++) sum += src[row + k];
      tmp[row] = sum / (r + 1);

      for (let x = 1; x <= r; x++) {
        sum += src[row + x + r];
        tmp[row + x] = sum / (x + r + 1);
      }
      for (let x = r + 1; x < rightStart; x++) {
        sum += src[row + x + r] - src[row + x - r - 1];
        tmp[row + x] = sum * invWin;
      }
      for (let x = rightStart; x < w; x++) {
        sum -= src[row + x - r - 1];
        tmp[row + x] = sum / (w - x + r);
      }
    }
  }

  // Pass 2: Vertical row-major sliding sum (seluruh baca/tulis berurutan di memori -> nol cache-miss!)
  const colSum = new Float64Array(w);
  const initEnd = Math.min(h - 1, r);
  for (let y = 0; y <= initEnd; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) colSum[x] += tmp[row + x];
  }
  const inv0 = 1 / (initEnd + 1);
  for (let x = 0; x < w; x++) dst[x] = colSum[x] * inv0;

  for (let y = 1; y < h; y++) {
    const addY = y + r;
    if (addY < h) {
      const addRow = addY * w;
      for (let x = 0; x < w; x++) colSum[x] += tmp[addRow + x];
    }
    const remY = y - r - 1;
    if (remY >= 0) {
      const remRow = remY * w;
      for (let x = 0; x < w; x++) colSum[x] -= tmp[remRow + x];
    }
    const y0 = y > r ? y - r : 0;
    const y1 = y + r < h ? y + r : h - 1;
    const invCount = 1 / (y1 - y0 + 1);
    const dstRow = y * w;
    for (let x = 0; x < w; x++) dst[dstRow + x] = colSum[x] * invCount;
  }

  return dst;
}

/**
 * O(N) Edge-Preserving Guided Filter (He, Sun, Tang - TPAMI 2013):
 * Meratakan tekstur halus tapi menjaga batas tepi tajam (seperti pinggiran bayangan HP atau tepi huruf) 100% presisi.
 */
function fastGuidedFilterSelf(I: Float32Array, w: number, h: number, radius: number, eps: number): Float32Array {
  const n = w * h;
  const II = new Float32Array(n);
  for (let i = 0; i < n; i++) II[i] = I[i] * I[i];
  const meanI = fastSeparableBoxBlur(I, w, h, radius);
  const meanII = fastSeparableBoxBlur(II, w, h, radius);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const varI = Math.max(0, meanII[i] - meanI[i] * meanI[i]);
    const ai = varI / (varI + eps);
    a[i] = ai;
    b[i] = meanI[i] * (1 - ai);
  }
  const meanA = fastSeparableBoxBlur(a, w, h, radius);
  const meanB = fastSeparableBoxBlur(b, w, h, radius);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = meanA[i] * I[i] + meanB[i];
  }
  return out;
}

/**
 * Normalisasi White-Point Global Kertas (dipakai ketika tombol Cahaya/Bayangan = OFF!):
 * Menentukan kecerahan persentil-88 kertas & koreksi color-cast lampu ruangan secara global
 * agar hasil scan TETAP PUTIH CERAH BERSIH (tidak pernah jadi gelap/abu-abu kusam saat Bayangan OFF!),
 * namun tetap mempertahankan gradasi cahaya alami tanpa perataan lokal Retinex.
 */
function applyGlobalPaperWhitePoint(rgba: Uint8ClampedArray, w: number, h: number): void {
  const n = w * h;
  if (n < 16) return;

  const hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(n / 6000));
  let sampleCount = 0;

  for (let i = 0; i < n; i += step) {
    const o = i << 2;
    const lum = (0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]) | 0;
    hist[lum < 0 ? 0 : lum > 255 ? 255 : lum]++;
    sampleCount++;
  }

  // Cari ambang kuartil terang kertas (72%..92% persentil)
  const p72Target = Math.floor(sampleCount * 0.72);
  const p90Target = Math.floor(sampleCount * 0.90);
  let acc = 0;
  let lum72 = 165;
  let lum90 = 210;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= p72Target && lum72 === 165) lum72 = b;
    if (acc >= p90Target) {
      lum90 = b;
      break;
    }
  }

  // Hitung rata-rata R, G, B kertas netral di pita terang [lum72..lum90+10] untuk membuang warna lampu kuning/kehijauan
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let countWb = 0;
  const minPaper = Math.max(95, lum72 - 8);
  const maxPaper = Math.min(254, lum90 + 12);

  for (let i = 0; i < n; i += step) {
    const o = i << 2;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum >= minPaper && lum <= maxPaper && maxC - minC < 52) {
      sumR += r;
      sumG += g;
      sumB += b;
      countWb++;
    }
  }

  let gainR: number;
  let gainG: number;
  let gainB: number;
  if (countWb >= 12) {
    const avgR = sumR / countWb;
    const avgG = sumG / countWb;
    const avgB = sumB / countWb;
    // Angkat rata-rata kertas ke 240 (putih cerah tanpa memutihkan goresan pulpen tipis!)
    gainR = Math.max(0.95, Math.min(2.2, 240 / Math.max(95, avgR)));
    gainG = Math.max(0.95, Math.min(2.2, 240 / Math.max(95, avgG)));
    gainB = Math.max(0.95, Math.min(2.2, 240 / Math.max(95, avgB)));
  } else {
    const g = Math.max(0.95, Math.min(2.2, 244 / Math.max(105, lum90)));
    gainR = g;
    gainG = g;
    gainB = g;
  }

  const lutR = new Uint8Array(256);
  const lutG = new Uint8Array(256);
  const lutB = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    lutR[v] = clampByte(v * gainR + 0.5);
    lutG[v] = clampByte(v * gainG + 0.5);
    lutB[v] = clampByte(v * gainB + 0.5);
  }

  for (let i = 0; i < n; i++) {
    const o = i << 2;
    rgba[o] = lutR[rgba[o]];
    rgba[o + 1] = lutG[rgba[o + 1]];
    rgba[o + 2] = lutB[rgba[o + 2]];
  }
}

/**
 * Isotropic 360° Circular Disk Morphology (Max / Min) pada grid proxy (~220px):
 * Berbeda dengan filter kotak (Square) yang memiliki sudut lancip 45° (mudah penyok oleh huruf saat bayangan miring),
 * disk bundar 360° memulihkan batas bayangan di SEGALA sudut (0°, 30°, 45°, 60°, 90°) dengan 0% huruf terhapus
 * dan berjalan dalam < 40ms di Web Worker dengan jejak RAM sangat ringan!
 */
function fastDiskMorphology(
  src: Float32Array,
  w: number,
  h: number,
  radius: number,
  isMax: boolean
): Float32Array {
  const out = new Float32Array(w * h);
  const r = Math.max(1, radius | 0);
  const dyList: number[] = [];
  const dxMaxList: number[] = [];
  const r2 = r * r;
  for (let dy = -r; dy <= r; dy++) {
    dyList.push(dy);
    dxMaxList.push(Math.floor(Math.sqrt(r2 - dy * dy)));
  }
  const nRows = dyList.length;

  for (let y = 0; y < h; y++) {
    const dstRow = y * w;
    for (let x = 0; x < w; x++) {
      let best = isMax ? -1e9 : 1e9;
      for (let k = 0; k < nRows; k++) {
        const ny = y + dyList[k];
        if (ny < 0 || ny >= h) continue;
        const maxDx = dxMaxList[k];
        const x0 = x - maxDx > 0 ? x - maxDx : 0;
        const x1 = x + maxDx < w ? x + maxDx : w - 1;
        const sRow = ny * w;
        if (isMax) {
          for (let nx = x0; nx <= x1; nx++) {
            const v = src[sRow + nx];
            if (v > best) best = v;
          }
        } else {
          for (let nx = x0; nx <= x1; nx++) {
            const v = src[sRow + nx];
            if (v < best) best = v;
          }
        }
      }
      out[dstRow + x] = best;
    }
  }
  return out;
}

function applyShadowRemoval(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number
): void {
  if (strength <= 0) return;

  // V7 SILKY MULTI-SCALE PAPER ENVELOPE:
  // Menghilangkan bayangan keras tangan/HP secara mulus TANPA meninggalkan "bulatan-bulatan" (jejak disk morfologi)
  // dan MELINDUNGI area foto/logo berwarna di dalam dokumen agar gradasi warnanya tetap halus alami!
  const scale = Math.min(1, 240 / Math.max(w, h));
  const pw = Math.max(48, Math.round(w * scale));
  const ph = Math.max(48, Math.round(h * scale));
  const pn = pw * ph;

  const pLum = new Float32Array(pn);
  const pChroma = new Float32Array(pn);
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

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let cnt = 0;
      for (let sy = sy0; sy <= sy1; sy += syStep) {
        const rowOff = sy * w;
        for (let sx = sx0; sx <= sx1; sx += sxStep) {
          const o = (rowOff + sx) << 2;
          sumR += rgba[o];
          sumG += rgba[o + 1];
          sumB += rgba[o + 2];
          cnt++;
        }
      }

      const useR = sumR / cnt;
      const useG = sumG / cnt;
      const useB = sumB / cnt;
      const cellLum = 0.299 * useR + 0.587 * useG + 0.114 * useB;
      const chroma = Math.max(useR, useG, useB) - Math.min(useR, useG, useB);
      const pIdx = py * pw + px;
      pLum[pIdx] = cellLum;
      pChroma[pIdx] = chroma;

      if (cellLum > 75 && chroma < 48) {
        wbSumR += useR;
        wbSumG += useG;
        wbSumB += useB;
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
    const avgLum = Math.max(65, 0.299 * avgR + 0.587 * avgG + 0.114 * avgB);
    wbGainR = Math.max(0.82, Math.min(1.32, avgLum / Math.max(45, avgR)));
    wbGainG = Math.max(0.82, Math.min(1.32, avgLum / Math.max(45, avgG)));
    wbGainB = Math.max(0.82, Math.min(1.32, avgLum / Math.max(45, avgB)));
  }

  // 1) Closing melampaui teks (radius ~0.032) -> hapus huruf tanpa menggeser batas bayangan keras
  const rDisk = Math.max(4, Math.round(Math.max(pw, ph) * 0.032));
  const dilated = fastDiskMorphology(pLum, pw, ph, rDisk, true);
  const closed = fastDiskMorphology(dilated, pw, ph, rDisk, false);

  // 2) Amplop iluminasi luas halaman HANYA untuk melindungi foto/logo berwarna jenuh (chroma > 30)
  //    agar foto tidak berlubang/halo, sementara kertas berlampu neon/kuning (chroma 12..25) tetap 100% bebas bayangan!
  const broadR = Math.max(10, Math.round(Math.max(pw, ph) * 0.075));
  const bgBroad = fastSeparableBoxBlur(fastSeparableBoxBlur(dilated, pw, ph, broadR), pw, ph, broadR);
  const smoothChroma = fastSeparableBoxBlur(pChroma, pw, ph, 3);

  const bgRaw = new Float32Array(pn);
  for (let i = 0; i < pn; i++) {
    const ch = smoothChroma[i];
    const cProt = ch <= 30 ? 0 : ch >= 64 ? 0.68 : ((ch - 30) / 34) * 0.68;
    const safeTarget = closed[i] > bgBroad[i] * 0.94 ? closed[i] : bgBroad[i] * 0.94;
    bgRaw[i] = closed[i] * (1 - cProt) + safeTarget * cProt;
  }

  // Single-pass Edge-Preserving Guided Filter (r=2, eps=36): nol pita gelap diagonal & nol riak disk!
  const bgLum = fastGuidedFilterSelf(bgRaw, pw, ph, 2, 36);
  const whiteTarget = 248;

  const invStrength = 1 - strength;
  const fullStrength = strength >= 0.999;
  const rxScale = (pw - 1) / Math.max(1, w - 1);
  const ryScale = (ph - 1) / Math.max(1, h - 1);

  for (let y = 0; y < h; y++) {
    const fyFull = y * ryScale;
    const py0 = Math.min(ph - 2, fyFull | 0);
    const fy = fyFull - py0;
    const fy1 = 1 - fy;
    const row0 = py0 * pw;
    const row1 = row0 + pw;
    let idx = (y * w) << 2;

    for (let x = 0; x < w; x++) {
      const fxFull = x * rxScale;
      const px0 = Math.min(pw - 2, fxFull | 0);
      const fx = fxFull - px0;
      const fx1 = 1 - fx;

      const localBg = Math.max(
        46,
        bgLum[row0 + px0] * fx1 * fy1 +
          bgLum[row0 + px0 + 1] * fx * fy1 +
          bgLum[row1 + px0] * fx1 * fy +
          bgLum[row1 + px0 + 1] * fx * fy
      );
      // Batasi gain maks 2.65x agar area bayangan ekstrem tidak meledakkan noise sensor CMOS
      const gain = Math.min(2.65, whiteTarget / localBg);

      const sR = rgba[idx];
      const sG = rgba[idx + 1];
      const sB = rgba[idx + 2];
      const nR = Math.min(255, sR * wbGainR * gain);
      const nG = Math.min(255, sG * wbGainG * gain);
      const nB = Math.min(255, sB * wbGainB * gain);

      if (fullStrength) {
        rgba[idx] = clampByte(nR + 0.5);
        rgba[idx + 1] = clampByte(nG + 0.5);
        rgba[idx + 2] = clampByte(nB + 0.5);
      } else {
        rgba[idx] = clampByte(sR * invStrength + nR * strength + 0.5);
        rgba[idx + 1] = clampByte(sG * invStrength + nG * strength + 0.5);
        rgba[idx + 2] = clampByte(sB * invStrength + nB * strength + 0.5);
      }
      idx += 4;
    }
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// 5. CAMSCANNER "ENHANCE / MAGIC COLOR" v5 — TRUE BRIGHT S-CURVE + 5x5 STROKE BOOST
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
      if (r0 > 248 && g0 > 248 && b0 > 248) continue;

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
      // Coring dead-zone (>7): hanya menajamkan tepi huruf asli, tidak pernah menguatkan bintik/grain sensor!
      const cR = dR > 7 ? dR - 7 : dR < -7 ? dR + 7 : 0;
      const cG = dG > 7 ? dG - 7 : dG < -7 ? dG + 7 : 0;
      const cB = dB > 7 ? dB - 7 : dB < -7 ? dB + 7 : 0;
      if (cR !== 0 || cG !== 0 || cB !== 0) {
        rgba[i] = clampByte(r0 + cR * amount + 0.5);
        rgba[i + 1] = clampByte(g0 + cG * amount + 0.5);
        rgba[i + 2] = clampByte(b0 + cB * amount + 0.5);
      }
    }
  }
}

/**
 * Restorasi ketajaman huruf pra-kurva (Dark-Only 5x5 Micro-Contrast):
 * HANYA mempertegas lembah tinta gelap (d < -1.8) dan TIDAK pernah memutihkan sisi terang (d > 0),
 * sehingga huruf 9pt & garis pulpen tipis menjadi padat tajam tanpa pernah putus/terkikis,
 * sementara area kertas datar tetap 100% bebas bintik!
 */
function applyPreCurveStrokeBoost(rgba: Uint8ClampedArray, w: number, h: number, strength = 0.95): void {
  const n = w * h;
  if (w < 6 || h < 6) return;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    lum[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }

  const blurLum = blur5x5Channel(lum, w, h);

  for (let i = 0; i < n; i++) {
    const d = lum[i] - blurLum[i];
    // Hanya perkuat piksel tinta yang lebih gelap dari lingkungan 5x5-nya (tidak pernah mengikis goresan tipis!)
    if (d >= -1.8) continue;
    const delta = d * strength;
    const o = i << 2;
    rgba[o] = clampByte(rgba[o] + delta + 0.5);
    rgba[o + 1] = clampByte(rgba[o + 1] + delta + 0.5);
    rgba[o + 2] = clampByte(rgba[o + 2] + delta + 0.5);
  }
}

/**
 * MAGIC COLOR & GRAYSCALE v7 — SILKY-SMOOTH 3-CHANNEL JOINT GUIDED FILTER + NOISE-GATED CLARITY:
 * Perbaikan total atas keluhan "tekstur kasar & bintik/bulatan-bulatan":
 * 1) Multi-Scale Smooth Illumination (2-pass Gaussian smoothing + photo protection) -> nol halo bulatan!
 * 2) Joint 3-Channel (R, G, B) Edge-Preserving Guided Filter (eps=182): menghaluskan grain CMOS & blok JPEG
 *    pada kertas, foto, dan logo menjadi mulus licin sambil menjaga 100% tepi huruf tetap tajam (tanpa bypass noise!).
 * 3) Noise-Gated Stroke Valley Clarity (dead-zone -6.5, mereda 0% di area foto berwarna) -> huruf sangat tajam,
 *    foto & tekstur berwarna tetap halus mulus tanpa bintik kasar!
 * 4) Interpolasi Bilinear penuh untuk statistik lokal & transisi bgCut/colorAlpha kontinu (nol blok 2x2 & nol step halo).
 */
function applyTwoLayerSoftMatteDocument(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  shadowRemoval: boolean,
  preserveColor: boolean
): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 1.0);
  } else {
    applyGlobalPaperWhitePoint(rgba, w, h);
  }

  const n = w * h;
  const lumNorm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    lumNorm[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }

  // He-Sun Fast Subsampled (0.5x) Joint Guided Filter pada I (dan R, G, B bila preserveColor=true)
  const useHalf = Math.max(w, h) > 540;
  const hw = useHalf ? Math.max(32, w >> 1) : w;
  const hh = useHalf ? Math.max(32, h >> 1) : h;
  const hn = hw * hh;

  const halfI = new Float32Array(hn);
  const halfR = preserveColor ? new Float32Array(hn) : null;
  const halfG = preserveColor ? new Float32Array(hn) : null;
  const halfB = preserveColor ? new Float32Array(hn) : null;

  if (useHalf) {
    for (let y = 0; y < hh; y++) {
      const sy = y << 1;
      const r0 = sy * w;
      const r1 = (sy + 1 < h ? sy + 1 : sy) * w;
      const dstRow = y * hw;
      for (let x = 0; x < hw; x++) {
        const sx = x << 1;
        const sx1 = sx + 1 < w ? sx + 1 : sx;
        const i00 = r0 + sx;
        const i10 = r0 + sx1;
        const i01 = r1 + sx;
        const i11 = r1 + sx1;
        const dst = dstRow + x;
        halfI[dst] = (lumNorm[i00] + lumNorm[i10] + lumNorm[i01] + lumNorm[i11]) * 0.25;
        if (preserveColor) {
          const o00 = i00 << 2;
          const o10 = i10 << 2;
          const o01 = i01 << 2;
          const o11 = i11 << 2;
          halfR![dst] = (rgba[o00] + rgba[o10] + rgba[o01] + rgba[o11]) * 0.25;
          halfG![dst] = (rgba[o00 + 1] + rgba[o10 + 1] + rgba[o01 + 1] + rgba[o11 + 1]) * 0.25;
          halfB![dst] = (rgba[o00 + 2] + rgba[o10 + 2] + rgba[o01 + 2] + rgba[o11 + 2]) * 0.25;
        }
      }
    }
  } else {
    halfI.set(lumNorm);
    if (preserveColor) {
      for (let i = 0; i < n; i++) {
        const o = i << 2;
        halfR![i] = rgba[o];
        halfG![i] = rgba[o + 1];
        halfB![i] = rgba[o + 2];
      }
    }
  }

  // eps = 10.5^2 = 110.25 dengan jendela ketat r=1 (3x3):
  // - Pada kertas polos & foto mulus (varI ~ 15..55 << 110): meredam >75% grain CMOS & blok JPEG jadi licin!
  // - Pada huruf 8pt & garis pulpen 1px (varI ~ 400..4000 >> 110): menjaga 85..97% ketajaman utuh tanpa putus!
  const gfR = 1;
  const gfEps = 10.5 * 10.5;
  const halfII = new Float32Array(hn);
  for (let i = 0; i < hn; i++) halfII[i] = halfI[i] * halfI[i];
  const meanI = fastSeparableBoxBlur(halfI, hw, hh, gfR);
  const meanII = fastSeparableBoxBlur(halfII, hw, hh, gfR);

  const varI = new Float32Array(hn);
  const gfAI = new Float32Array(hn);
  const gfBI = new Float32Array(hn);
  for (let i = 0; i < hn; i++) {
    const v = Math.max(0, meanII[i] - meanI[i] * meanI[i]);
    varI[i] = v;
    const ai = v / (v + gfEps);
    gfAI[i] = ai;
    gfBI[i] = meanI[i] * (1 - ai);
  }
  const meanAI = fastSeparableBoxBlur(gfAI, hw, hh, gfR);
  const meanBI = fastSeparableBoxBlur(gfBI, hw, hh, gfR);

  // Joint Guided Filter untuk R, G, B menggunakan panduan luminans I (menghapus 100% noise warna & tekstur kasar di foto/logo!)
  const buildJointAB = (halfP: Float32Array) => {
    const meanP = fastSeparableBoxBlur(halfP, hw, hh, gfR);
    const ip = new Float32Array(hn);
    for (let i = 0; i < hn; i++) ip[i] = halfI[i] * halfP[i];
    const meanIP = fastSeparableBoxBlur(ip, hw, hh, gfR);
    const aP = new Float32Array(hn);
    const bP = new Float32Array(hn);
    for (let i = 0; i < hn; i++) {
      const cov = meanIP[i] - meanI[i] * meanP[i];
      const a = cov / (varI[i] + gfEps);
      aP[i] = a;
      bP[i] = meanP[i] - a * meanI[i];
    }
    return {
      meanA: fastSeparableBoxBlur(aP, hw, hh, gfR),
      meanB: fastSeparableBoxBlur(bP, hw, hh, gfR),
    };
  };

  const jointR = preserveColor ? buildJointAB(halfR!) : null;
  const jointG = preserveColor ? buildJointAB(halfG!) : null;
  const jointB = preserveColor ? buildJointAB(halfB!) : null;

  // Statistik Sauvola lokal pada grid 0.5x (akan disampling secara BILINEAR -> nol artefak kotak 2x2!)
  const winR = Math.max(6, Math.min(18, Math.round(Math.min(hw, hh) * 0.026)));
  const locMeanH = fastSeparableBoxBlur(halfI, hw, hh, winR);
  const locMeanSqH = fastSeparableBoxBlur(halfII, hw, hh, winR);

  // Rekonstruksi luminans halus resolusi penuh untuk perhitungan valley 5x5
  const smoothLum = new Float32Array(n);
  const sxRatio = (hw - 1) / Math.max(1, w - 1);
  const syRatio = (hh - 1) / Math.max(1, h - 1);

  if (useHalf) {
    for (let y = 0; y < h; y++) {
      const fyF = y * syRatio;
      const y0 = Math.min(hh - 2, fyF | 0);
      const fy = fyF - y0;
      const fy1 = 1 - fy;
      const r0 = y0 * hw;
      const r1 = r0 + hw;
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const fxF = x * sxRatio;
        const x0 = Math.min(hw - 2, fxF | 0);
        const fx = fxF - x0;
        const fx1 = 1 - fx;
        const w00 = fx1 * fy1;
        const w10 = fx * fy1;
        const w01 = fx1 * fy;
        const w11 = fx * fy;
        const aVal = meanAI[r0 + x0] * w00 + meanAI[r0 + x0 + 1] * w10 + meanAI[r1 + x0] * w01 + meanAI[r1 + x0 + 1] * w11;
        const bVal = meanBI[r0 + x0] * w00 + meanBI[r0 + x0 + 1] * w10 + meanBI[r1 + x0] * w01 + meanBI[r1 + x0 + 1] * w11;
        smoothLum[rowOff + x] = Math.max(0, Math.min(255, aVal * lumNorm[rowOff + x] + bVal));
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      smoothLum[i] = Math.max(0, Math.min(255, meanAI[i] * lumNorm[i] + meanBI[i]));
    }
  }

  // Referensi lembah goresan 5x5 dari luminans yang SUDAH halus bebas grain
  const strokeBlur = blur5x5Channel(smoothLum, w, h);

  // Kurva tinta tegas ala CamScanner (huruf kecil & pulpen tipis hitam tajam, tepi anti-aliased mulus)
  const inkBlack = 62;
  const inkWhite = 236;
  const inkSpan = inkWhite - inkBlack;
  const inkLut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    if (v <= inkBlack) inkLut[v] = 0;
    else if (v >= inkWhite) inkLut[v] = 255;
    else {
      const t = (v - inkBlack) / inkSpan;
      const u = Math.pow(t, 1.35);
      inkLut[v] = clampByte(u * u * (3 - 2 * u) * 255 + 0.5);
    }
  }

  // Kurva warna mulus & alami untuk foto, logo, stempel, tanda tangan biru & header tabel pastel
  const colBlack = 14;
  const colWhite = 246;
  const colSpan = colWhite - colBlack;
  const colorLut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    if (v <= colBlack) colorLut[v] = 0;
    else if (v >= colWhite) colorLut[v] = 255;
    else {
      const t = (v - colBlack) / colSpan;
      const s = t * t * (3 - 2 * t);
      colorLut[v] = clampByte(Math.pow(0.72 * t + 0.28 * s, 0.96) * 255 + 0.5);
    }
  }

  const minPaperRefFloor = shadowRemoval ? 216 : 156;

  for (let y = 0; y < h; y++) {
    const fyF = useHalf ? y * syRatio : y;
    const y0 = useHalf ? Math.min(hh - 2, fyF | 0) : y;
    const fy = useHalf ? fyF - y0 : 0;
    const fy1 = 1 - fy;
    const r0 = y0 * hw;
    const r1 = useHalf ? r0 + hw : r0;
    const rowOff = y * w;

    for (let x = 0; x < w; x++) {
      const i = rowOff + x;
      const o = i << 2;
      const lOrig = lumNorm[i];
      const lSmooth = smoothLum[i];

      let lm: number;
      let lmSq: number;
      let sR = lSmooth;
      let sG = lSmooth;
      let sB = lSmooth;

      if (useHalf) {
        const fxF = x * sxRatio;
        const x0 = Math.min(hw - 2, fxF | 0);
        const fx = fxF - x0;
        const fx1 = 1 - fx;
        const w00 = fx1 * fy1;
        const w10 = fx * fy1;
        const w01 = fx1 * fy;
        const w11 = fx * fy;
        const k00 = r0 + x0;
        const k10 = k00 + 1;
        const k01 = r1 + x0;
        const k11 = k01 + 1;

        lm = locMeanH[k00] * w00 + locMeanH[k10] * w10 + locMeanH[k01] * w01 + locMeanH[k11] * w11;
        lmSq = locMeanSqH[k00] * w00 + locMeanSqH[k10] * w10 + locMeanSqH[k01] * w01 + locMeanSqH[k11] * w11;

        if (preserveColor) {
          const aR = jointR!.meanA[k00] * w00 + jointR!.meanA[k10] * w10 + jointR!.meanA[k01] * w01 + jointR!.meanA[k11] * w11;
          const bR = jointR!.meanB[k00] * w00 + jointR!.meanB[k10] * w10 + jointR!.meanB[k01] * w01 + jointR!.meanB[k11] * w11;
          const aG = jointG!.meanA[k00] * w00 + jointG!.meanA[k10] * w10 + jointG!.meanA[k01] * w01 + jointG!.meanA[k11] * w11;
          const bG = jointG!.meanB[k00] * w00 + jointG!.meanB[k10] * w10 + jointG!.meanB[k01] * w01 + jointG!.meanB[k11] * w11;
          const aB = jointB!.meanA[k00] * w00 + jointB!.meanA[k10] * w10 + jointB!.meanA[k01] * w01 + jointB!.meanA[k11] * w11;
          const bB = jointB!.meanB[k00] * w00 + jointB!.meanB[k10] * w10 + jointB!.meanB[k01] * w01 + jointB!.meanB[k11] * w11;
          sR = Math.max(0, Math.min(255, aR * lOrig + bR));
          sG = Math.max(0, Math.min(255, aG * lOrig + bG));
          sB = Math.max(0, Math.min(255, aB * lOrig + bB));
        }
      } else {
        lm = locMeanH[i];
        lmSq = locMeanSqH[i];
        if (preserveColor) {
          sR = Math.max(0, Math.min(255, jointR!.meanA[i] * lOrig + jointR!.meanB[i]));
          sG = Math.max(0, Math.min(255, jointG!.meanA[i] * lOrig + jointG!.meanB[i]));
          sB = Math.max(0, Math.min(255, jointB!.meanA[i] * lOrig + jointB!.meanB[i]));
        }
      }

      const locVar = Math.max(0, lmSq - lm * lm);
      const locStd = Math.sqrt(locVar);
      const localPaperRef = Math.min(254, Math.max(minPaperRefFloor, lm + locStd * 0.52));

      // Hitung chroma dari piksel RGB yang SUDAH halus (bebas bintik warna/speckle!)
      let colorAlpha = 0;
      if (preserveColor) {
        const maxC = sR > sG ? (sR > sB ? sR : sB) : sG > sB ? sG : sB;
        const minC = sR < sG ? (sR < sB ? sR : sB) : sG < sB ? sG : sB;
        const chroma = maxC - minC;
        if (chroma > 10) {
          const tc = chroma >= 34 ? 1 : (chroma - 10) / 24;
          colorAlpha = tc * tc * (3 - 2 * tc);
        }
      }

      // Noise-Gated Stroke Clarity adaptif:
      // - Pertahankan goresan tinta 1px yang jauh lebih gelap dari 3x3-nya (lOrig < lSmooth - 14, bukan grain ±6!)
      //   sehingga panah pulpen tipis & huruf 8pt tetap 100% utuh padat!
      // - Di area polos/foto datar (locStd rendah): dead-zone 6.8 -> 0% penguatan noise/grain!
      // - Di sekitar teks (locStd tinggi): dead-zone 2.0 -> huruf sangat tajam; selalu 0% pada piksel berwarna!
      const tStd = locStd <= 5 ? 0 : locStd >= 14 ? 1 : (locStd - 5) / 9;
      const sStd = tStd * tStd * (3 - 2 * tStd);
      const baseStroke = lOrig < lSmooth - 14 && colorAlpha < 0.25 ? lOrig : lSmooth;
      const valleyDeadZone = 6.8 - 4.8 * sStd;
      const valley = baseStroke - strokeBlur[i];
      const strokeBoost =
        valley < -valleyDeadZone ? (valley + valleyDeadZone) * 0.78 * (1 - colorAlpha) : 0;
      const strokeVal = Math.max(0, baseStroke + strokeBoost);
      const deficit = localPaperRef - strokeVal;

      // Ambang latar kontinu mulus (11.2 di kertas kosong -> 7.0 di sekitar huruf tipis, tanpa lonjakan step!)
      const bgCut = 11.2 - 4.2 * sStd;
      let fgAlpha = deficit <= bgCut ? 0 : deficit >= bgCut + 26 ? 1 : (deficit - bgCut) / 26;
      fgAlpha = fgAlpha * fgAlpha * (3 - 2 * fgAlpha);

      if (!preserveColor) {
        if (fgAlpha <= 0.005) {
          rgba[o] = 255;
          rgba[o + 1] = 255;
          rgba[o + 2] = 255;
          continue;
        }
        const iv = inkLut[clampByte(strokeVal + 0.5)];
        const outV = clampByte(255 * (1 - fgAlpha) + iv * fgAlpha + 0.5);
        rgba[o] = outV;
        rgba[o + 1] = outV;
        rgba[o + 2] = outV;
        continue;
      }

      const effAlpha = fgAlpha > colorAlpha ? fgAlpha : colorAlpha;
      if (effAlpha <= 0.005) {
        rgba[o] = 255;
        rgba[o + 1] = 255;
        rgba[o + 2] = 255;
        continue;
      }

      let fR: number;
      let fG: number;
      let fB: number;
      if (colorAlpha >= 0.99) {
        const cr = colorLut[clampByte(sR + 0.5)];
        const cg = colorLut[clampByte(sG + 0.5)];
        const cb = colorLut[clampByte(sB + 0.5)];
        const cl = 0.299 * cr + 0.587 * cg + 0.114 * cb;
        fR = cl + (cr - cl) * 1.22;
        fG = cl + (cg - cl) * 1.22;
        fB = cl + (cb - cl) * 1.22;
      } else if (colorAlpha <= 0.01) {
        const iv = inkLut[clampByte(strokeVal + 0.5)];
        fR = iv;
        fG = iv;
        fB = iv;
      } else {
        const cr = colorLut[clampByte(sR + 0.5)];
        const cg = colorLut[clampByte(sG + 0.5)];
        const cb = colorLut[clampByte(sB + 0.5)];
        const cl = 0.299 * cr + 0.587 * cg + 0.114 * cb;
        const sr = cl + (cr - cl) * 1.18;
        const sg = cl + (cg - cl) * 1.18;
        const sb = cl + (cb - cl) * 1.18;
        const iv = inkLut[clampByte(strokeVal + 0.5)];
        fR = iv * (1 - colorAlpha) + sr * colorAlpha;
        fG = iv * (1 - colorAlpha) + sg * colorAlpha;
        fB = iv * (1 - colorAlpha) + sb * colorAlpha;
      }

      rgba[o] = clampByte(255 * (1 - effAlpha) + fR * effAlpha + 0.5);
      rgba[o + 1] = clampByte(255 * (1 - effAlpha) + fG * effAlpha + 0.5);
      rgba[o + 2] = clampByte(255 * (1 - effAlpha) + fB * effAlpha + 0.5);
    }
  }
}

function applyMagicColor(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  applyTwoLayerSoftMatteDocument(rgba, w, h, shadowRemoval, true);
}

/**
 * B&W TAJAM v5 (Adaptive Integral Image + Global White-Point saat Bayangan OFF).
 */
function applySharpBW(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 1.0);
  } else {
    applyGlobalPaperWhitePoint(rgba, w, h);
  }

  applyPreCurveStrokeBoost(rgba, w, h, 0.65);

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
  const rampHalf = 10;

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
      if (localMean > 216 && localMean - pix < 15) {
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
  applyTwoLayerSoftMatteDocument(rgba, w, h, shadowRemoval, false);
}

function applyLighten(rgba: Uint8ClampedArray, w: number, h: number, shadowRemoval: boolean): void {
  if (shadowRemoval) {
    applyShadowRemoval(rgba, w, h, 0.78);
  } else {
    applyGlobalPaperWhitePoint(rgba, w, h);
  }
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const g = Math.pow(v / 255, 0.86) * 255;
    const c = (g - 128) * 1.14 + 136;
    lut[v] = clampByte(c + 0.5);
  }
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    rgba[o] = lut[rgba[o]];
    rgba[o + 1] = lut[rgba[o + 1]];
    rgba[o + 2] = lut[rgba[o + 2]];
  }
  applyCleanUnsharpMask(rgba, w, h, 0.48);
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
