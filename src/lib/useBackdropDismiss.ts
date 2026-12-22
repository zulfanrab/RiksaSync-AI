import { useRef, type MouseEvent, type PointerEvent, type TouchEvent } from 'react';

const MAX_CLICK_DRAG_PX = 6;

/**
 * Mencegah modal tertutup tidak sengaja saat user mengeblok/menyeret teks dari dalam modal
 * lalu melepas kursor/sentuhan di area luar (backdrop), baik di desktop maupun mobile.
 *
 * Modal hanya ditutup bila:
 * 1. Gestur berawal (pointerdown/mousedown/touchstart) DAN berakhir (click) tepat di backdrop.
 * 2. Pergerakan kursor/jari tidak melebihi toleransi klik normal (bukan drag/seleksi).
 * 3. Browser tidak sedang memiliki seleksi teks aktif (`Range`).
 */
export function useBackdropDismiss(onClose: () => void, enabled = true) {
  const startedOnBackdropRef = useRef(false);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);

  const recordStart = (
    target: EventTarget | null,
    currentTarget: EventTarget | null,
    x: number,
    y: number
  ) => {
    startedOnBackdropRef.current = target === currentTarget;
    downPosRef.current = { x, y };
  };

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    recordStart(e.target, e.currentTarget, e.clientX, e.clientY);
  };

  const onMouseDown = (e: MouseEvent<HTMLElement>) => {
    // Fallback untuk browser lama tanpa Pointer Events
    recordStart(e.target, e.currentTarget, e.clientX, e.clientY);
  };

  const onTouchStart = (e: TouchEvent<HTMLElement>) => {
    const touch = e.touches && e.touches[0];
    recordStart(
      e.target,
      e.currentTarget,
      touch ? touch.clientX : 0,
      touch ? touch.clientY : 0
    );
  };

  const onClick = (e: MouseEvent<HTMLElement>) => {
    const startedOnBackdrop = startedOnBackdropRef.current;
    const downPos = downPosRef.current;
    startedOnBackdropRef.current = false;
    downPosRef.current = null;

    if (!enabled) return;
    if (!startedOnBackdrop || e.target !== e.currentTarget) return;

    if (downPos && (e.clientX !== 0 || e.clientY !== 0)) {
      const dx = Math.abs(e.clientX - downPos.x);
      const dy = Math.abs(e.clientY - downPos.y);
      if (dx > MAX_CLICK_DRAG_PX || dy > MAX_CLICK_DRAG_PX) return;
    }

    if (typeof window !== 'undefined') {
      const sel = window.getSelection();
      if (sel && sel.type === 'Range' && sel.toString().length > 0) return;
    }

    onClose();
  };

  return { onPointerDown, onMouseDown, onTouchStart, onClick };
}
