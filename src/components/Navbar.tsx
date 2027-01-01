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
  activeTourLabel?: string;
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
  activeTourLabel,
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
    <header className="bg-white/95 backdrop-blur-md border-b border-slate-200 sticky top-0 z-40 px-3.5 py-2.5 sm:px-6 sm:py-3 shadow-2xs">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
        {/* Brand Logo & Name */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <Logo className="h-8 w-8 sm:h-10 sm:w-10 shrink-0" />
          <div className="min-w-0">
            <h1 className="font-sans font-extrabold text-sm sm:text-[17px] text-slate-900 tracking-tight leading-none truncate">
              AksaraSync
            </h1>
            <p className="hidden xs:block text-[9.5px] text-slate-500 mt-0.5 font-sans font-semibold tracking-wide truncate">
              PT Aksara Riksa Perdana
            </p>
          </div>
        </div>

        {/* Integration Status & Actions (Calm Corporate Palette) */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Notification Center */}
          <NotificationCenter manpowerList={manpowerList} units={units} />

          {/* Single Unified AI Assistant Trigger (replaces 3 duplicate AI buttons) */}
          {onToggleAi && (
            <button
              onClick={onToggleAi}
              className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] sm:text-xs px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-800 transition-colors cursor-pointer active:scale-95 focus:outline-none"
              title="Buka Asisten AI & Prakiraan Cuaca K3 (Ctrl+J)"
            >
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden sm:inline">Asisten AI</span>
            </button>
          )}

          {/* Neutral Utility Group: Tur, Panduan, Sync */}
          <div className="flex items-center gap-1">
            {onStartTour && (
              <button
                onClick={onStartTour}
                className="flex items-center gap-1 bg-white hover:bg-emerald-50 text-slate-600 hover:text-emerald-800 hover:border-emerald-200 font-semibold text-[11px] sm:text-xs px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-200 transition-colors cursor-pointer active:scale-95 focus:outline-none"
                title={
                  activeTourLabel
                    ? `Panduan Praktik Modul ${activeTourLabel}`
                    : 'Mulai Panduan Praktik Modul Aktif'
                }
              >
                <Play className="h-3 w-3 text-emerald-600" />
                <span className="hidden lg:inline">
                  {activeTourLabel ? `Praktik ${activeTourLabel}` : 'Praktik'}
                </span>
              </button>
            )}

            <button
              onClick={onOpenGuide}
              className="flex items-center gap-1 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 font-semibold text-[11px] sm:text-xs px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-200 transition-colors cursor-pointer active:scale-95 focus:outline-none"
              title="Buku Panduan Penggunaan Aplikasi"
            >
              <HelpCircle className="h-3.5 w-3.5 text-slate-500" />
              <span className="hidden sm:inline">Panduan</span>
            </button>

            <button
              onClick={onRefreshAll}
              disabled={isRefreshing}
              className="flex items-center gap-1 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 font-semibold text-[11px] sm:text-xs px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-200 transition-colors disabled:opacity-50 cursor-pointer focus:outline-none"
              title="Sinkronkan Ulang Data"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-slate-500 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline">Sync</span>
            </button>
          </div>

          {/* User Badge, Admin Manpower & Logout */}
          {activeUser && (
            <div className="flex items-center gap-1.5 sm:gap-2 border-l border-slate-200 pl-2 sm:pl-3 ml-0.5">
              <span
                className="sm:hidden max-w-[68px] truncate text-[10px] font-bold text-slate-700 bg-slate-100 px-2 py-1 rounded-md border border-slate-200"
                title={`${activeUser} (${activeUserRole || 'Staff'})`}
              >
                {activeUser}
              </span>
              <div className="hidden sm:block text-right">
                <span className="text-xs font-bold text-slate-800 block leading-none">{activeUser}</span>
                <span className="text-[9px] text-slate-500 font-semibold block mt-0.5 uppercase tracking-wider">{activeUserRole || 'Staff'}</span>
              </div>
              {canManageAdmin && onOpenManpowerMgmt && (
                <button
                  onClick={onOpenManpowerMgmt}
                  title="Kelola Manpower & Akun"
                  className="p-1.5 bg-white hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 text-slate-500 rounded-lg border border-slate-200 transition-colors flex items-center justify-center shrink-0 active:scale-95 cursor-pointer focus:outline-none"
                >
                  <Users className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                </button>
              )}
              <button
                onClick={handleLogoutClick}
                title="Ganti Profil Pengguna (Keluar)"
                className="p-1.5 bg-white hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 text-slate-400 rounded-lg border border-slate-200 transition-colors flex items-center justify-center shrink-0 active:scale-95 cursor-pointer focus:outline-none"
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
