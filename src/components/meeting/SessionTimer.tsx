import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, Pause, RotateCcw, PictureInPicture2, X, Plus, Minus, Timer, Volume2, VolumeX } from 'lucide-react';

// ──────────────────────────────────────────────────────────────────────────────
// Typings Document Picture-in-Picture API (Chrome/Edge 116+)
// ──────────────────────────────────────────────────────────────────────────────
interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  readonly window: Window | null;
}
declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPicture;
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Timer state hook (berbasis timestamp agar akurat walau tab di-background)
// ──────────────────────────────────────────────────────────────────────────────
export interface SessionTimerState {
  rundownId: string | null;
  label: string;
  pic: string;
  totalSec: number;
  remainingMs: number;
  running: boolean;
}

export interface SessionTimerApi {
  state: SessionTimerState;
  muted: boolean;
  toggleMute: () => void;
  start: (opts: { rundownId: string; label: string; pic: string; durationMinutes: number }) => void;
  toggle: () => void;
  reset: () => void;
  adjust: (deltaSec: number) => void;
  clear: () => void;
}

const INITIAL: SessionTimerState = { rundownId: null, label: '', pic: '', totalSec: 0, remainingMs: 0, running: false };

export type TimerSoundKind = 'start' | 'halfway' | 'warning' | 'end';

const SOUND_PATTERNS: Record<TimerSoundKind, { freq: number; offset: number; dur: number; type?: OscillatorType; gain?: number }[]> = {
  // Nada naik cerah saat sesi dimulai
  start: [
    { freq: 523.25, offset: 0, dur: 0.16, type: 'triangle', gain: 0.22 },
    { freq: 659.25, offset: 0.12, dur: 0.18, type: 'triangle', gain: 0.24 },
    { freq: 783.99, offset: 0.25, dur: 0.35, type: 'sine', gain: 0.26 }
  ],
  // Lonceng lembut 2 nada saat waktu mencapai setengah
  halfway: [
    { freq: 659.25, offset: 0, dur: 0.22, type: 'sine', gain: 0.22 },
    { freq: 587.33, offset: 0.2, dur: 0.38, type: 'sine', gain: 0.22 }
  ],
  // Alert tegas 2 ketuk saat sisa < 1 menit
  warning: [
    { freq: 880, offset: 0, dur: 0.16, type: 'triangle', gain: 0.28 },
    { freq: 880, offset: 0.22, dur: 0.24, type: 'triangle', gain: 0.3 }
  ],
  // Alarm 3 nada saat waktu habis (00:00)
  end: [
    { freq: 987.77, offset: 0, dur: 0.2, type: 'triangle', gain: 0.3 },
    { freq: 987.77, offset: 0.26, dur: 0.2, type: 'triangle', gain: 0.3 },
    { freq: 1318.51, offset: 0.52, dur: 0.45, type: 'triangle', gain: 0.34 }
  ]
};

export const playTimerSound = (kind: TimerSoundKind) => {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = SOUND_PATTERNS[kind];
    notes.forEach(({ freq, offset, dur, type = 'sine', gain = 0.25 }) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.001, ctx.currentTime + offset);
      g.gain.linearRampToValueAtTime(gain, ctx.currentTime + offset + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + dur);
      osc.connect(g).connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + dur + 0.02);
    });
    setTimeout(() => ctx.close().catch(() => {}), 1800);
  } catch {
    // ignore
  }
};

export const useSessionTimer = (): SessionTimerApi => {
  const [state, setState] = useState<SessionTimerState>(INITIAL);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const endAtRef = useRef<number | null>(null);
  const cuesRef = useRef({ halfway: false, warning: false, end: false });

  const toggleMute = useCallback(() => {
    setMuted(prev => {
      const next = !prev;
      mutedRef.current = next;
      return next;
    });
  }, []);

  useEffect(() => {
    if (!state.running) return;
    const totalMs = state.totalSec * 1000;
    const id = window.setInterval(() => {
      if (endAtRef.current === null) return;
      const remaining = endAtRef.current - Date.now();

      if (!mutedRef.current) {
        // Setengah waktu (untuk sesi > 1 menit)
        if (totalMs > 60_000 && remaining <= totalMs / 2 && remaining > 60_000 && !cuesRef.current.halfway) {
          cuesRef.current.halfway = true;
          playTimerSound('halfway');
        }
        // Sisa < 1 menit (untuk sesi > 90 detik agar tidak bentrok dengan suara mulai)
        if (totalMs > 90_000 && remaining <= 60_000 && remaining > 0 && !cuesRef.current.warning) {
          cuesRef.current.warning = true;
          playTimerSound('warning');
        }
        // Waktu habis (00:00)
        if (remaining <= 0 && !cuesRef.current.end) {
          cuesRef.current.end = true;
          playTimerSound('end');
        }
      }
      // Lanjut menghitung negatif (overtime) agar MC tahu kelebihan waktu
      setState(prev => ({ ...prev, remainingMs: remaining }));
    }, 250);
    return () => window.clearInterval(id);
  }, [state.running, state.totalSec]);

  const start: SessionTimerApi['start'] = useCallback(({ rundownId, label, pic, durationMinutes }) => {
    const totalSec = Math.max(0, Math.round(durationMinutes * 60));
    endAtRef.current = Date.now() + totalSec * 1000;
    cuesRef.current = { halfway: false, warning: false, end: false };
    if (!mutedRef.current) playTimerSound('start');
    setState({ rundownId, label, pic, totalSec, remainingMs: totalSec * 1000, running: true });
  }, []);

  const toggle = useCallback(() => {
    setState(prev => {
      if (!prev.rundownId) return prev;
      if (prev.running) {
        endAtRef.current = null;
        return { ...prev, running: false };
      }
      endAtRef.current = Date.now() + prev.remainingMs;
      return { ...prev, running: true };
    });
  }, []);

  const reset = useCallback(() => {
    setState(prev => {
      endAtRef.current = prev.running ? Date.now() + prev.totalSec * 1000 : null;
      cuesRef.current = { halfway: false, warning: false, end: false };
      return { ...prev, remainingMs: prev.totalSec * 1000 };
    });
  }, []);

  const adjust = useCallback((deltaSec: number) => {
    setState(prev => {
      if (!prev.rundownId) return prev;
      if (endAtRef.current !== null) endAtRef.current += deltaSec * 1000;
      const remainingMs = prev.remainingMs + deltaSec * 1000;
      const newTotalSec = Math.max(0, prev.totalSec + deltaSec);
      if (remainingMs > 0) cuesRef.current.end = false;
      if (remainingMs > 60_000) cuesRef.current.warning = false;
      if (remainingMs > (newTotalSec * 1000) / 2) cuesRef.current.halfway = false;
      return { ...prev, remainingMs, totalSec: newTotalSec };
    });
  }, []);

  const clear = useCallback(() => {
    endAtRef.current = null;
    cuesRef.current = { halfway: false, warning: false, end: false };
    setState(INITIAL);
  }, []);

  return { state, muted, toggleMute, start, toggle, reset, adjust, clear };
};

export const formatClock = (ms: number) => {
  const negative = ms < 0;
  // Sisa waktu dibulatkan ke atas; overtime (negatif) dihitung naik dengan tanda "+"
  const absSec = negative ? Math.floor(Math.abs(ms) / 1000) : Math.ceil(ms / 1000);
  const mm = Math.floor(absSec / 60);
  const ss = absSec % 60;
  return `${negative ? '+' : ''}${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
};

// ──────────────────────────────────────────────────────────────────────────────
// Tampilan Timer (dipakai di halaman & di jendela PiP)
// ──────────────────────────────────────────────────────────────────────────────
interface TimerDisplayProps {
  api: SessionTimerApi;
  variant: 'dock' | 'pip';
  onPopOut?: () => void;
  isPopped?: boolean;
  onClose?: () => void;
}

const TimerDisplay: React.FC<TimerDisplayProps> = ({ api, variant, onPopOut, isPopped, onClose }) => {
  const { state, toggle, reset, adjust } = api;
  const isOver = state.remainingMs <= 0;
  const isWarning = !isOver && state.remainingMs < 60_000;
  const progress = state.totalSec > 0 ? Math.min(1, Math.max(0, 1 - state.remainingMs / (state.totalSec * 1000))) : 0;

  const tone = isOver
    ? 'bg-rose-600 text-white border-rose-700 animate-pulse'
    : isWarning
      ? 'bg-rose-50 text-rose-700 border-rose-300 animate-pulse'
      : 'bg-slate-900 text-white border-slate-800';

  const btn = 'p-1.5 rounded-lg border transition-colors cursor-pointer flex items-center justify-center';
  const btnTone = isOver || !isWarning ? 'border-white/20 hover:bg-white/15' : 'border-rose-200 hover:bg-rose-100';

  if (variant === 'pip') {
    return (
      <div className={`w-full h-full flex flex-col justify-between p-3 border-0 ${tone}`} style={{ minHeight: '100vh' }}>
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold truncate leading-tight">{state.label || 'Belum ada sesi aktif'}</p>
          <p className="text-[10px] opacity-75 truncate">PIC: {state.pic || '-'}</p>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono font-black text-4xl tabular-nums tracking-tight leading-none">
            {formatClock(state.remainingMs)}
          </span>
          <div className="flex items-center gap-1">
            <button type="button" onClick={toggle} className={`${btn} ${btnTone}`} title={state.running ? 'Pause' : 'Play'}>
              {state.running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </button>
            <button type="button" onClick={reset} className={`${btn} ${btnTone}`} title="Reset">
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="h-1 w-full bg-white/20 rounded-full overflow-hidden">
          <div className="h-full bg-current transition-all" style={{ width: `${progress * 100}%` }} />
        </div>
      </div>
    );
  }

  return (
    <div className={`w-[320px] rounded-2xl border shadow-2xl p-3.5 space-y-2.5 ${tone}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-wider opacity-70 flex items-center gap-1">
            <Timer className="h-3 w-3" /> Session Timer {isOver && '· Waktu Habis'}
          </p>
          <p className="text-xs font-extrabold truncate">{state.label}</p>
          <p className="text-[10px] opacity-75 truncate">PIC: {state.pic || '-'}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={api.toggleMute}
            className={`${btn} ${btnTone}`}
            title={api.muted ? 'Nyalakan suara alert' : 'Bisukan suara alert'}
          >
            {api.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          {onClose && (
            <button type="button" onClick={onClose} className={`${btn} ${btnTone}`} title="Tutup timer">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono font-black text-4xl tabular-nums tracking-tight">{formatClock(state.remainingMs)}</span>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => adjust(-60)} className={`${btn} ${btnTone}`} title="Kurangi 1 menit">
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => adjust(60)} className={`${btn} ${btnTone}`} title="Tambah 1 menit">
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="h-1.5 w-full bg-white/20 rounded-full overflow-hidden">
        <div className="h-full bg-current transition-all" style={{ width: `${progress * 100}%` }} />
      </div>
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={toggle} className={`${btn} ${btnTone} flex-1 gap-1.5 text-[11px] font-bold py-2`}>
          {state.running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {state.running ? 'Pause' : 'Play'}
        </button>
        <button type="button" onClick={reset} className={`${btn} ${btnTone} flex-1 gap-1.5 text-[11px] font-bold py-2`}>
          <RotateCcw className="h-3.5 w-3.5" /> Reset
        </button>
        {onPopOut && (
          <button
            type="button"
            onClick={onPopOut}
            className={`${btn} ${btnTone} flex-1 gap-1.5 text-[11px] font-bold py-2`}
            title="Float timer di atas aplikasi lain (Chrome/Edge desktop)"
          >
            <PictureInPicture2 className="h-3.5 w-3.5" />
            {isPopped ? 'Tutup Float' : 'Float'}
          </button>
        )}
      </div>
    </div>
  );
};

// ──────────────────────────────────────────────────────────────────────────────
// Global Session Timer + Document Picture-in-Picture
// ──────────────────────────────────────────────────────────────────────────────
const copyStylesTo = (targetDoc: Document) => {
  Array.from(document.styleSheets).forEach(sheet => {
    try {
      const css = Array.from(sheet.cssRules).map(rule => rule.cssText).join('\n');
      const style = targetDoc.createElement('style');
      style.textContent = css;
      targetDoc.head.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = targetDoc.createElement('link');
        link.rel = 'stylesheet';
        link.href = sheet.href;
        targetDoc.head.appendChild(link);
      }
    }
  });
};

export interface PipController {
  isPopped: boolean;
  togglePip: () => void;
  closePip: () => void;
  pipWindow: Window | null;
}

export const useDocumentPip = (onNotify: (msg: string) => void): PipController => {
  const [pipWindow, setPipWindow] = useState<Window | null>(null);

  const closePip = useCallback(() => {
    pipWindow?.close();
    setPipWindow(null);
  }, [pipWindow]);

  const togglePip = useCallback(async () => {
    if (pipWindow) {
      closePip();
      return;
    }
    if (!window.documentPictureInPicture) {
      onNotify('Browser ini belum mendukung Document Picture-in-Picture. Gunakan Google Chrome atau Microsoft Edge versi desktop terbaru.');
      return;
    }
    try {
      const win = await window.documentPictureInPicture.requestWindow({ width: 320, height: 150 });
      copyStylesTo(win.document);
      win.document.title = 'Session Timer';
      win.document.body.style.margin = '0';
      win.document.body.style.overflow = 'hidden';
      win.addEventListener('pagehide', () => setPipWindow(null), { once: true });
      setPipWindow(win);
    } catch (err) {
      onNotify(`Gagal membuka floating timer: ${(err as Error).message}`);
    }
  }, [pipWindow, closePip, onNotify]);

  useEffect(() => () => { window.documentPictureInPicture?.window?.close(); }, []);

  return { isPopped: !!pipWindow, togglePip, closePip, pipWindow };
};

interface GlobalSessionTimerProps {
  api: SessionTimerApi;
  pip: PipController;
  hideDock?: boolean;
}

export const GlobalSessionTimer: React.FC<GlobalSessionTimerProps> = ({ api, pip, hideDock }) => {
  if (!api.state.rundownId) return null;

  return (
    <>
      {!hideDock && (
        <div className="fixed bottom-6 right-6 z-[70]">
          <TimerDisplay
            api={api}
            variant="dock"
            onPopOut={pip.togglePip}
            isPopped={pip.isPopped}
            onClose={() => {
              pip.closePip();
              api.clear();
            }}
          />
        </div>
      )}
      {pip.pipWindow && createPortal(<TimerDisplay api={api} variant="pip" />, pip.pipWindow.document.body)}
    </>
  );
};
