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
  UPDATE_RELOAD_GUARD_KEY,
  getSeenAppVersion,
  markAppVersionSeen,
} from '../lib/appVersion';
import type { TourChapterId } from './InteractiveTour';

interface AppUpdateNotifierProps {
  activeUser: string | null;
  onStartTour: (chapterId?: TourChapterId) => void;
  onOpenGuide: () => void;
}

function wasRecentlyReloadedForVersion(version: string): boolean {
  if (!version || typeof window === 'undefined') return false;
  try {
    const raw = sessionStorage.getItem(UPDATE_RELOAD_GUARD_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { version?: string; at?: number };
    // Jika baru saja klik Muat Ulang untuk versi ini dalam 5 menit terakhir, tahan agar tidak loop
    return parsed.version === version && Date.now() - Number(parsed.at || 0) < 5 * 60 * 1000;
  } catch {
    return false;
  }
}

export default function AppUpdateNotifier({
  activeUser,
  onStartTour,
  onOpenGuide,
}: AppUpdateNotifierProps) {
  const [swState, setSwState] = useState<'idle' | 'installing' | 'ready'>('idle');
  const [remoteVersion, setRemoteVersion] = useState<string | null>(null);
  const [remoteUpdateLabel, setRemoteUpdateLabel] = useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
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
        const latestVer = typeof data?.version === 'string' ? data.version.trim() : '';
        if (latestVer && latestVer !== APP_VERSION) {
          if (wasRecentlyReloadedForVersion(latestVer)) return;
          setRemoteVersion(latestVer);
          setRemoteUpdateLabel(data.label || 'terbaru');
          setSwState('ready');
        } else if (latestVer && latestVer === APP_VERSION) {
          // Sudah di versi terbaru: bersihkan guard & tutup banner bila ada
          try {
            sessionStorage.removeItem(UPDATE_RELOAD_GUARD_KEY);
          } catch {
            // ignore
          }
          setSwState('idle');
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

  const handleReloadForUpdate = async () => {
    try {
      if (remoteVersion) {
        sessionStorage.setItem(
          UPDATE_RELOAD_GUARD_KEY,
          JSON.stringify({ version: remoteVersion, at: Date.now() }),
        );
      }
      sessionStorage.setItem(SW_RELOADED_SESSION_KEY, '1');
    } catch {
      // ignore
    }

    try {
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter(k => k !== 'aksarasync-scanner-models-v1')
            .map(k => caches.delete(k)),
        );
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.update().catch(() => {})));
      }
    } catch {
      // ignore
    } finally {
      window.location.reload();
    }
  };

  return (
    <>
      {/* 1. Banner Live Update (posisi pojok kanan bawah agar tidak menutupi tombol Navbar) */}
      {swState !== 'idle' && !bannerDismissed && (
        <div className="fixed bottom-20 md:bottom-5 right-3 sm:right-5 z-[90] w-[calc(100%-1.5rem)] max-w-sm pointer-events-auto">
          <div className="bg-slate-900 text-white border border-emerald-500/50 rounded-2xl shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5">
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
            <div className="flex items-center gap-1 shrink-0">
              {swState === 'ready' && (
                <button
                  type="button"
                  onClick={handleReloadForUpdate}
                  className="text-[11px] font-extrabold bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-3 py-1.5 rounded-xl cursor-pointer active:scale-95 transition-all"
                >
                  Muat Ulang
                </button>
              )}
              <button
                type="button"
                onClick={() => setBannerDismissed(true)}
                className="p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer transition-colors"
                title="Tutup sementara"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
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
