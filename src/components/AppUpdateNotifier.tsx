/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, RefreshCw, Play, BookOpen, X } from 'lucide-react';
import {
  APP_RELEASE_DATE,
  APP_RELEASE_HIGHLIGHTS,
  APP_RELEASE_TITLE,
  APP_VERSION,
  APP_VERSION_LABEL,
  SW_RELOADED_SESSION_KEY,
  getSeenAppVersion,
  markAppVersionSeen,
} from '../lib/appVersion';
import type { TourChapterId } from './InteractiveTour';

interface AppUpdateNotifierProps {
  activeUser: string | null;
  onStartTour: (chapterId?: TourChapterId) => void;
  onOpenGuide: () => void;
}

export default function AppUpdateNotifier({
  activeUser,
  onStartTour,
  onOpenGuide,
}: AppUpdateNotifierProps) {
  const [swState, setSwState] = useState<'idle' | 'installing' | 'ready'>('idle');
  const [remoteUpdateLabel, setRemoteUpdateLabel] = useState<string | null>(null);
  const [showPostUpdateCard, setShowPostUpdateCard] = useState(false);
  const [didJustAutoReload, setDidJustAutoReload] = useState(false);
  const lastCheckRef = useRef<number>(0);

  // Deteksi update live via event Service Worker & polling /version.json
  useEffect(() => {
    const onSwState = (evt: Event) => {
      const detail = (evt as CustomEvent<{ state?: string }>).detail;
      if (detail?.state === 'installing') setSwState('installing');
      else if (detail?.state === 'ready') setSwState('ready');
    };
    window.addEventListener('aksarasync:sw-state', onSwState);

    const checkVersionJson = async () => {
      const now = Date.now();
      if (now - lastCheckRef.current < 180000) return; // throttle 3 menit
      lastCheckRef.current = now;
      try {
        const res = await fetch(`/version.json?t=${now}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data?.version && data.version !== APP_VERSION) {
          setRemoteUpdateLabel(data.label || 'terbaru');
          setSwState('ready');
        }
      } catch {
        // Offline / tidak tersedia — abaikan diam-diam
      }
    };

    const timer = setTimeout(checkVersionJson, 3000);
    const onFocus = () => checkVersionJson();
    window.addEventListener('focus', onFocus);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('aksarasync:sw-state', onSwState);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  // Munculkan kartu sambutan update + ajakan Tur Praktik HANYA SEKALI per versi setelah login
  useEffect(() => {
    if (!activeUser) {
      setShowPostUpdateCard(false);
      return;
    }
    try {
      if (sessionStorage.getItem(SW_RELOADED_SESSION_KEY) === '1') {
        setDidJustAutoReload(true);
        sessionStorage.removeItem(SW_RELOADED_SESSION_KEY);
      }
    } catch {
      // ignore
    }

    if (getSeenAppVersion() !== APP_VERSION) {
      const t = setTimeout(() => setShowPostUpdateCard(true), 600);
      return () => clearTimeout(t);
    }
  }, [activeUser]);

  const handleDismissWelcome = () => {
    markAppVersionSeen(APP_VERSION);
    setShowPostUpdateCard(false);
  };

  const handleStartTourClick = () => {
    markAppVersionSeen(APP_VERSION);
    setShowPostUpdateCard(false);
    onStartTour('waiting');
  };

  const handleOpenGuideClick = () => {
    markAppVersionSeen(APP_VERSION);
    setShowPostUpdateCard(false);
    onOpenGuide();
  };

  const handleReloadForUpdate = () => {
    if (typeof caches !== 'undefined') {
      caches
        .keys()
        .then(keys =>
          Promise.all(
            keys
              .filter(k => k !== 'aksarasync-scanner-models-v1')
              .map(k => caches.delete(k))
          )
        )
        .finally(() => window.location.reload());
    } else {
      window.location.reload();
    }
  };

  return (
    <>
      {/* 1. Banner Live Update (saat deploy baru sedang diunduh / siap reload) */}
      {swState !== 'idle' && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[90] w-[calc(100%-1.5rem)] max-w-md pointer-events-auto">
          <div className="bg-slate-900 text-white border border-emerald-500/50 rounded-2xl shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <RefreshCw
                className={`h-4 w-4 text-emerald-400 shrink-0 ${
                  swState === 'installing' ? 'animate-spin' : ''
                }`}
              />
              <div className="min-w-0">
                <p className="text-xs font-extrabold leading-tight truncate">
                  {swState === 'installing'
                    ? 'Aplikasi sedang diperbarui...'
                    : `Update AksaraSync ${remoteUpdateLabel ? `(${remoteUpdateLabel}) ` : ''}tersedia!`}
                </p>
                <p className="text-[10px] text-slate-300 truncate">
                  {swState === 'installing'
                    ? 'Menyiapkan fitur terbaru di latar belakang'
                    : 'Muat ulang supaya fitur terbaru langsung aktif'}
                </p>
              </div>
            </div>
            {swState === 'ready' && (
              <button
                type="button"
                onClick={handleReloadForUpdate}
                className="text-[11px] font-extrabold bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-3 py-1.5 rounded-xl shrink-0 cursor-pointer active:scale-95 transition-all"
              >
                Muat Ulang
              </button>
            )}
          </div>
        </div>
      )}

      {/* 2. Kartu Sambutan Pasca-Update + Ajakan Tur Praktik (1x per versi, non-blocking) */}
      {showPostUpdateCard && (
        <div className="fixed bottom-20 md:bottom-6 left-3 right-3 md:left-6 md:right-auto md:w-[410px] z-[75] animate-in fade-in slide-in-from-bottom-4 duration-300">
          <div className="bg-white border-2 border-emerald-500/60 rounded-2xl shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-emerald-600 to-teal-600 text-white px-4 py-3 flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="p-1.5 bg-white/20 rounded-xl shrink-0 mt-0.5">
                  <Sparkles className="h-4 w-4 text-emerald-50" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[9.5px] font-black bg-white/25 px-1.5 py-0.5 rounded uppercase tracking-wider">
                      {didJustAutoReload ? 'Baru Diperbarui' : 'Update Baru'} • {APP_VERSION_LABEL}
                    </span>
                    <span className="text-[9.5px] text-emerald-100 font-medium">
                      {APP_RELEASE_DATE}
                    </span>
                  </div>
                  <h4 className="font-extrabold text-xs sm:text-sm leading-snug mt-0.5">
                    {APP_RELEASE_TITLE}
                  </h4>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDismissWelcome}
                className="p-1 text-white/80 hover:text-white hover:bg-white/15 rounded-lg cursor-pointer shrink-0"
                title="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Highlights */}
            <div className="p-3.5 space-y-2 max-h-56 overflow-y-auto">
              {APP_RELEASE_HIGHLIGHTS.map((h, i) => (
                <div key={i} className="flex items-start gap-2 text-[11px]">
                  <span className="text-sm leading-none shrink-0 mt-0.5">{h.emoji}</span>
                  <div className="min-w-0">
                    <span className="font-extrabold text-slate-800">{h.title}: </span>
                    <span className="text-slate-600">{h.desc}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Actions */}
            <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleStartTourClick}
                className="flex-1 text-[11px] font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-xs active:scale-95 transition-all whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Mulai Tur Praktik (1 Menit)</span>
              </button>
              <button
                type="button"
                onClick={handleOpenGuideClick}
                className="text-[11px] font-bold bg-white hover:bg-slate-100 text-slate-700 px-2.5 py-2 rounded-xl border border-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="h-3.5 w-3.5 text-emerald-600" />
                <span>Panduan</span>
              </button>
              <button
                type="button"
                onClick={handleDismissWelcome}
                className="text-[11px] font-bold text-slate-400 hover:text-slate-700 px-2 py-2 cursor-pointer"
              >
                Lewati
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
