/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { HelpCircle, RefreshCw, LogOut, Sparkles, Users, Play } from 'lucide-react';
import Logo from './Logo';
import { useUser } from '../context/UserContext';
import NotificationCenter from './NotificationCenter';
import { Manpower, Unit } from '../types';

interface NavbarProps {
  supabaseConnected: boolean;
  geminiConnected: boolean;
  onRefreshAll: () => void;
  isRefreshing: boolean;
  onOpenGuide: () => void;
  onStartTour?: () => void;
  onToggleAi?: () => void;
  manpowerList?: Manpower[];
  units?: Unit[];
  canManageAdmin?: boolean;
  onOpenManpowerMgmt?: () => void;
}

export default function Navbar({
  supabaseConnected,
  geminiConnected,
  onRefreshAll,
  isRefreshing,
  onOpenGuide,
  onStartTour,
  onToggleAi,
  manpowerList,
  units,
  canManageAdmin = false,
  onOpenManpowerMgmt
}: NavbarProps) {
  const { activeUser, activeUserRole, logout } = useUser();

  const handleLogoutClick = () => {
    if (window.confirm(`Keluar dari sesi ${activeUser || 'pengguna saat ini'}?`)) {
      logout();
    }
  };

  return (
    <header className="bg-white/95 backdrop-blur-md border-b border-slate-200 sticky top-0 z-40 px-3.5 py-2.5 sm:px-6 sm:py-3.5 shadow-xs">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
        {/* Brand Logo & Name */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <Logo className="h-8 w-8 sm:h-11 sm:w-11 shrink-0" />
          <div className="min-w-0">
            <h1 className="font-sans font-extrabold text-sm sm:text-lg text-slate-800 tracking-tight leading-none truncate">
              AksaraSync <span className="text-emerald-600 font-mono text-[10px] sm:text-xs uppercase font-bold">AI</span>
            </h1>
            <p className="hidden xs:block text-[9px] text-slate-400 mt-0.5 font-sans font-medium uppercase tracking-widest truncate">
              Manpower &amp; Inspection Engine
            </p>
          </div>
        </div>

        {/* Integration Status & Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Notification Center (Tampil di Desktop & HP) */}
          <NotificationCenter manpowerList={manpowerList} units={units} />

          {/* AI Assistant Quick Trigger */}
          {onToggleAi && (
            <button
              onClick={onToggleAi}
              className="flex items-center gap-1 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-[11px] sm:text-xs px-2 sm:px-2.5 py-1.5 rounded-lg border border-emerald-400/30 transition-all cursor-pointer shadow-2xs active:scale-95"
              title="Buka AksaraSync AI Assistant (Ctrl+J)"
            >
              <Sparkles className="h-3.5 w-3.5 text-emerald-200 animate-pulse" />
              <span className="hidden sm:inline">AI Chat</span>
            </button>
          )}

          {/* Tur Praktik Interaktif (Ikon kecil kompak) */}
          {onStartTour && (
            <button
              onClick={onStartTour}
              className="hidden sm:flex items-center gap-1 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold text-[11px] sm:text-xs px-2 py-1.5 rounded-lg border border-amber-200 transition-all cursor-pointer shadow-2xs active:scale-95"
              title="Mulai Tur Praktik Interaktif Ala Game"
            >
              <Play className="h-3 w-3 fill-current" />
              <span className="hidden lg:inline">Tur</span>
            </button>
          )}

          {/* Guide Button */}
          <button
            onClick={onOpenGuide}
            className="flex items-center gap-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold text-[11px] sm:text-xs px-2 py-1.5 sm:px-2.5 sm:py-1.5 rounded-lg border border-emerald-200 transition-all cursor-pointer shadow-2xs active:scale-95"
            title="Buku Panduan Penggunaan Aplikasi"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Panduan</span>
          </button>

          {/* Quick Action Button */}
          <button
            onClick={onRefreshAll}
            disabled={isRefreshing}
            className="flex items-center gap-1 bg-slate-50 hover:bg-slate-100 text-slate-700 hover:text-slate-900 font-bold text-[11px] sm:text-xs px-2 py-1.5 sm:px-3 sm:py-1.5 rounded-lg border border-slate-200 transition-all disabled:opacity-50 cursor-pointer"
            title="Sinkronkan Ulang Data"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Sync Data</span>
          </button>

          {/* User Badge & Switch Account */}
          {activeUser && (
            <div className="flex items-center gap-1.5 sm:gap-2 border-l border-slate-200 pl-2 sm:pl-3">
              {/* Compact mobile user pill */}
              <span
                className="sm:hidden max-w-[68px] truncate text-[10px] font-bold text-slate-700 bg-slate-100 px-2 py-1 rounded-md border border-slate-200"
                title={`${activeUser} (${activeUserRole || 'Staff'})`}
              >
                {activeUser}
              </span>
              <div className="hidden sm:block text-right">
                <span className="text-xs font-bold text-slate-800 block leading-none">{activeUser}</span>
                <span className="text-[9px] text-emerald-600 font-bold block mt-0.5 uppercase tracking-wider">{activeUserRole || 'Staff'}</span>
              </div>
              {canManageAdmin && onOpenManpowerMgmt && (
                <button
                  onClick={onOpenManpowerMgmt}
                  title="Kelola Manpower & Akun"
                  className="p-1.5 bg-slate-50 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 text-slate-500 rounded-lg border border-slate-200 transition-all flex items-center justify-center shrink-0 active:scale-95 cursor-pointer"
                >
                  <Users className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                </button>
              )}
              <button
                onClick={handleLogoutClick}
                title="Ganti Profil Pengguna (Keluar)"
                className="p-1.5 bg-slate-50 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 text-slate-400 rounded-lg border border-slate-200 transition-all flex items-center justify-center shrink-0 active:scale-95 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
