/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Crop,
  ImagePlus,
  Layers,
  Loader2,
  Maximize2,
  PenTool,
  Plus,
  RotateCw,
  Save,
  Send,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  SCAN_FILTER_PRESETS,
  type PageOverlayItem,
  type PageRotation,
  type ScanFilterPreset,
  type ScannerSavedAsset,
  type WorkingScanPage,
} from '../../types/scanner';
import { imageDataToThumbBlob, renderFastPreviewImageData } from '../../lib/scanner/cvClient';
import {
  computeNormalizedOverlayBox,
  drawOverlaysOnCanvasContext,
  rotateOverlaysClockwise90,
} from '../../lib/scanner/overlayUtils';
import { generateScannerId } from '../../lib/scanner/scannerDb';
import OverlayStudioModal from './OverlayStudioModal';

interface FilterReviewStageProps {
  pages: WorkingScanPage[];
  activeIndex: number;
  isEditingExisting?: boolean;
  existingTitle?: string;
  savedAssets: ScannerSavedAsset[];
  onSaveAsset: (asset: ScannerSavedAsset) => void;
  onDeleteSavedAsset: (id: string) => void;
  onSelectIndex: (index: number) => void;
  onUpdatePageStyle: (
    pageId: string,
    patch: Partial<
      Pick<WorkingScanPage, 'filter' | 'rotation' | 'brightness' | 'contrast' | 'shadowRemoval' | 'overlays'>
    >
  ) => void;
  onUpdatePageOverlays: (pageId: string, overlays: PageOverlayItem[]) => void;
  onUpdatePageThumb: (pageId: string, thumbBlob: Blob, width: number, height: number) => void;
  onApplyToAllPages: (sourcePage: WorkingScanPage) => void;
  onOpenCropForPage: (index: number) => void;
  onAddMorePages: () => void;
  onReorderPage: (fromIdx: number, toIdx: number) => void;
  onDeletePage: (index: number) => void;
  onOpenSaveExport: (initialIntent: 'save' | 'whatsapp') => void;
  onBackToArchive: () => void;
}

function PageThumb({ blob, pageNum }: { blob: Blob | null; pageNum: number }) {
  const [url, setUrl] = useState<string>('');
  useEffect(() => {
    if (!blob) {
      setUrl('');
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  return url ? (
    <img src={url} alt={`Hal ${pageNum}`} className="w-full h-full object-cover" />
  ) : (
    <div className="w-full h-full flex items-center justify-center bg-slate-800 text-slate-400">
      <Loader2 className="h-3.5 w-3.5 animate-spin" />
    </div>
  );
}

export default function FilterReviewStage({
  pages,
  activeIndex,
  isEditingExisting = false,
  existingTitle,
  savedAssets,
  onSaveAsset,
  onDeleteSavedAsset,
  onSelectIndex,
  onUpdatePageStyle,
  onUpdatePageOverlays,
  onUpdatePageThumb,
  onApplyToAllPages,
  onOpenCropForPage,
  onAddMorePages,
  onReorderPage,
  onDeletePage,
  onOpenSaveExport,
  onBackToArchive,
}: FilterReviewStageProps) {
  const activePage = pages[activeIndex] || pages[0];
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderSeqRef = useRef(0);
  const lastPreviewDimsRef = useRef<{ width: number; height: number }>({ width: 1000, height: 1414 });

  const [isRenderingPreview, setIsRenderingPreview] = useState(false);
  const [showAdjustments, setShowAdjustments] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [appliedAllFeedback, setAppliedAllFeedback] = useState(false);
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);

  // ── Overlay (Tanda Tangan / Stempel / Foto) Interactive State ──
  const [overlayModalTab, setOverlayModalTab] = useState<'signature' | 'photo' | null>(null);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [canvasBox, setCanvasBox] = useState<{ left: number; top: number; width: number; height: number } | null>(
    null
  );
  const gestureRef = useRef<
    | {
        mode: 'move' | 'resize' | 'rotate';
        overlayId: string;
        pointerId: number;
        startClientX: number;
        startClientY: number;
        boxLeft: number;
        boxTop: number;
        boxW: number;
        boxH: number;
        orig: PageOverlayItem;
        startAngleRad: number;
        startRadiusPx: number;
      }
    | null
  >(null);

  const activeOverlays = activePage?.overlays || [];
  const selectedOverlay = activeOverlays.find((o) => o.id === selectedOverlayId) || null;
  const activePageRef = useRef(activePage);
  activePageRef.current = activePage;

  const measureCanvasBox = useCallback(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    if (cw < 8 || ch < 8) return;

    // Hitung kotak presisi gambar di dalam kanvas (anti meleset jika Safari/flexbox memberi letterbox object-contain)
    let drawW = cw;
    let drawH = ch;
    let offX = 0;
    let offY = 0;
    if (canvas.width > 0 && canvas.height > 0) {
      const imgRatio = canvas.width / canvas.height;
      const boxRatio = cw / ch;
      if (Math.abs(imgRatio - boxRatio) > 0.015) {
        if (imgRatio > boxRatio) {
          drawW = cw;
          drawH = cw / imgRatio;
          offY = (ch - drawH) * 0.5;
        } else {
          drawH = ch;
          drawW = ch * imgRatio;
          offX = (cw - drawW) * 0.5;
        }
      }
    }

    setCanvasBox({
      left: canvas.offsetLeft + offX,
      top: canvas.offsetTop + offY,
      width: drawW,
      height: drawH,
    });
  }, []);

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    const stage = stageContainerRef.current;
    if (!canvas) return;
    measureCanvasBox();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measureCanvasBox());
      ro.observe(canvas);
      if (stage) ro.observe(stage);
    }
    window.addEventListener('resize', measureCanvasBox);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measureCanvasBox);
    };
  }, [measureCanvasBox, zoomed, activeIndex]);

  // Reset pilihan overlay saat berpindah halaman
  useEffect(() => {
    setSelectedOverlayId(null);
  }, [activePage?.id]);

  const cornersKey = activePage
    ? activePage.corners.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(';')
    : '';

  const rebuildPageThumbFromPreview = useCallback(
    async (pageId: string, overlays: PageOverlayItem[]) => {
      const srcCanvas = previewCanvasRef.current;
      if (!srcCanvas || srcCanvas.width < 8 || srcCanvas.height < 8) return;
      const scale = Math.min(1, 240 / Math.max(srcCanvas.width, srcCanvas.height));
      const tw = Math.max(48, Math.round(srcCanvas.width * scale));
      const th = Math.max(48, Math.round(srcCanvas.height * scale));
      const tmp = document.createElement('canvas');
      tmp.width = tw;
      tmp.height = th;
      try {
        const ctx = tmp.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(srcCanvas, 0, 0, tw, th);
        if (overlays.length > 0) {
          await drawOverlaysOnCanvasContext(ctx, tw, th, overlays);
        }
        const blob = await new Promise<Blob | null>((resolve) => tmp.toBlob((b) => resolve(b), 'image/jpeg', 0.74));
        if (blob) {
          onUpdatePageThumb(pageId, blob, srcCanvas.width, srcCanvas.height);
        }
      } finally {
        tmp.width = 0;
        tmp.height = 0;
      }
    },
    [onUpdatePageThumb]
  );

  useEffect(() => {
    if (!activePage) return;
    const seq = ++renderSeqRef.current;
    let cancelled = false;

    const delay = activePage.brightness !== 0 || activePage.contrast !== 0 ? 55 : 0;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      setIsRenderingPreview(true);
      try {
        // Resolusi pratinjau Retina tajam (1440px di HP, 1600px di Desktop) — warp di-cache 1x di Worker
        // sehingga perpindahan filter tetap super cepat namun teks kecil tampil sejelas CamScanner!
        const previewMax = typeof window !== 'undefined' && window.innerWidth < 768 ? 1440 : 1600;
        const res = await renderFastPreviewImageData(activePage.id, activePage.originalBlob, {
          corners: activePage.corners,
          rotation: activePage.rotation,
          filter: activePage.filter,
          brightness: activePage.brightness,
          contrast: activePage.contrast,
          shadowRemoval: activePage.shadowRemoval,
          maxDimension: previewMax,
        });

        if (cancelled || seq !== renderSeqRef.current) return;

        lastPreviewDimsRef.current = { width: res.width, height: res.height };
        const canvas = previewCanvasRef.current;
        if (canvas) {
          canvas.width = res.width;
          canvas.height = res.height;
          const ctx = canvas.getContext('2d');
          if (ctx) ctx.putImageData(res.imageData, 0, 0);
          requestAnimationFrame(measureCanvasBox);
        }

        setIsRenderingPreview(false);

        // Update thumbnail di belakang layar setelah jeda 240ms agar klik filter berturut-turut tetap instan
        setTimeout(async () => {
          if (cancelled || seq !== renderSeqRef.current) return;
          const curPage = activePageRef.current;
          if (curPage && curPage.id === activePage.id && curPage.overlays.length > 0) {
            await rebuildPageThumbFromPreview(activePage.id, curPage.overlays).catch(() => {});
          } else {
            const thumb = await imageDataToThumbBlob(res.imageData, 240).catch(() => null);
            if (!cancelled && seq === renderSeqRef.current && thumb) {
              onUpdatePageThumb(activePage.id, thumb, res.width, res.height);
            }
          }
        }, 240);
      } catch {
        if (!cancelled && seq === renderSeqRef.current) {
          setIsRenderingPreview(false);
        }
      }
    }, delay);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    activePage?.id,
    activePage?.originalBlob,
    cornersKey,
    activePage?.rotation,
    activePage?.filter,
    activePage?.brightness,
    activePage?.contrast,
    activePage?.shadowRemoval,
    measureCanvasBox,
    rebuildPageThumbFromPreview,
  ]);

  // Perbarui thumbnail filmstrip saat overlay ditambah/digeser/dihapus (debounced agar drag tetap 60fps)
  const overlaysSig = activeOverlays
    .map((o) => `${o.id}:${o.cx.toFixed(3)},${o.cy.toFixed(3)},${o.width.toFixed(3)},${o.rotation.toFixed(1)},${o.opacity.toFixed(2)}`)
    .join('|');
  useEffect(() => {
    if (!activePage) return;
    const t = setTimeout(() => {
      rebuildPageThumbFromPreview(activePage.id, activePage.overlays).catch(() => {});
    }, 320);
    return () => clearTimeout(t);
  }, [activePage?.id, overlaysSig, rebuildPageThumbFromPreview]);

  if (!activePage) return null;

  const handleSelectPreset = (preset: ScanFilterPreset) => {
    const meta = SCAN_FILTER_PRESETS.find((f) => f.id === preset);
    onUpdatePageStyle(activePage.id, {
      filter: preset,
      shadowRemoval: meta ? meta.defaultShadowRemoval : activePage.shadowRemoval,
    });
  };

  const handleRotate = () => {
    const nextRot = (((activePage.rotation + 90) % 360) as PageRotation);
    const dims = lastPreviewDimsRef.current;
    const rotatedOverlays =
      activePage.overlays.length > 0
        ? rotateOverlaysClockwise90(activePage.overlays, dims.width, dims.height)
        : activePage.overlays;
    onUpdatePageStyle(activePage.id, {
      rotation: nextRot,
      overlays: rotatedOverlays,
    });
  };

  const handleInsertOverlayFromModal = (payload: {
    kind: 'signature' | 'photo';
    dataUrl: string;
    aspectRatio: number;
    saveToLibrary?: boolean;
    label?: string;
  }) => {
    if (payload.saveToLibrary) {
      onSaveAsset({
        id: generateScannerId('asset'),
        kind: payload.kind,
        label: payload.label || (payload.kind === 'signature' ? 'Tanda Tangan' : 'Foto'),
        dataUrl: payload.dataUrl,
        aspectRatio: payload.aspectRatio,
        createdAt: new Date().toISOString(),
      });
    }

    const dims = lastPreviewDimsRef.current;
    const box = computeNormalizedOverlayBox(
      payload.aspectRatio,
      dims.width,
      dims.height,
      payload.kind === 'signature' ? 0.34 : 0.36
    );
    const currentOverlays = activePage.overlays || [];
    // Sedikit geser bertingkat jika sudah ada overlay sebelumnya supaya tidak bertumpuk persis
    const offsetStep = (currentOverlays.length % 4) * 0.035;
    const newItem: PageOverlayItem = {
      id: generateScannerId('ov'),
      kind: payload.kind,
      dataUrl: payload.dataUrl,
      aspectRatio: payload.aspectRatio,
      // TTD biasanya diletakkan di kuadran kanan bawah, foto di tengah
      cx: Math.min(0.84, (payload.kind === 'signature' ? 0.72 : 0.5) - offsetStep),
      cy: Math.min(0.86, (payload.kind === 'signature' ? 0.78 : 0.52) - offsetStep),
      width: box.width,
      height: box.height,
      rotation: 0,
      opacity: 1,
    };

    onUpdatePageOverlays(activePage.id, [...currentOverlays, newItem]);
    setSelectedOverlayId(newItem.id);
    if (zoomed) setZoomed(false);
    requestAnimationFrame(measureCanvasBox);
  };

  const updateOneOverlay = (overlayId: string, updater: (ov: PageOverlayItem) => PageOverlayItem) => {
    const page = activePageRef.current;
    if (!page) return;
    onUpdatePageOverlays(
      page.id,
      (page.overlays || []).map((o) => (o.id === overlayId ? updater(o) : o))
    );
  };

  const handleDeleteOverlay = (overlayId: string) => {
    onUpdatePageOverlays(
      activePage.id,
      (activePage.overlays || []).filter((o) => o.id !== overlayId)
    );
    if (selectedOverlayId === overlayId) setSelectedOverlayId(null);
  };

  const handleDuplicateOverlay = (ov: PageOverlayItem) => {
    const clone: PageOverlayItem = {
      ...ov,
      id: generateScannerId('ov'),
      cx: Math.min(0.9, ov.cx + 0.04),
      cy: Math.min(0.9, ov.cy + 0.04),
    };
    onUpdatePageOverlays(activePage.id, [...(activePage.overlays || []), clone]);
    setSelectedOverlayId(clone.id);
  };

  const startOverlayGesture = (
    e: React.PointerEvent<HTMLElement>,
    ov: PageOverlayItem,
    mode: 'move' | 'resize' | 'rotate'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    setSelectedOverlayId(ov.id);
    e.currentTarget.setPointerCapture(e.pointerId);

    const centerX = rect.left + ov.cx * rect.width;
    const centerY = rect.top + ov.cy * rect.height;
    const startAngleRad = Math.atan2(e.clientY - centerY, e.clientX - centerX);
    const startRadiusPx = Math.max(14, Math.hypot(e.clientX - centerX, e.clientY - centerY));

    gestureRef.current = {
      mode,
      overlayId: ov.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      boxLeft: rect.left,
      boxTop: rect.top,
      boxW: rect.width,
      boxH: rect.height,
      orig: { ...ov },
      startAngleRad,
      startRadiusPx,
    };
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();

    if (g.mode === 'move') {
      const dx = (e.clientX - g.startClientX) / Math.max(1, g.boxW);
      const dy = (e.clientY - g.startClientY) / Math.max(1, g.boxH);
      const cx = Math.max(0.03, Math.min(0.97, g.orig.cx + dx));
      const cy = Math.max(0.03, Math.min(0.97, g.orig.cy + dy));
      updateOneOverlay(g.overlayId, (o) => ({ ...o, cx, cy }));
      return;
    }

    const centerX = g.boxLeft + g.orig.cx * g.boxW;
    const centerY = g.boxTop + g.orig.cy * g.boxH;

    if (g.mode === 'resize') {
      const curRadius = Math.max(10, Math.hypot(e.clientX - centerX, e.clientY - centerY));
      const scale = curRadius / Math.max(10, g.startRadiusPx);
      const nextW = Math.max(0.06, Math.min(0.92, g.orig.width * scale));
      const nextH = (nextW * g.boxW) / Math.max(0.15, g.orig.aspectRatio * g.boxH);
      if (nextH >= 0.03 && nextH <= 0.92) {
        updateOneOverlay(g.overlayId, (o) => ({ ...o, width: nextW, height: nextH }));
      }
      return;
    }

    if (g.mode === 'rotate') {
      const curAngle = Math.atan2(e.clientY - centerY, e.clientX - centerX);
      let deg = g.orig.rotation + ((curAngle - g.startAngleRad) * 180) / Math.PI;
      while (deg > 180) deg -= 360;
      while (deg <= -180) deg += 360;
      // Magnetik ringan di 0°, ±90°, 180° agar gampang diluruskan
      for (const snap of [-180, -90, 0, 90, 180]) {
        if (Math.abs(deg - snap) < 4) {
          deg = snap === -180 ? 180 : snap;
          break;
        }
      }
      updateOneOverlay(g.overlayId, (o) => ({ ...o, rotation: Math.round(deg * 10) / 10 }));
    }
  };

  const endOverlayGesture = (e: React.PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;
  };

  const handleApplyAll = () => {
    onApplyToAllPages(activePage);
    setAppliedAllFeedback(true);
    setTimeout(() => setAppliedAllFeedback(false), 1600);
  };

  const handleConfirmDelete = () => {
    if (pages.length <= 1) return;
    if (window.confirm(`Hapus halaman #${activeIndex + 1}?`)) {
      onDeletePage(activeIndex);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 flex flex-col">
      {/* Top Studio Header */}
      <div className="px-3 sm:px-5 pt-[calc(0.6rem+env(safe-area-inset-top))] pb-2.5 bg-slate-900 border-b border-white/10 flex items-center justify-between gap-2 shrink-0 text-white">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToArchive}
            className="h-9 w-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer shrink-0 active:scale-95"
            title="Kembali"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-extrabold text-white truncate">
              {isEditingExisting && existingTitle ? existingTitle : `Halaman ${activeIndex + 1} / ${pages.length}`}
            </h3>
            {isEditingExisting && pages.length > 1 && (
              <p className="text-[10px] text-slate-400 font-semibold">
                Hal {activeIndex + 1} dari {pages.length}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenSaveExport('save')}
            className="flex items-center gap-1.5 bg-white/12 hover:bg-white/20 text-white text-xs font-extrabold px-3 py-2 rounded-full cursor-pointer active:scale-95"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Simpan</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenSaveExport('whatsapp')}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold px-3.5 py-2 rounded-full shadow-sm cursor-pointer active:scale-95"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Kirim WA</span>
          </button>
        </div>
      </div>

      {/* Main Content Area (Mobile: Full preview + Bottom Dock | Desktop: Split Preview + Right Sidebar) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Document Preview Stage + Filmstrip */}
        <div className="flex-1 min-h-0 flex flex-col bg-slate-950">
          <div
            ref={stageContainerRef}
            onClick={() => {
              if (selectedOverlayId) setSelectedOverlayId(null);
            }}
            className={`relative flex-1 min-h-0 flex items-center justify-center p-3 sm:p-6 ${
              zoomed ? 'overflow-auto' : 'overflow-hidden'
            }`}
          >
            <canvas
              ref={previewCanvasRef}
              onClick={(e) => {
                e.stopPropagation();
                if (selectedOverlayId) {
                  setSelectedOverlayId(null);
                } else {
                  setZoomed((z) => !z);
                }
              }}
              className={`rounded-xs shadow-2xl bg-white ${
                zoomed
                  ? 'max-w-none w-[155%] sm:w-[125%] cursor-zoom-out'
                  : 'max-w-full max-h-full object-contain cursor-zoom-in'
              }`}
              style={!zoomed ? { width: 'auto', height: 'auto' } : undefined}
            />

            {/* Interactive Tanda Tangan / Stempel / Foto Overlay Layer (terkunci 100% di kotak kanvas) */}
            {canvasBox && activeOverlays.length > 0 && (
              <div
                style={{
                  left: canvasBox.left,
                  top: canvasBox.top,
                  width: canvasBox.width,
                  height: canvasBox.height,
                }}
                className="absolute pointer-events-none select-none overflow-visible"
              >
                {activeOverlays.map((ov) => {
                  const isSelected = ov.id === selectedOverlayId;
                  return (
                    <div
                      key={ov.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedOverlayId(ov.id);
                      }}
                      onPointerDown={(e) => startOverlayGesture(e, ov, 'move')}
                      onPointerMove={handleOverlayPointerMove}
                      onPointerUp={endOverlayGesture}
                      onPointerCancel={endOverlayGesture}
                      style={{
                        left: `${ov.cx * 100}%`,
                        top: `${ov.cy * 100}%`,
                        width: `${ov.width * 100}%`,
                        height: `${ov.height * 100}%`,
                        transform: `translate(-50%, -50%) rotate(${ov.rotation}deg)`,
                      }}
                      className={`absolute pointer-events-auto touch-none cursor-move ${
                        isSelected
                          ? 'ring-2 ring-emerald-500 ring-offset-1 ring-offset-transparent bg-emerald-500/5 rounded-xs z-20'
                          : 'hover:ring-1 hover:ring-emerald-400/70 z-10'
                      }`}
                    >
                      <img
                        src={ov.dataUrl}
                        alt={ov.kind === 'signature' ? 'Tanda Tangan' : 'Foto Sisipan'}
                        draggable={false}
                        style={{ opacity: ov.opacity }}
                        className="w-full h-full object-contain pointer-events-none select-none"
                      />

                      {isSelected && (
                        <>
                          {/* Top-Right Delete Handle */}
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteOverlay(ov.id);
                            }}
                            className="absolute -top-3 -right-3 h-6 w-6 rounded-full bg-rose-600 hover:bg-rose-500 text-white shadow-md flex items-center justify-center cursor-pointer"
                            title="Hapus"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>

                          {/* Bottom-Left Rotate Handle */}
                          <div
                            onPointerDown={(e) => startOverlayGesture(e, ov, 'rotate')}
                            onPointerMove={handleOverlayPointerMove}
                            onPointerUp={endOverlayGesture}
                            onPointerCancel={endOverlayGesture}
                            className="absolute -bottom-3 -left-3 h-7 w-7 rounded-full bg-sky-600 hover:bg-sky-500 text-white shadow-md flex items-center justify-center cursor-grab active:cursor-grabbing touch-none"
                            title="Putar"
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                          </div>

                          {/* Bottom-Right Aspect-Locked Resize Handle */}
                          <div
                            onPointerDown={(e) => startOverlayGesture(e, ov, 'resize')}
                            onPointerMove={handleOverlayPointerMove}
                            onPointerUp={endOverlayGesture}
                            onPointerCancel={endOverlayGesture}
                            className="absolute -bottom-3 -right-3 h-7 w-7 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white shadow-md flex items-center justify-center cursor-nwse-resize touch-none"
                            title="Ubah ukuran"
                          >
                            <Maximize2 className="h-3.5 w-3.5" />
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Floating Mini-Toolbar saat TTD / Foto dipilih */}
            {selectedOverlay && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 bg-slate-900/95 border border-white/15 text-white rounded-2xl shadow-xl px-3 py-1.5 flex items-center gap-2.5 max-w-[92%]"
              >
                <span className="text-[10px] font-bold text-slate-300 shrink-0">Opasitas</span>
                <input
                  type="range"
                  min={0.25}
                  max={1}
                  step={0.05}
                  value={selectedOverlay.opacity}
                  onChange={(e) =>
                    updateOneOverlay(selectedOverlay.id, (o) => ({ ...o, opacity: Number(e.target.value) }))
                  }
                  className="w-20 sm:w-24 accent-emerald-500 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => handleDuplicateOverlay(selectedOverlay)}
                  className="h-7 w-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0"
                  title="Duplikat"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteOverlay(selectedOverlay.id)}
                  className="h-7 w-7 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 flex items-center justify-center cursor-pointer shrink-0"
                  title="Hapus"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOverlayId(null)}
                  className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Pas</span>
                </button>
              </div>
            )}

            {isRenderingPreview && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-black/80 text-white text-[11px] font-bold px-3 py-1 rounded-full flex items-center gap-1.5 z-30">
                <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />
                <span>Memproses</span>
              </div>
            )}

            {/* Zoom Toggle Floating Pill */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedOverlayId(null);
                setZoomed((z) => !z);
              }}
              className="absolute bottom-3 right-3 h-9 w-9 rounded-full bg-black/65 hover:bg-black/85 text-white border border-white/15 flex items-center justify-center cursor-pointer z-20"
              title={zoomed ? 'Perkecil' : 'Perbesar'}
            >
              {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
            </button>
          </div>

          {/* Multi-Page Filmstrip (muncul rapi di bawah preview saat >1 hal atau di Desktop) */}
          <div
            className={`${
              pages.length > 1 ? 'flex' : 'hidden lg:flex'
            } items-center justify-between gap-2 px-3 py-2 bg-slate-900/80 border-t border-white/10 shrink-0`}
          >
            <div className="flex items-center gap-2 overflow-x-auto scrollbar-none flex-1 py-0.5">
              {pages.map((p, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <button
                    key={p.id}
                    type="button"
                    draggable={pages.length > 1}
                    onDragStart={() => setDragFromIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragFromIdx !== null && dragFromIdx !== idx) {
                        onReorderPage(dragFromIdx, idx);
                      }
                      setDragFromIdx(null);
                    }}
                    onClick={() => onSelectIndex(idx)}
                    className={`relative shrink-0 w-11 h-14 sm:w-12 sm:h-16 rounded-lg overflow-hidden border-2 cursor-pointer ${
                      isSelected
                        ? 'border-emerald-400 ring-2 ring-emerald-400/30'
                        : 'border-white/20 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <PageThumb blob={p.thumbBlob || p.processedBlob || p.originalBlob} pageNum={idx + 1} />
                    <span
                      className={`absolute bottom-0.5 left-0.5 text-[9px] font-black px-1 rounded ${
                        isSelected ? 'bg-emerald-600 text-white' : 'bg-black/75 text-white'
                      }`}
                    >
                      {idx + 1}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={onAddMorePages}
                className="shrink-0 w-11 h-14 sm:w-12 sm:h-16 rounded-lg border border-dashed border-white/30 hover:border-emerald-400 text-white/60 hover:text-emerald-300 flex items-center justify-center cursor-pointer"
                title="Tambah halaman"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            {pages.length > 1 && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={activeIndex === 0}
                  onClick={() => onReorderPage(activeIndex, activeIndex - 1)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 text-white cursor-pointer"
                  title="Geser kiri"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={activeIndex >= pages.length - 1}
                  onClick={() => onReorderPage(activeIndex, activeIndex + 1)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 text-white cursor-pointer"
                  title="Geser kanan"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* ── MOBILE BOTTOM CONTROL DOCK (< lg): 100% Thumb-Friendly ala CamScanner ── */}
        <div className="lg:hidden bg-slate-900 border-t border-white/10 text-white shrink-0 pb-[calc(0.6rem+env(safe-area-inset-bottom))]">
          {/* Collapsible Brightness & Contrast Drawer */}
          {showAdjustments && (
            <div className="px-4 py-2.5 bg-slate-950/90 border-b border-white/10 space-y-2">
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-bold text-slate-300 w-16 shrink-0">Cerahkan</span>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={activePage.brightness}
                  onChange={(e) => onUpdatePageStyle(activePage.id, { brightness: Number(e.target.value) })}
                  className="flex-1 accent-emerald-500"
                />
                <span className="text-[10px] font-mono text-slate-400 w-7 text-right">{activePage.brightness}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-bold text-slate-300 w-16 shrink-0">Kontras</span>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={activePage.contrast}
                  onChange={(e) => onUpdatePageStyle(activePage.id, { contrast: Number(e.target.value) })}
                  className="flex-1 accent-emerald-500"
                />
                <span className="text-[10px] font-mono text-slate-400 w-7 text-right">{activePage.contrast}</span>
              </div>
            </div>
          )}

          {/* Horizontal Filter Strip */}
          <div className="px-3 pt-2.5 pb-2 flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            {SCAN_FILTER_PRESETS.map((preset) => {
              const active = activePage.filter === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-emerald-500 text-white shadow-sm'
                      : 'bg-white/10 text-slate-300 hover:bg-white/15'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            {pages.length > 1 && (
              <button
                type="button"
                onClick={handleApplyAll}
                className="px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 cursor-pointer flex items-center gap-1"
              >
                {appliedAllFeedback ? <Check className="h-3.5 w-3.5" /> : <Layers className="h-3.5 w-3.5" />}
                <span>{appliedAllFeedback ? 'Diterapkan' : 'Semua Hal'}</span>
              </button>
            )}
          </div>

          {/* Compact Action Icons Row */}
          <div className="px-1.5 pt-1 grid grid-cols-7 gap-0.5">
            <button
              type="button"
              onClick={() => onOpenCropForPage(activeIndex)}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold text-slate-300 active:bg-white/10 cursor-pointer"
            >
              <Crop className="h-4 w-4 text-emerald-400" />
              <span>Sudut</span>
            </button>
            <button
              type="button"
              onClick={() => setOverlayModalTab('signature')}
              className={`relative flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold active:bg-white/10 cursor-pointer ${
                activeOverlays.length > 0 ? 'text-emerald-300' : 'text-slate-300'
              }`}
            >
              <PenTool className="h-4 w-4 text-emerald-400" />
              <span>TTD/Foto</span>
              {activeOverlays.length > 0 && (
                <span className="absolute top-0.5 right-1.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-emerald-500 text-white text-[8.5px] font-black flex items-center justify-center">
                  {activeOverlays.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={handleRotate}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold text-slate-300 active:bg-white/10 cursor-pointer"
            >
              <RotateCw className="h-4 w-4 text-slate-200" />
              <span>Putar</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdatePageStyle(activePage.id, { shadowRemoval: !activePage.shadowRemoval })}
              className={`flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold active:bg-white/10 cursor-pointer ${
                activePage.shadowRemoval ? 'text-amber-300' : 'text-slate-400'
              }`}
            >
              <Sun className="h-4 w-4" />
              <span>Cahaya</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAdjustments((v) => !v)}
              className={`flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold active:bg-white/10 cursor-pointer ${
                showAdjustments || activePage.brightness !== 0 || activePage.contrast !== 0
                  ? 'text-emerald-300'
                  : 'text-slate-300'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span>Atur</span>
            </button>
            <button
              type="button"
              onClick={onAddMorePages}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold text-slate-300 active:bg-white/10 cursor-pointer"
            >
              <Plus className="h-4 w-4 text-emerald-400" />
              <span>Tambah</span>
            </button>
            <button
              type="button"
              disabled={pages.length <= 1}
              onClick={handleConfirmDelete}
              className="flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold text-rose-300 disabled:opacity-30 active:bg-white/10 cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
              <span>Hapus</span>
            </button>
          </div>
        </div>

        {/* ── DESKTOP RIGHT INSPECTOR SIDEBAR (>= lg): Lega & Rapi ── */}
        <aside className="hidden lg:flex lg:w-[330px] shrink-0 bg-white border-l border-slate-200 flex-col justify-between overflow-y-auto p-5 gap-5">
          <div className="space-y-4">
            {/* Quick Geometry Buttons */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => onOpenCropForPage(activeIndex)}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                <Crop className="h-4 w-4 text-emerald-600" />
                <span>Sudut</span>
              </button>
              <button
                type="button"
                onClick={handleRotate}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                <RotateCw className="h-4 w-4 text-slate-600" />
                <span>Putar 90°</span>
              </button>
              <button
                type="button"
                disabled={pages.length <= 1}
                onClick={handleConfirmDelete}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-slate-50 hover:bg-rose-50 disabled:opacity-35 border border-slate-200 hover:border-rose-200 text-slate-700 hover:text-rose-600 text-xs font-bold cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                <span>Hapus</span>
              </button>
            </div>

            {/* Sisipkan Tanda Tangan / Stempel / Foto */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">
                  Sisipkan
                </span>
                {activeOverlays.length > 0 && (
                  <span className="text-[10.5px] font-extrabold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                    {activeOverlays.length} terpasang
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setOverlayModalTab('signature')}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-extrabold cursor-pointer active:scale-95"
                >
                  <PenTool className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Tanda Tangan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOverlayModalTab('photo')}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-200 text-slate-700 text-xs font-extrabold cursor-pointer active:scale-95"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Foto / Stempel</span>
                </button>
              </div>
            </div>

            {/* 5 Preset Filters */}
            <div className="space-y-2">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider block">
                Filter
              </span>
              <div className="grid grid-cols-2 gap-2">
                {SCAN_FILTER_PRESETS.map((preset) => {
                  const active = activePage.filter === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset.id)}
                      className={`px-3 py-2.5 rounded-xl border text-xs font-extrabold transition-colors cursor-pointer text-center ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                          : 'bg-slate-50 hover:bg-emerald-50/60 text-slate-700 border-slate-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Shadow Removal Toggle */}
            <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Sun className="h-4 w-4 text-amber-500" />
                <span>Hilangkan Bayangan</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={activePage.shadowRemoval}
                onClick={() => onUpdatePageStyle(activePage.id, { shadowRemoval: !activePage.shadowRemoval })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  activePage.shadowRemoval ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    activePage.shadowRemoval ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Brightness & Contrast Sliders */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Kecerahan &amp; Kontras</span>
                </span>
                {(activePage.brightness !== 0 || activePage.contrast !== 0) && (
                  <button
                    type="button"
                    onClick={() => onUpdatePageStyle(activePage.id, { brightness: 0, contrast: 0 })}
                    className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>Kecerahan</span>
                  <span className="font-mono">{activePage.brightness}</span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={activePage.brightness}
                  onChange={(e) => onUpdatePageStyle(activePage.id, { brightness: Number(e.target.value) })}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>Kontras</span>
                  <span className="font-mono">{activePage.contrast}</span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={2}
                  value={activePage.contrast}
                  onChange={(e) => onUpdatePageStyle(activePage.id, { contrast: Number(e.target.value) })}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
              </div>
            </div>

            {pages.length > 1 && (
              <button
                type="button"
                onClick={handleApplyAll}
                className="w-full flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold cursor-pointer active:scale-95"
              >
                {appliedAllFeedback ? <Check className="h-4 w-4 text-emerald-600" /> : <Layers className="h-4 w-4 text-emerald-600" />}
                <span>{appliedAllFeedback ? 'Diterapkan ke Semua' : `Terapkan ke Semua (${pages.length} Hal)`}</span>
              </button>
            )}
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onAddMorePages}
              className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-extrabold cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Tambah Halaman</span>
            </button>
          </div>
        </aside>
      </div>
      {/* Modal Tanda Tangan & Sisipkan Foto / Stempel */}
      {overlayModalTab && (
        <OverlayStudioModal
          initialTab={overlayModalTab}
          savedAssets={savedAssets}
          onInsertOverlay={handleInsertOverlayFromModal}
          onDeleteSavedAsset={onDeleteSavedAsset}
          onClose={() => setOverlayModalTab(null)}
        />
      )}
    </div>
  );
}
