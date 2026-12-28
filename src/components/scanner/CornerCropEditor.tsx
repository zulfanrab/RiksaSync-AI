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
  Sparkles,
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
  const activePageIdRef = useRef<string>(activePage?.id || '');

  // Sinkron saat pindah halaman
  useEffect(() => {
    if (!activePage) return;
    activePageIdRef.current = activePage.id;
    setCorners(activePage.corners);
    setRotation(activePage.rotation);
  }, [activePage?.id]);

  // Buat & bersihkan ObjectURL foto asli
  useEffect(() => {
    if (!activePage?.originalBlob) return;
    const url = URL.createObjectURL(activePage.originalBlob);
    setImageUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [activePage?.originalBlob]);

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

  // Render kaca pembesar (Magnifier Loupe) 2.8x secara presisi saat sudut digeser
  useEffect(() => {
    if (draggingIdx === null) return;
    const canvas = loupeCanvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !img.complete || img.naturalWidth === 0) return;

    const pt = corners[draggingIdx];
    if (!pt) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = 124;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);

    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    const zoomSpan = Math.max(90, Math.min(natW, natH) * 0.16);
    const srcCx = pt.x * natW;
    const srcCy = pt.y * natH;
    const sx = srcCx - zoomSpan * 0.5;
    const sy = srcCy - zoomSpan * 0.5;

    ctx.drawImage(img, sx, sy, zoomSpan, zoomSpan, 0, 0, size, size);

    // Gambar dua garis tepi dokumen di dalam loupe agar pelurusan pinggir kertas makin akurat
    const prevPt = corners[(draggingIdx + 3) % 4];
    const nextPt = corners[(draggingIdx + 1) % 4];
    const scaleX = size / zoomSpan;
    const scaleY = size / zoomSpan;
    const toLoupe = (p: NormalizedPoint) => ({
      x: (p.x * natW - sx) * scaleX,
      y: (p.y * natH - sy) * scaleY,
    });

    const pCur = toLoupe(pt);
    const pPrev = toLoupe(prevPt);
    const pNext = toLoupe(nextPt);

    ctx.strokeStyle = 'rgba(16, 185, 129, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pPrev.x, pPrev.y);
    ctx.lineTo(pCur.x, pCur.y);
    ctx.lineTo(pNext.x, pNext.y);
    ctx.stroke();

    // Crosshair presisi di tengah loupe
    const mid = size * 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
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
    ctx.arc(mid, mid, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }, [draggingIdx, corners]);

  const commitCurrentPage = useCallback(
    (nextCorners: QuadCorners, nextRot: PageRotation) => {
      if (!activePage) return;
      onUpdatePageCorners(activePage.id, nextCorners, nextRot);
    },
    [activePage, onUpdatePageCorners]
  );

  const updateCornerFromClientPos = useCallback(
    (idx: number, clientX: number, clientY: number) => {
      const container = containerRef.current;
      const img = imgRef.current;
      if (!container || !img) return;
      const iRect = img.getBoundingClientRect();
      if (iRect.width <= 0 || iRect.height <= 0) return;

      const nx = clamp01((clientX - iRect.left) / iRect.width);
      const ny = clamp01((clientY - iRect.top) / iRect.height);

      setCorners((prev) => {
        const next: QuadCorners = [
          { ...prev[0] },
          { ...prev[1] },
          { ...prev[2] },
          { ...prev[3] },
        ];
        next[idx] = { x: nx, y: ny };
        return next;
      });
    },
    []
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
    updateCornerFromClientPos(idx, e.clientX, e.clientY);
  };

  const handlePointerMoveHandle = (idx: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (draggingIdx !== idx) return;
    e.preventDefault();
    updateCornerFromClientPos(idx, e.clientX, e.clientY);
  };

  const handlePointerUpHandle = (idx: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (draggingIdx !== idx) return;
    e.preventDefault();
    setDraggingIdx(null);
    commitCurrentPage(corners, rotation);
  };

  const handleResetAuto = () => {
    if (!activePage) return;
    const auto = activePage.autoDetectedCorners;
    setCorners(auto);
    commitCurrentPage(auto, rotation);
  };

  const handleFullFrame = () => {
    setCorners(FULL_FRAME_CORNERS);
    commitCurrentPage(FULL_FRAME_CORNERS, rotation);
  };

  const handleRotate90 = () => {
    const nextRot = (((rotation + 90) % 360) as PageRotation);
    setRotation(nextRot);
    commitCurrentPage(corners, nextRot);
  };

  const handleSwitchPage = (nextIndex: number) => {
    commitCurrentPage(corners, rotation);
    setActiveIdx(Math.max(0, Math.min(pages.length - 1, nextIndex)));
  };

  const handleFinish = () => {
    commitCurrentPage(corners, rotation);
    onDone();
  };

  // Posisi Kaca Pembesar cerdas: selalu di atas/seberang sudut yang ditarik agar tidak tertutup jari
  const loupePositionStyle = useMemo<React.CSSProperties>(() => {
    if (draggingIdx === null || !imgRect) return {};
    const pt = corners[draggingIdx];
    const px = imgRect.left + pt.x * imgRect.width;
    const py = imgRect.top + pt.y * imgRect.height;
    const showRight = pt.x < 0.5;
    const showBelow = py < 145;
    return {
      left: Math.max(10, Math.min(px + (showRight ? 26 : -150), (containerRef.current?.clientWidth || 360) - 138)),
      top: showBelow ? py + 32 : py - 148,
    };
  }, [draggingIdx, corners, imgRect]);

  if (!activePage) return null;

  const polygonPoints = imgRect
    ? corners
        .map((p) => `${imgRect.left + p.x * imgRect.width},${imgRect.top + p.y * imgRect.height}`)
        .join(' ')
    : '';

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden flex flex-col">
      {/* Header */}
      <div className="px-4 py-3 sm:px-5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm sm:text-base font-extrabold text-slate-800 tracking-tight">
              Rapikan 4 Sudut Kertas
            </h3>
            {activePage.autoDetected ? (
              <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                <Sparkles className="h-3 w-3" /> Auto-Crop Terdeteksi
              </span>
            ) : (
              <span className="text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                Geser 4 titik ke ujung kertas
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 font-medium mt-0.5">
            Tarik lingkaran hijau di setiap sudut — kaca pembesar otomatis muncul di dekat jari.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {pages.length > 1 && (
            <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-xl px-1.5 py-1">
              <button
                type="button"
                disabled={activeIdx === 0}
                onClick={() => handleSwitchPage(activeIdx - 1)}
                className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                title="Halaman sebelumnya"
              >
                <ChevronLeft className="h-4 w-4 text-slate-700" />
              </button>
              <span className="text-xs font-extrabold text-slate-700 px-1.5 font-mono">
                {activeIdx + 1}/{pages.length}
              </span>
              <button
                type="button"
                disabled={activeIdx >= pages.length - 1}
                onClick={() => handleSwitchPage(activeIdx + 1)}
                className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                title="Halaman berikutnya"
              >
                <ChevronRight className="h-4 w-4 text-slate-700" />
              </button>
            </div>
          )}
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="p-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-500 cursor-pointer"
              title="Batal"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Crop Canvas Area */}
      <div
        ref={containerRef}
        className="relative bg-slate-900 select-none flex items-center justify-center p-4 sm:p-6 min-h-[380px] h-[56vh] sm:h-[62vh] overflow-hidden"
        style={{ touchAction: 'none' }}
      >
        {imageUrl && (
          <img
            ref={imgRef}
            src={imageUrl}
            alt="Foto dokumen sumber"
            onLoad={measureImageBounds}
            draggable={false}
            className="max-w-full max-h-full object-contain rounded-sm shadow-2xl pointer-events-none select-none"
          />
        )}

        {/* Darkened Outside Mask + Quad Lines SVG */}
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
              fill="rgba(2, 6, 23, 0.56)"
              mask="url(#aksara-crop-mask)"
            />
            <polygon
              points={polygonPoints}
              fill="rgba(16, 185, 129, 0.06)"
              stroke="#10b981"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {/* 4 Draggable Corner Handles (44px thumb target) */}
        {imgRect &&
          corners.map((pt, idx) => {
            const left = imgRect.left + pt.x * imgRect.width;
            const top = imgRect.top + pt.y * imgRect.height;
            const isActiveHandle = draggingIdx === idx;

            return (
              <button
                key={idx}
                type="button"
                aria-label={`Sudut ${CORNER_LABELS[idx]}`}
                onPointerDown={(e) => handlePointerDownHandle(idx, e)}
                onPointerMove={(e) => handlePointerMoveHandle(idx, e)}
                onPointerUp={(e) => handlePointerUpHandle(idx, e)}
                onPointerCancel={() => setDraggingIdx(null)}
                style={{
                  left: `${left}px`,
                  top: `${top}px`,
                  touchAction: 'none',
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center cursor-grab active:cursor-grabbing z-20 focus:outline-none"
              >
                <span
                  className={`rounded-full border-[3px] border-white shadow-lg transition-transform ${
                    isActiveHandle
                      ? 'w-7 h-7 bg-emerald-400 scale-110 ring-4 ring-emerald-400/40'
                      : 'w-5 h-5 bg-emerald-500 hover:scale-110'
                  }`}
                />
              </button>
            );
          })}

        {/* Magnifier Loupe (Kaca Pembesar) */}
        {draggingIdx !== null && imgRect && (
          <div
            style={loupePositionStyle}
            className="absolute z-30 pointer-events-none flex flex-col items-center gap-1"
          >
            <div className="w-[124px] h-[124px] rounded-full overflow-hidden border-[3px] border-emerald-400 shadow-2xl ring-4 ring-slate-950/60 bg-slate-950">
              <canvas ref={loupeCanvasRef} className="w-full h-full block" />
            </div>
            <span className="bg-slate-950/85 text-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-500/40">
              {CORNER_LABELS[draggingIdx]}
            </span>
          </div>
        )}
      </div>

      {/* Bottom Controls Bar */}
      <div className="px-4 py-3 sm:px-5 border-t border-slate-200 bg-white flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleResetAuto}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer active:scale-95"
          >
            <Scan className="h-3.5 w-3.5 text-emerald-600" />
            <span>Auto-Crop</span>
          </button>
          <button
            type="button"
            onClick={handleFullFrame}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer active:scale-95"
          >
            <Maximize2 className="h-3.5 w-3.5 text-slate-600" />
            <span>Penuh</span>
          </button>
          <button
            type="button"
            onClick={handleRotate90}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer active:scale-95"
            title="Putar hasil 90° searah jarum jam"
          >
            <RotateCw className="h-3.5 w-3.5 text-slate-600" />
            <span>Putar{rotation ? ` (${rotation}°)` : ''}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleFinish}
          className="w-full sm:w-auto flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-5 py-2.5 rounded-xl shadow-md cursor-pointer active:scale-95"
        >
          <Check className="h-4 w-4" />
          <span>Luruskan &amp; Pilih Filter</span>
        </button>
      </div>
    </div>
  );
}
