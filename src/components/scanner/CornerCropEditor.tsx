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

const CORNER_LABELS = ['Kiri Atas', 'Kanan Atas', 'Kanan Bawah', 'Kiri Bawah'];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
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
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [imgRect, setImgRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [imageUrl, setImageUrl] = useState<string>('');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cornersRef = useRef<QuadCorners>(corners);
  cornersRef.current = corners;

  const pendingDragPosRef = useRef<{ idx: number; clientX: number; clientY: number } | null>(null);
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

  const drawLoupe = useCallback((idx: number, quad: QuadCorners) => {
    const canvas = loupeCanvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !img.complete || img.naturalWidth === 0) return;

    const pt = quad[idx];
    if (!pt) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = 120;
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
    const zoomSpan = Math.max(84, Math.min(natW, natH) * 0.15);
    const sx = pt.x * natW - zoomSpan * 0.5;
    const sy = pt.y * natH - zoomSpan * 0.5;

    ctx.drawImage(img, sx, sy, zoomSpan, zoomSpan, 0, 0, size, size);

    const prevPt = quad[(idx + 3) % 4];
    const nextPt = quad[(idx + 1) % 4];
    const scale = size / zoomSpan;
    const toLoupe = (p: NormalizedPoint) => ({
      x: (p.x * natW - sx) * scale,
      y: (p.y * natH - sy) * scale,
    });

    const pCur = toLoupe(pt);
    const pPrev = toLoupe(prevPt);
    const pNext = toLoupe(nextPt);

    ctx.strokeStyle = 'rgba(16, 185, 129, 0.95)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pPrev.x, pPrev.y);
    ctx.lineTo(pCur.x, pCur.y);
    ctx.lineTo(pNext.x, pNext.y);
    ctx.stroke();

    const mid = size * 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(mid - 14, mid);
    ctx.lineTo(mid - 4, mid);
    ctx.moveTo(mid + 4, mid);
    ctx.lineTo(mid + 14, mid);
    ctx.moveTo(mid, mid - 14);
    ctx.lineTo(mid, mid - 4);
    ctx.moveTo(mid, mid + 4);
    ctx.lineTo(mid, mid + 14);
    ctx.stroke();

    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(mid, mid, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }, []);

  useEffect(() => {
    if (draggingIdx !== null) {
      drawLoupe(draggingIdx, corners);
    }
  }, [draggingIdx, corners, drawLoupe]);

  const commitCurrentPage = useCallback(
    (nextCorners: QuadCorners, nextRot: PageRotation) => {
      if (!activePage) return;
      onUpdatePageCorners(activePage.id, nextCorners, nextRot);
    },
    [activePage, onUpdatePageCorners]
  );

  const flushDragPosition = useCallback(() => {
    rafIdRef.current = null;
    const pending = pendingDragPosRef.current;
    if (!pending) return;
    pendingDragPosRef.current = null;

    const img = imgRef.current;
    if (!img) return;
    const iRect = img.getBoundingClientRect();
    if (iRect.width <= 0 || iRect.height <= 0) return;

    const nx = clamp01((pending.clientX - iRect.left) / iRect.width);
    const ny = clamp01((pending.clientY - iRect.top) / iRect.height);

    const prev = cornersRef.current;
    const next: QuadCorners = [
      { ...prev[0] },
      { ...prev[1] },
      { ...prev[2] },
      { ...prev[3] },
    ];
    next[pending.idx] = { x: nx, y: ny };
    cornersRef.current = next;
    setCorners(next);
  }, []);

  const scheduleCornerMove = useCallback(
    (idx: number, clientX: number, clientY: number) => {
      pendingDragPosRef.current = { idx, clientX, clientY };
      if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(flushDragPosition);
      }
    },
    [flushDragPosition]
  );

  const handlePointerDownHandle = (idx: number, e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDraggingIdx(idx);
    scheduleCornerMove(idx, e.clientX, e.clientY);
  };

  const handlePointerMoveHandle = (idx: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (draggingIdx !== idx) return;
    e.preventDefault();
    scheduleCornerMove(idx, e.clientX, e.clientY);
  };

  const handlePointerUpHandle = (idx: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (draggingIdx !== idx) return;
    e.preventDefault();
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      flushDragPosition();
    }
    setDraggingIdx(null);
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
    if (draggingIdx === null || !imgRect) return {};
    const pt = corners[draggingIdx];
    const px = imgRect.left + pt.x * imgRect.width;
    const py = imgRect.top + pt.y * imgRect.height;
    const showRight = pt.x < 0.5;
    const showBelow = py < 145;
    const maxLeft = (containerRef.current?.clientWidth || 360) - 134;
    return {
      left: Math.max(12, Math.min(px + (showRight ? 28 : -148), maxLeft)),
      top: showBelow ? py + 32 : py - 146,
    };
  }, [draggingIdx, corners, imgRect]);

  if (!activePage) return null;

  const polygonPoints = imgRect
    ? corners
        .map((p) => `${imgRect.left + p.x * imgRect.width},${imgRect.top + p.y * imgRect.height}`)
        .join(' ')
    : '';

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
          <h3 className="text-sm font-extrabold text-white">Rapikan Sudut</h3>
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
              fill="rgba(16, 185, 129, 0.05)"
              stroke="#10b981"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {imgRect &&
          corners.map((pt, idx) => {
            const left = imgRect.left + pt.x * imgRect.width;
            const top = imgRect.top + pt.y * imgRect.height;
            const isActiveHandle = draggingIdx === idx;

            return (
              <button
                key={idx}
                type="button"
                aria-label={CORNER_LABELS[idx]}
                onPointerDown={(e) => handlePointerDownHandle(idx, e)}
                onPointerMove={(e) => handlePointerMoveHandle(idx, e)}
                onPointerUp={(e) => handlePointerUpHandle(idx, e)}
                onPointerCancel={() => setDraggingIdx(null)}
                style={{
                  left: `${left}px`,
                  top: `${top}px`,
                  touchAction: 'none',
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 w-14 h-14 flex items-center justify-center cursor-grab active:cursor-grabbing z-20 focus:outline-none"
              >
                <span
                  className={`rounded-full border-[3px] border-white shadow-lg ${
                    isActiveHandle
                      ? 'w-7 h-7 bg-emerald-400 ring-4 ring-emerald-400/35'
                      : 'w-5 h-5 bg-emerald-500'
                  }`}
                />
              </button>
            );
          })}

        {draggingIdx !== null && imgRect && (
          <div style={loupePositionStyle} className="absolute z-30 pointer-events-none">
            <div className="w-[120px] h-[120px] rounded-full overflow-hidden border-[3px] border-emerald-400 shadow-2xl bg-slate-950">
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
