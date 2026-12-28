/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  RotateCw,
  Scan,
  X,
} from 'lucide-react';
import {
  FULL_FRAME_CORNERS,
  type NormalizedPoint,
  type PageRotation,
  type QuadCorners,
  type WorkingScanPage,
} from '../../types/scanner';

interface CornerCropEditorProps {
  pages: WorkingScanPage[];
  initialIndex?: number;
  onUpdatePageCorners: (pageId: string, corners: QuadCorners, rotation?: PageRotation) => void;
  onDone: () => void;
  onCancel?: () => void;
}

const CORNER_LABELS = ['Sudut Kiri Atas', 'Sudut Kanan Atas', 'Sudut Kanan Bawah', 'Sudut Kiri Bawah'];
const EDGE_LABELS = ['Sisi Atas', 'Sisi Kanan', 'Sisi Bawah', 'Sisi Kiri'];

type DragTarget =
  | { kind: 'corner'; idx: number }
  | {
      kind: 'edge';
      idx: number; // 0=Top(0-1), 1=Right(1-2), 2=Bottom(2-3), 3=Left(3-0)
      startClientX: number;
      startClientY: number;
      startCorners: QuadCorners;
    };

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function isQuadSane(q: QuadCorners): boolean {
  // Pastikan quad tetap cembung & tidak melipat/terlalu kecil (<6% sisi)
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.06) return false;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-5) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

export default function CornerCropEditor({
  pages,
  initialIndex = 0,
  onUpdatePageCorners,
  onDone,
  onCancel,
}: CornerCropEditorProps) {
  const [activeIdx, setActiveIdx] = useState(() =>
    Math.max(0, Math.min(pages.length - 1, initialIndex))
  );
  const activePage = pages[activeIdx] || pages[0];

  const [corners, setCorners] = useState<QuadCorners>(() => activePage?.corners || FULL_FRAME_CORNERS);
  const [rotation, setRotation] = useState<PageRotation>(() => activePage?.rotation || 0);
  const [activeDrag, setActiveDrag] = useState<DragTarget | null>(null);
  const [imgRect, setImgRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [imageUrl, setImageUrl] = useState<string>('');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cornersRef = useRef<QuadCorners>(corners);
  cornersRef.current = corners;
  const activeDragRef = useRef<DragTarget | null>(activeDrag);
  activeDragRef.current = activeDrag;

  const pendingClientPosRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!activePage) return;
    setCorners(activePage.corners);
    cornersRef.current = activePage.corners;
    setRotation(activePage.rotation);
  }, [activePage?.id]);

  useEffect(() => {
    if (!activePage?.originalBlob) return;
    const url = URL.createObjectURL(activePage.originalBlob);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [activePage?.originalBlob]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  const measureImageBounds = useCallback(() => {
    const container = containerRef.current;
    const img = imgRef.current;
    if (!container || !img) return;
    const cRect = container.getBoundingClientRect();
    const iRect = img.getBoundingClientRect();
    if (iRect.width > 10 && iRect.height > 10) {
      setImgRect({
        left: iRect.left - cRect.left,
        top: iRect.top - cRect.top,
        width: iRect.width,
        height: iRect.height,
      });
    }
  }, []);

  useEffect(() => {
    measureImageBounds();
    window.addEventListener('resize', measureImageBounds);
    return () => window.removeEventListener('resize', measureImageBounds);
  }, [measureImageBounds, imageUrl]);

  // Titik fokus kaca pembesar (sudut aktif atau titik tengah sisi aktif)
  const loupeFocusPoint = useMemo<NormalizedPoint | null>(() => {
    if (!activeDrag) return null;
    if (activeDrag.kind === 'corner') {
      return corners[activeDrag.idx];
    }
    const a = corners[activeDrag.idx];
    const b = corners[(activeDrag.idx + 1) % 4];
    return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
  }, [activeDrag, corners]);

  const drawLoupe = useCallback((drag: DragTarget, quad: QuadCorners) => {
    const canvas = loupeCanvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !img.complete || img.naturalWidth === 0) return;

    const focusPt =
      drag.kind === 'corner'
        ? quad[drag.idx]
        : {
            x: (quad[drag.idx].x + quad[(drag.idx + 1) % 4].x) * 0.5,
            y: (quad[drag.idx].y + quad[(drag.idx + 1) % 4].y) * 0.5,
          };

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = 116;
    const targetPx = Math.round(size * dpr);
    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);

    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    const zoomSpan = Math.max(84, Math.min(natW, natH) * 0.16);
    const sx = focusPt.x * natW - zoomSpan * 0.5;
    const sy = focusPt.y * natH - zoomSpan * 0.5;

    ctx.drawImage(img, sx, sy, zoomSpan, zoomSpan, 0, 0, size, size);

    const scale = size / zoomSpan;
    const toLoupe = (p: NormalizedPoint) => ({
      x: (p.x * natW - sx) * scale,
      y: (p.y * natH - sy) * scale,
    });

    ctx.strokeStyle = 'rgba(16, 185, 129, 0.95)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (drag.kind === 'corner') {
      const pPrev = toLoupe(quad[(drag.idx + 3) % 4]);
      const pCur = toLoupe(quad[drag.idx]);
      const pNext = toLoupe(quad[(drag.idx + 1) % 4]);
      ctx.moveTo(pPrev.x, pPrev.y);
      ctx.lineTo(pCur.x, pCur.y);
      ctx.lineTo(pNext.x, pNext.y);
    } else {
      const pA = toLoupe(quad[drag.idx]);
      const pB = toLoupe(quad[(drag.idx + 1) % 4]);
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
    }
    ctx.stroke();

    const mid = size * 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(mid - 13, mid);
    ctx.lineTo(mid - 4, mid);
    ctx.moveTo(mid + 4, mid);
    ctx.lineTo(mid + 13, mid);
    ctx.moveTo(mid, mid - 13);
    ctx.lineTo(mid, mid - 4);
    ctx.moveTo(mid, mid + 4);
    ctx.lineTo(mid, mid + 13);
    ctx.stroke();

    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(mid, mid, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }, []);

  useEffect(() => {
    if (activeDrag) {
      drawLoupe(activeDrag, corners);
    }
  }, [activeDrag, corners, drawLoupe]);

  const commitCurrentPage = useCallback(
    (nextCorners: QuadCorners, nextRot: PageRotation) => {
      if (!activePage) return;
      onUpdatePageCorners(activePage.id, nextCorners, nextRot);
    },
    [activePage, onUpdatePageCorners]
  );

  const flushDragPosition = useCallback(() => {
    rafIdRef.current = null;
    const pos = pendingClientPosRef.current;
    const drag = activeDragRef.current;
    if (!pos || !drag) return;
    pendingClientPosRef.current = null;

    const img = imgRef.current;
    if (!img) return;
    const iRect = img.getBoundingClientRect();
    if (iRect.width <= 0 || iRect.height <= 0) return;

    if (drag.kind === 'corner') {
      const nx = clamp01((pos.clientX - iRect.left) / iRect.width);
      const ny = clamp01((pos.clientY - iRect.top) / iRect.height);
      const prev = cornersRef.current;
      const candidate: QuadCorners = [
        { ...prev[0] },
        { ...prev[1] },
        { ...prev[2] },
        { ...prev[3] },
      ];
      candidate[drag.idx] = { x: nx, y: ny };
      if (isQuadSane(candidate)) {
        cornersRef.current = candidate;
        setCorners(candidate);
      }
      return;
    }

    // Geser Sisi: geser kedua sudut pada sisi sejajar garis normal sisi tersebut (rapi & lurus!)
    const iA = drag.idx;
    const iB = (drag.idx + 1) % 4;
    const base = drag.startCorners;
    const dx = (pos.clientX - drag.startClientX) / iRect.width;
    const dy = (pos.clientY - drag.startClientY) / iRect.height;

    const ex = (base[iB].x - base[iA].x) * iRect.width;
    const ey = (base[iB].y - base[iA].y) * iRect.height;
    const eLen = Math.hypot(ex, ey);
    if (eLen < 1) return;

    // Vektor normal tegak lurus sisi dalam ruang piksel lalu konversi balik ke ruang ternormalisasi
    const nxPx = -ey / eLen;
    const nyPx = ex / eLen;
    const shiftPx = (pos.clientX - drag.startClientX) * nxPx + (pos.clientY - drag.startClientY) * nyPx;

    const shiftX = (nxPx * shiftPx) / iRect.width;
    const shiftY = (nyPx * shiftPx) / iRect.height;

    // Gunakan proyeksi normal jika jelas, atau langsung clamp
    const applyDx = Number.isFinite(shiftX) ? shiftX : dx;
    const applyDy = Number.isFinite(shiftY) ? shiftY : dy;

    const candidate: QuadCorners = [
      { ...base[0] },
      { ...base[1] },
      { ...base[2] },
      { ...base[3] },
    ];
    candidate[iA] = { x: clamp01(base[iA].x + applyDx), y: clamp01(base[iA].y + applyDy) };
    candidate[iB] = { x: clamp01(base[iB].x + applyDx), y: clamp01(base[iB].y + applyDy) };

    if (isQuadSane(candidate)) {
      cornersRef.current = candidate;
      setCorners(candidate);
    }
  }, []);

  const schedulePointerMove = useCallback(
    (clientX: number, clientY: number) => {
      pendingClientPosRef.current = { clientX, clientY };
      if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(flushDragPosition);
      }
    },
    [flushDragPosition]
  );

  const handleCornerPointerDown = (idx: number, e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const drag: DragTarget = { kind: 'corner', idx };
    activeDragRef.current = drag;
    setActiveDrag(drag);
    schedulePointerMove(e.clientX, e.clientY);
  };

  const handleEdgePointerDown = (idx: number, e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const snapshot: QuadCorners = [
      { ...cornersRef.current[0] },
      { ...cornersRef.current[1] },
      { ...cornersRef.current[2] },
      { ...cornersRef.current[3] },
    ];
    const drag: DragTarget = {
      kind: 'edge',
      idx,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCorners: snapshot,
    };
    activeDragRef.current = drag;
    setActiveDrag(drag);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!activeDragRef.current) return;
    e.preventDefault();
    schedulePointerMove(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!activeDragRef.current) return;
    e.preventDefault();
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      flushDragPosition();
    }
    activeDragRef.current = null;
    setActiveDrag(null);
    commitCurrentPage(cornersRef.current, rotation);
  };

  const handleResetAuto = () => {
    if (!activePage) return;
    const auto = activePage.autoDetectedCorners;
    cornersRef.current = auto;
    setCorners(auto);
    commitCurrentPage(auto, rotation);
  };

  const handleFullFrame = () => {
    cornersRef.current = FULL_FRAME_CORNERS;
    setCorners(FULL_FRAME_CORNERS);
    commitCurrentPage(FULL_FRAME_CORNERS, rotation);
  };

  const handleRotate90 = () => {
    const nextRot = (((rotation + 90) % 360) as PageRotation);
    setRotation(nextRot);
    commitCurrentPage(cornersRef.current, nextRot);
  };

  const handleSwitchPage = (nextIndex: number) => {
    commitCurrentPage(cornersRef.current, rotation);
    setActiveIdx(Math.max(0, Math.min(pages.length - 1, nextIndex)));
  };

  const handleFinish = () => {
    commitCurrentPage(cornersRef.current, rotation);
    onDone();
  };

  const loupePositionStyle = useMemo<React.CSSProperties>(() => {
    if (!loupeFocusPoint || !imgRect) return {};
    const px = imgRect.left + loupeFocusPoint.x * imgRect.width;
    const py = imgRect.top + loupeFocusPoint.y * imgRect.height;
    const showRight = loupeFocusPoint.x < 0.5;
    const showBelow = py < 145;
    const maxLeft = (containerRef.current?.clientWidth || 360) - 130;
    return {
      left: Math.max(12, Math.min(px + (showRight ? 26 : -142), maxLeft)),
      top: showBelow ? py + 30 : py - 142,
    };
  }, [loupeFocusPoint, imgRect]);

  if (!activePage) return null;

  const polygonPoints = imgRect
    ? corners
        .map((p) => `${imgRect.left + p.x * imgRect.width},${imgRect.top + p.y * imgRect.height}`)
        .join(' ')
    : '';

  // Hitung posisi & rotasi 4 handle sisi tengah (Atas, Kanan, Bawah, Kiri)
  const edgeHandles = imgRect
    ? [0, 1, 2, 3].map((edgeIdx) => {
        const a = corners[edgeIdx];
        const b = corners[(edgeIdx + 1) % 4];
        const ax = imgRect.left + a.x * imgRect.width;
        const ay = imgRect.top + a.y * imgRect.height;
        const bx = imgRect.left + b.x * imgRect.width;
        const by = imgRect.top + b.y * imgRect.height;
        const angleDeg = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
        return {
          idx: edgeIdx,
          left: (ax + bx) * 0.5,
          top: (ay + by) * 0.5,
          angleDeg,
        };
      })
    : [];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 text-white flex flex-col select-none">
      {/* Top Bar */}
      <div className="px-3 sm:px-5 pt-[calc(0.65rem+env(safe-area-inset-top))] pb-2.5 bg-slate-900/95 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="h-9 w-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer active:scale-95"
              title="Batal"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          )}
          <h3 className="text-sm font-extrabold text-white">Rapikan Sudut &amp; Sisi</h3>
        </div>

        {pages.length > 1 && (
          <div className="flex items-center gap-1 bg-white/10 rounded-full px-1.5 py-0.5">
            <button
              type="button"
              disabled={activeIdx === 0}
              onClick={() => handleSwitchPage(activeIdx - 1)}
              className="p-1.5 rounded-full hover:bg-white/15 disabled:opacity-30 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-extrabold font-mono px-1.5">
              {activeIdx + 1}/{pages.length}
            </span>
            <button
              type="button"
              disabled={activeIdx >= pages.length - 1}
              onClick={() => handleSwitchPage(activeIdx + 1)}
              className="p-1.5 rounded-full hover:bg-white/15 disabled:opacity-30 cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handleFinish}
          className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold px-4 py-2 rounded-full cursor-pointer active:scale-95"
        >
          <Check className="h-4 w-4" />
          <span>Lanjut</span>
        </button>
      </div>

      {/* Full-Viewport Interactive Crop Area */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-0 bg-slate-950 flex items-center justify-center p-5 sm:p-8 overflow-hidden"
        style={{ touchAction: 'none' }}
      >
        {imageUrl && (
          <img
            ref={imgRef}
            src={imageUrl}
            alt="Dokumen"
            onLoad={measureImageBounds}
            draggable={false}
            className="max-w-full max-h-full object-contain rounded-sm pointer-events-none select-none"
          />
        )}

        {imgRect && (
          <svg className="absolute inset-0 w-full h-full pointer-events-none">
            <defs>
              <mask id="aksara-crop-mask">
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                <polygon points={polygonPoints} fill="black" />
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width="100%"
              height="100%"
              fill="rgba(2, 6, 23, 0.6)"
              mask="url(#aksara-crop-mask)"
            />
            <polygon
              points={polygonPoints}
              fill="rgba(16, 185, 129, 0.04)"
              stroke="#10b981"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {/* 4 Edge Midpoint Handles (Geser seluruh sisi Atas / Kanan / Bawah / Kiri) */}
        {edgeHandles.map((edge) => {
          const isDraggingThis = activeDrag?.kind === 'edge' && activeDrag.idx === edge.idx;
          return (
            <button
              key={`edge-${edge.idx}`}
              type="button"
              aria-label={EDGE_LABELS[edge.idx]}
              onPointerDown={(e) => handleEdgePointerDown(edge.idx, e)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => {
                activeDragRef.current = null;
                setActiveDrag(null);
              }}
              style={{
                left: `${edge.left}px`,
                top: `${edge.top}px`,
                transform: `translate(-50%, -50%) rotate(${edge.angleDeg}deg)`,
                touchAction: 'none',
              }}
              className="absolute w-14 h-10 flex items-center justify-center cursor-grab active:cursor-grabbing z-20 focus:outline-none"
            >
              <span
                className={`rounded-full border-2 border-white shadow-md transition-transform ${
                  isDraggingThis
                    ? 'w-9 h-3 bg-emerald-400 scale-110 ring-4 ring-emerald-400/35'
                    : 'w-7 h-2.5 bg-emerald-500'
                }`}
              />
            </button>
          );
        })}

        {/* 4 Corner Handles */}
        {imgRect &&
          corners.map((pt, idx) => {
            const left = imgRect.left + pt.x * imgRect.width;
            const top = imgRect.top + pt.y * imgRect.height;
            const isDraggingThis = activeDrag?.kind === 'corner' && activeDrag.idx === idx;

            return (
              <button
                key={`corner-${idx}`}
                type="button"
                aria-label={CORNER_LABELS[idx]}
                onPointerDown={(e) => handleCornerPointerDown(idx, e)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={() => {
                  activeDragRef.current = null;
                  setActiveDrag(null);
                }}
                style={{
                  left: `${left}px`,
                  top: `${top}px`,
                  touchAction: 'none',
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 w-14 h-14 flex items-center justify-center cursor-grab active:cursor-grabbing z-25 focus:outline-none"
              >
                <span
                  className={`rounded-full border-[3px] border-white shadow-lg ${
                    isDraggingThis
                      ? 'w-7 h-7 bg-emerald-400 ring-4 ring-emerald-400/35'
                      : 'w-5 h-5 bg-emerald-500'
                  }`}
                />
              </button>
            );
          })}

        {/* Magnifier Loupe (aktif baik saat geser sudut maupun geser sisi!) */}
        {activeDrag && imgRect && (
          <div style={loupePositionStyle} className="absolute z-30 pointer-events-none">
            <div className="w-[116px] h-[116px] rounded-full overflow-hidden border-[3px] border-emerald-400 shadow-2xl bg-slate-950">
              <canvas ref={loupeCanvasRef} className="w-full h-full block" />
            </div>
          </div>
        )}
      </div>

      {/* Bottom Thumb Toolbar */}
      <div className="px-4 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] bg-slate-900/95 border-t border-white/10 shrink-0">
        <div className="max-w-lg mx-auto grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handleResetAuto}
            className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/18 text-white text-xs font-bold cursor-pointer active:scale-95"
          >
            <Scan className="h-4 w-4 text-emerald-400" />
            <span>Auto</span>
          </button>
          <button
            type="button"
            onClick={handleFullFrame}
            className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/18 text-white text-xs font-bold cursor-pointer active:scale-95"
          >
            <Maximize2 className="h-4 w-4 text-white/80" />
            <span>Penuh</span>
          </button>
          <button
            type="button"
            onClick={handleRotate90}
            className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/18 text-white text-xs font-bold cursor-pointer active:scale-95"
          >
            <RotateCw className="h-4 w-4 text-white/80" />
            <span>{rotation ? `${rotation}°` : 'Putar'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
