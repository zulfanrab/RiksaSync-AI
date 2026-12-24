/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Sparkles, Send, Bot, User, Trash2, CalendarDays, CloudSun, RefreshCw, AlertTriangle, MapPin, Wind, Droplets, CloudRain, Sun, X, Calendar, Pencil, PlusCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useUser } from '../context/UserContext';
import type { Manpower, ManpowerAbsence, Schedule, Unit } from '../types';
import {
  buildCompactAiContext,
  buildLocalOperationalSummary,
  runLocalScheduleAssistant,
  type AssistantDraftSchedule,
  type AssistantScheduleCard,
} from '../lib/scheduleAssistant';

interface Message {
  role: 'user' | 'model';
  text: string;
  isMeta?: boolean;
  cards?: AssistantScheduleCard[];
  draft?: AssistantDraftSchedule;
}

export interface SummaryWidgetProps {
  onClose?: () => void;
  isFloating?: boolean;
  summaryTrigger?: number;
  schedules?: Schedule[];
  manpowerList?: Manpower[];
  units?: Unit[];
  absences?: ManpowerAbsence[];
  onJumpToDate?: (dateStr: string) => void;
  onEditScheduleById?: (scheduleId: string) => void;
  onCreateScheduleDraft?: (draft: AssistantDraftSchedule) => void;
}

const CITIES = [
  { name: 'Jakarta (Pusat)', lat: -6.2088, lon: 106.8456 },
  { name: 'Bekasi (Kawasan Industri)', lat: -6.2383, lon: 106.9756 },
  { name: 'Karawang (KIIC/Kawasan)', lat: -6.3073, lon: 107.3006 },
  { name: 'Tangerang / Cilegon', lat: -6.1783, lon: 106.6300 },
  { name: 'Bandung', lat: -6.9175, lon: 107.6191 },
  { name: 'Semarang', lat: -6.9667, lon: 110.4167 },
  { name: 'Surabaya', lat: -7.2575, lon: 112.7521 },
  { name: 'Medan', lat: 3.5952, lon: 98.6722 },
];

interface LiveWeather {
  cityName: string;
  temp: number;
  humidity: number;
  windSpeed: number;
  weatherCode: number;
  condition: string;
  safetyLevel: 'safe' | 'warning' | 'danger';
  safetyStatus: string;
  lastUpdated: string;
}

// Custom high-fidelity inline markdown renderer
function MarkdownRenderer({ text, colorTheme = 'emerald' }: { text: string; colorTheme?: 'emerald' | 'slate' }) {
  const lines = text.split('\n');

  const formatBold = (str: string) => {
    const parts = str.split('**');
    return parts.map((part, i) => (
      i % 2 === 1 
        ? <strong key={i} className="text-white font-bold">{part}</strong> 
        : part
    ));
  };

  const bulletColor = colorTheme === 'emerald' ? 'bg-emerald-400' : 'bg-sky-400';
  const headingColor = colorTheme === 'emerald' ? 'text-emerald-300' : 'text-sky-300';
  const listDotColor = colorTheme === 'emerald' ? 'text-emerald-400' : 'text-sky-400';

  return (
    <div className="space-y-2 text-xs leading-relaxed text-slate-200">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1.5" />;

        // Headers (### or ####)
        if (trimmed.startsWith('###') || trimmed.startsWith('####')) {
          const content = trimmed.replace(/^###+\s*/, '');
          return (
            <h4 key={idx} className={`font-bold ${headingColor} text-[11px] mt-3 mb-1 tracking-wider uppercase flex items-center gap-1.5`}>
              <span className={`w-1.5 h-1.5 ${bulletColor} rounded-full animate-pulse`} />
              {content}
            </h4>
          );
        }

        // Main Headers (# or ##)
        if (trimmed.startsWith('#') || trimmed.startsWith('##')) {
          const content = trimmed.replace(/^##?\s*/, '');
          return (
            <h3 key={idx} className="font-extrabold text-white text-xs mt-4 mb-2 tracking-widest uppercase border-b border-emerald-800/40 pb-1">
              {content}
            </h3>
          );
        }

        // Bullet List Item (- , * , or •  — requires whitespace so **bold** is NOT eaten!)
        if (/^[-*•]\s+/.test(trimmed)) {
          const content = trimmed.replace(/^[-*•]\s+/, '');
          return (
            <div key={idx} className="ml-2 flex items-start gap-1.5 text-[11px] leading-relaxed pl-1 text-slate-300">
              <span className={`shrink-0 ${listDotColor} font-bold text-[10px] leading-relaxed`}>•</span>
              <span className="flex-1">{formatBold(content)}</span>
            </div>
          );
        }

        // Numbered List Item (1. , 2. , etc.)
        const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
        if (numMatch) {
          return (
            <div key={idx} className="ml-2 flex items-start gap-1.5 text-[11px] leading-relaxed pl-1 text-slate-300">
              <span className={`shrink-0 ${listDotColor} font-mono font-bold text-[10px] leading-relaxed`}>{numMatch[1]}</span>
              <span className="flex-1">{formatBold(numMatch[2])}</span>
            </div>
          );
        }

        // Standard Paragraph
        return (
          <p key={idx} className="text-[11px] text-slate-300">
            {formatBold(trimmed)}
          </p>
        );
      })}
    </div>
  );
}

const DEFAULT_GREETING: Message = {
  role: 'model',
  text: 'Halo! Saya siap bantu cari jadwal secara instan. Cukup ketik **nama klien** (mis. *"Maybank"*, *"Landmark"*), **tanggal** (*"jadwal besok"*), **cek tim kosong** (*"siapa ahli listrik kosong tgl 28?"*), atau **buat jadwal** (*"buat jadwal PT ABC besok jam 09:00 forklift 2 unit"*).',
  isMeta: true
};

export default function SummaryWidget({
  onClose,
  isFloating = false,
  summaryTrigger,
  schedules = [],
  manpowerList = [],
  units = [],
  absences = [],
  onJumpToDate,
  onEditScheduleById,
  onCreateScheduleDraft,
}: SummaryWidgetProps = {}) {
  const { activeUser, activeUserRole } = useUser();
  const [isChatMode, setIsChatMode] = useState<boolean>(true);
  const assistantCtx = useMemo(
    () => ({ schedules, manpowerList, units, absences }),
    [schedules, manpowerList, units, absences]
  );
  const [messages, setMessages] = useState<Message[]>(() => {
    try {
      const saved = sessionStorage.getItem('riksa_ai_messages');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          Array.isArray(parsed) &&
          parsed.length > 0 &&
          parsed.every(
            (m: any) => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string'
          )
        ) {
          return parsed;
        }
      }
    } catch {}
    return [DEFAULT_GREETING];
  });
  const [inputText, setInputText] = useState('');
  const [loadingChat, setLoadingChat] = useState(false);
  const [errorChat, setErrorChat] = useState<string | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const chatReqIdRef = useRef(0);

  // Sync messages to sessionStorage
  useEffect(() => {
    try {
      sessionStorage.setItem('riksa_ai_messages', JSON.stringify(messages));
    } catch {}
  }, [messages]);

  // Abort any in-flight AI chat fetch on unmount
  useEffect(() => {
    return () => {
      chatAbortRef.current?.abort();
    };
  }, []);

  // Standby (Summary) States
  const [summary, setSummary] = useState<string>('');
  const [loadingSummary, setLoadingSummary] = useState<boolean>(false);
  const [errorSummary, setErrorSummary] = useState<string | null>(null);
  const lastTriggerRef = useRef(summaryTrigger);

  // Live Weather States (Open-Meteo API integration)
  const [selectedCityIndex, setSelectedCityIndex] = useState<number>(0);
  const [weatherData, setWeatherData] = useState<LiveWeather | null>(null);
  const [loadingWeather, setLoadingWeather] = useState<boolean>(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);

  // Auto scroll in Chat Mode
  const scrollToBottom = () => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isChatMode) {
      scrollToBottom();
    }
  }, [messages, loadingChat, isChatMode]);

  // Fetch Live Weather from Open-Meteo API
  const fetchLiveWeather = async (cityIdx: number = selectedCityIndex) => {
    setLoadingWeather(true);
    setWeatherError(null);
    const targetCity = CITIES[cityIdx];

    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${targetCity.lat}&longitude=${targetCity.lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&timezone=Asia%2FJakarta`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Gagal mengambil data cuaca');
      const data = await res.json();
      const current = data.current;

      const temp = Math.round(current.temperature_2m);
      const humidity = current.relative_humidity_2m;
      const windSpeed = Math.round(current.wind_speed_10m);
      const code = current.weather_code;

      let condition = 'Cerah Berawan';
      let safetyLevel: 'safe' | 'warning' | 'danger' = 'safe';
      let safetyStatus = 'Kondisi aman & kondusif untuk seluruh pengerjaan inspeksi K3 luar ruangan.';

      if (code === 0) condition = 'Cerah ☀️';
      else if (code >= 1 && code <= 3) condition = 'Berawan ⛅';
      else if (code >= 45 && code <= 48) condition = 'Kabut Lapangan 🌫️';
      else if (code >= 51 && code <= 57) {
        condition = 'Gerimis Ringan 🌧️';
        safetyLevel = 'warning';
        safetyStatus = '⚠️ Waspada K3: Gerimis di lokasi. Gunakan APD jas hujan & perhatikan permukaan licin.';
      } else if (code >= 61 && code <= 67) {
        condition = 'Hujan Deras 🌧️';
        safetyLevel = 'danger';
        safetyStatus = '🛑 Bahaya K3: Hujan lebat. Wajib tunda pengujian PAA/Angkur TKPK/Listrik luar ruangan!';
      } else if (code >= 80 && code <= 82) {
        condition = 'Hujan Lokal / Showers 🌦️';
        safetyLevel = 'warning';
        safetyStatus = '⚠️ Waspada K3: Hujan lokal berpotensi membasahi peralatan listrik & struktur tinggi.';
      } else if (code >= 95) {
        condition = 'Badai Petir ⛈️';
        safetyLevel = 'danger';
        safetyStatus = '🛑 Bahaya K3 Petir: Hentikan seluruh pengujian luar ruangan & Penyalur Petir!';
      }

      // Append wind warning without erasing an existing rain/thunderstorm warning
      if (windSpeed > 25) {
        if (safetyLevel === 'safe') {
          safetyLevel = 'warning';
          safetyStatus = `⚠️ Waspada Angin Kencang (${windSpeed} km/j): Batasi kerja di ketinggian & PAA.`;
        } else {
          safetyStatus += ` Plus angin kencang (${windSpeed} km/j) — batasi kerja ketinggian & PAA.`;
        }
      }

      const now = new Date().toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }) + ' WIB';

      setWeatherData({
        cityName: targetCity.name,
        temp,
        humidity,
        windSpeed,
        weatherCode: code,
        condition,
        safetyLevel,
        safetyStatus,
        lastUpdated: now
      });
    } catch (err: any) {
      console.warn('Live weather fetch failed:', err);
      // Never show fabricated green "Aman" data when live weather cannot be verified for K3 field safety
      setWeatherData(null);
      setWeatherError('Data cuaca live Open-Meteo tidak dapat dimuat. Jangan jadikan acuan keselamatan K3 tanpa verifikasi langsung di lokasi.');
    } finally {
      setLoadingWeather(false);
    }
  };

  useEffect(() => {
    fetchLiveWeather(selectedCityIndex);
  }, [selectedCityIndex]);

  const fetchSummary = useCallback(async () => {
    setLoadingSummary(true);
    setErrorSummary(null);
    const localFallback = buildLocalOperationalSummary(assistantCtx);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8500);
      try {
        const res = await fetch('/api/ai-summary', { signal: controller.signal });
        if (!res.ok) throw new Error('Server ringkasan sedang sibuk.');
        const data = await res.json();
        setSummary(
          typeof data?.summary === 'string' && data.summary.trim()
            ? data.summary
            : localFallback
        );
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fallback otomatis ke ringkasan lokal yang akurat (anti-error)
      setSummary(localFallback);
    } finally {
      setLoadingSummary(false);
    }
  }, [assistantCtx]);

  const loadStandbyData = async () => {
    fetchSummary();
  };

  // Auto-refresh summary when schedules change (only if user has already generated a summary)
  useEffect(() => {
    if (summaryTrigger !== undefined && summaryTrigger !== lastTriggerRef.current) {
      lastTriggerRef.current = summaryTrigger;
      if (summary) {
        fetchSummary();
      }
    }
  }, [summaryTrigger, summary, fetchSummary]);

  const handleSendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || loadingChat) return;

    setErrorChat(null);
    setIsChatMode(true); // Automatically transition to chat mode if typing or action clicked

    // 1. Cek mesin penjadwalan lokal deterministik lebih dulu (0ms, akurat, anti-limit, mendukung kartu aksi)
    const localAnswer = runLocalScheduleAssistant(trimmed, assistantCtx);
    const userMsg: Message = { role: 'user', text: trimmed };

    if (localAnswer.handled) {
      setMessages(prev => [
        ...prev,
        userMsg,
        {
          role: 'model',
          text: localAnswer.reply,
          cards: localAnswer.cards,
          draft: localAnswer.draft,
        },
      ]);
      setInputText('');
      return;
    }

    // 2. Untuk pertanyaan analitis / terbuka -> teruskan ke Gemini dengan konteks ringkas pre-resolved + fallback lokal
    const conversationalOnly = messages.filter(m => !m.isMeta && typeof m.text === 'string' && m.text.trim());
    const firstUserIdx = conversationalOnly.findIndex(m => m.role === 'user');
    const cleanHistory = firstUserIdx >= 0
      ? conversationalOnly.slice(firstUserIdx).slice(-12).map(({ role, text }) => ({ role, text }))
      : [];

    setMessages(prev => [...prev, userMsg]);
    setInputText('');
    setLoadingChat(true);

    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;
    const reqId = ++chatReqIdRef.current;
    const timeoutId = setTimeout(() => controller.abort(), 11000);

    try {
      const response = await fetch('/api/ai-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: trimmed,
          history: cleanHistory,
          userName: activeUser || 'Tim Aksara',
          userRole: activeUserRole || 'Staff',
          compactContext: buildCompactAiContext(assistantCtx),
        })
      });

      if (!response.ok) {
        throw new Error('Server AI sedang sibuk.');
      }

      const data = await response.json();
      if (reqId !== chatReqIdRef.current) return;

      const replyText = typeof data?.reply === 'string' && data.reply.trim()
        ? data.reply
        : buildLocalOperationalSummary(assistantCtx);
      setMessages(prev => [...prev, { role: 'model', text: replyText }]);
    } catch (err: any) {
      if (reqId !== chatReqIdRef.current) return;
      // Fallback otomatis ke ringkasan lokal daripada menampilkan error buntu
      const fallback = `${buildLocalOperationalSummary(assistantCtx)}\n\n_Catatan: Koneksi Gemini sedang sibuk sementara. Pencarian nama klien, tanggal, bentrok, dan cek personil kosong tetap berjalan instan tanpa kuota._`;
      setMessages(prev => [
        ...prev,
        {
          role: 'model',
          text: fallback,
          isMeta: true,
        }
      ]);
    } finally {
      clearTimeout(timeoutId);
      if (reqId === chatReqIdRef.current) {
        setLoadingChat(false);
      }
    }
  };

  const handleClearChat = () => {
    chatAbortRef.current?.abort();
    chatReqIdRef.current += 1;
    setLoadingChat(false);
    const defaultMessages: Message[] = [
      {
        role: 'model',
        text: 'Halo! Percakapan telah dibersihkan. Silakan ajukan pertanyaan baru mengenai jadwal operasional lapangan.',
        isMeta: true
      }
    ];
    setMessages(defaultMessages);
    try {
      sessionStorage.setItem('riksa_ai_messages', JSON.stringify(defaultMessages));
    } catch {}
    setErrorChat(null);
  };

  const handleQuickQuestion = (question: string) => {
    handleSendMessage(question);
  };

  return (
    <div className="bg-emerald-950 text-white rounded-t-3xl sm:rounded-3xl p-4 sm:p-5 shadow-2xl flex flex-col h-full border border-emerald-700/60 relative overflow-hidden w-full">
      {/* Mobile Drag Indicator */}
      {onClose && (
        <div className="w-12 h-1 bg-emerald-700/70 rounded-full mx-auto mb-2.5 sm:hidden shrink-0" />
      )}

      {/* Dynamic Background Pattern */}
      <div className="absolute inset-0 bg-[linear-gradient(to_right,#022c22_1px,transparent_1px),linear-gradient(to_bottom,#022c22_1px,transparent_1px)] bg-[size:2rem_2rem] opacity-[0.12] pointer-events-none" />
      <div className="absolute -top-24 -right-24 w-64 h-64 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

      {/* 1. Header Area */}
      <div className="flex flex-wrap items-center justify-between border-b border-emerald-800/60 pb-3 mb-3.5 z-10 gap-2">
        <div className="flex items-center gap-2">
          <div className="bg-emerald-900 p-2 rounded-xl border border-emerald-800/80 shrink-0">
            <Sparkles className="h-4 w-4 text-emerald-300 animate-pulse" />
          </div>
          <div>
            <h3 className="font-extrabold text-emerald-50 text-xs sm:text-sm tracking-wider uppercase flex items-center gap-1.5">
              <span>AksaraSync AI</span>
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse inline-block" />
            </h3>
            <p className="text-[9px] text-emerald-400 font-mono uppercase tracking-widest hidden xs:block">
              {isChatMode ? 'Interactive Chat Session' : 'Operational & Weather Hub'}
            </p>
          </div>
        </div>

        {/* Tab Switcher: Cuaca/Ringkasan vs Chat */}
        <div className="flex items-center bg-emerald-900/70 p-0.5 rounded-xl border border-emerald-800/80">
          <button
            type="button"
            onClick={() => setIsChatMode(false)}
            className={`px-2 sm:px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
              !isChatMode
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'text-emerald-300 hover:text-white'
            }`}
          >
            Ringkasan & Cuaca
          </button>
          <button
            type="button"
            onClick={() => setIsChatMode(true)}
            className={`px-2 sm:px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
              isChatMode
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'text-emerald-300 hover:text-white'
            }`}
          >
            Chat AI
          </button>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {!isChatMode ? (
            summary && (
              <button
                onClick={loadStandbyData}
                disabled={loadingSummary}
                className="p-1.5 bg-emerald-900/40 hover:bg-emerald-800/60 disabled:opacity-50 border border-emerald-800/60 rounded-xl text-emerald-300 hover:text-white transition-all cursor-pointer flex items-center gap-1 text-[10px] font-bold"
                title="Perbarui Data Ringkasan"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingSummary ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline uppercase">Refresh</span>
              </button>
            )
          ) : (
            messages.length > 1 && (
              <button
                onClick={handleClearChat}
                disabled={loadingChat}
                className="p-1.5 bg-emerald-900/40 hover:bg-emerald-800/60 disabled:opacity-40 border border-emerald-800/60 rounded-xl text-emerald-300 hover:text-white transition-colors cursor-pointer"
                title="Bersihkan Chat"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )
          )}

          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 bg-emerald-900/60 hover:bg-emerald-800 text-emerald-300 hover:text-white rounded-xl transition-all cursor-pointer border border-emerald-800/60 active:scale-95"
              title="Tutup AI Assistant (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* 2. Main Workspace (Standby View vs Chat View) */}
      <div className="flex-1 overflow-y-auto pr-1 mb-4 z-10 scrollbar-thin scrollbar-thumb-emerald-800 scrollbar-track-transparent">
        <AnimatePresence mode="wait">
          {!isChatMode ? (
            // --- STANDBY VIEW (UNIFIED AUTO-SUMMARY & LOCAL WEATHER REPORT) ---
            <motion.div
              key="standby"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.25 }}
              className="flex flex-col gap-3 h-full"
            >
              {/* Dynamic Live Weather Status Bar (Open-Meteo API Real-Time Integration) */}
              <div className={`border p-3 rounded-2xl flex flex-col gap-2 shrink-0 transition-all ${
                weatherData?.safetyLevel === 'danger'
                  ? 'bg-rose-950/60 border-rose-800/60 text-rose-100'
                  : weatherData?.safetyLevel === 'warning'
                  ? 'bg-amber-950/60 border-amber-800/60 text-amber-100'
                  : 'bg-slate-900/60 border-emerald-800/30 text-slate-200'
              }`}>
                {/* Header Row: City Selector + Temp & Condition */}
                <div className="flex items-center justify-between gap-2 border-b border-emerald-800/20 pb-2">
                  <div className="flex items-center gap-2">
                    <div className="bg-sky-950 p-1.5 rounded-lg border border-sky-900 text-sky-400 shrink-0">
                      {loadingWeather ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : weatherData?.safetyLevel === 'danger' ? (
                        <CloudRain className="h-3.5 w-3.5 text-rose-400 animate-bounce" />
                      ) : weatherData?.safetyLevel === 'warning' ? (
                        <CloudSun className="h-3.5 w-3.5 text-amber-400" />
                      ) : (
                        <Sun className="h-3.5 w-3.5 text-amber-300" />
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <MapPin className="h-3 w-3 text-emerald-400 shrink-0" />
                      <select
                        value={selectedCityIndex}
                        onChange={(e) => setSelectedCityIndex(Number(e.target.value))}
                        disabled={loadingWeather}
                        className="bg-emerald-950/90 border border-emerald-800 text-white font-bold text-[11px] rounded-lg px-2 py-0.5 focus:outline-none focus:border-emerald-400 cursor-pointer"
                      >
                        {CITIES.map((c, i) => (
                          <option key={i} value={i} className="bg-slate-900 text-white">
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {weatherData && (
                    <div className="flex items-center gap-2 text-[11px] font-mono shrink-0">
                      <span className="font-bold text-white text-xs bg-emerald-900/60 px-2 py-0.5 rounded-md border border-emerald-700/50">
                        {weatherData.temp}°C
                      </span>
                      <span className="text-emerald-300 font-sans font-bold text-[10px]">
                        {weatherData.condition}
                      </span>
                      <button
                        onClick={() => fetchLiveWeather(selectedCityIndex)}
                        disabled={loadingWeather}
                        className="p-1 text-slate-400 hover:text-white transition-colors cursor-pointer"
                        title="Segarkan Cuaca Live"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingWeather ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Weather Metrics & K3 Safety Banner */}
                {weatherError ? (
                  <div className="flex items-start justify-between gap-2 bg-amber-950/70 border border-amber-700/50 rounded-xl p-2.5 text-[11px] text-amber-200">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>{weatherError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => fetchLiveWeather(selectedCityIndex)}
                      disabled={loadingWeather}
                      className="px-2 py-1 bg-amber-700/60 hover:bg-amber-600/80 text-white rounded-lg text-[10px] font-bold shrink-0 cursor-pointer transition-colors"
                    >
                      Coba Lagi
                    </button>
                  </div>
                ) : weatherData && (
                  <div className="space-y-1.5 text-[11px] leading-relaxed">
                    <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-300 font-mono">
                      <span className="flex items-center gap-1">
                        <Wind className="h-3 w-3 text-sky-400" /> Angin: <strong className="text-white">{weatherData.windSpeed} km/j</strong>
                      </span>
                      <span className="flex items-center gap-1">
                        <Droplets className="h-3 w-3 text-sky-400" /> Kelembaban: <strong className="text-white">{weatherData.humidity}%</strong>
                      </span>
                      <span className="text-slate-400 text-[9px]">
                        • Refreshed: {weatherData.lastUpdated}
                      </span>
                    </div>

                    <div className="text-[11px] font-medium pt-0.5">
                      {weatherData.safetyStatus}
                    </div>
                  </div>
                )}
              </div>

              {/* Main Expanded Operational Auto-Summary Pane */}
              <div className="flex-1 bg-emerald-900/30 border border-emerald-800/30 rounded-2xl p-4 flex flex-col justify-between overflow-y-auto">
                <div>
                  <h4 className="text-[10px] font-bold text-emerald-300 uppercase tracking-widest mb-2.5 flex items-center gap-1.5 border-b border-emerald-800/30 pb-2">
                    <CalendarDays className="h-3.5 w-3.5 text-emerald-400" />
                    Pusat Ringkasan Operasional Terpadu
                  </h4>
                  
                  {loadingSummary ? (
                    <div className="space-y-2.5 animate-pulse py-1">
                      <div className="h-3.5 bg-emerald-800/60 rounded-md w-1/4" />
                      <div className="h-3 bg-emerald-800/40 rounded-md w-full" />
                      <div className="h-3 bg-emerald-800/40 rounded-md w-11/12" />
                      <div className="h-3 bg-emerald-800/40 rounded-md w-5/6" />
                    </div>
                  ) : errorSummary ? (
                    <div className="text-[11px] text-red-300 flex items-start gap-1.5 bg-red-950/40 p-2.5 rounded-xl border border-red-900/30">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>{errorSummary}</span>
                    </div>
                  ) : summary ? (
                    <MarkdownRenderer text={summary} colorTheme="emerald" />
                  ) : (
                    <div className="flex flex-col items-center justify-center py-6 text-center h-full">
                      <Sparkles className="h-10 w-10 text-emerald-400 mb-3 animate-pulse" />
                      <p className="text-xs text-emerald-200 mb-4 max-w-md font-medium">
                        Dapatkan sintesis ringkasan jadwal & status penugasan tim PT Aksara Riksa Perdana secara instan dengan kecerdasan Gemini AI.
                      </p>
                      <button
                        onClick={fetchSummary}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-5 py-2.5 rounded-xl transition-all shadow-md active:scale-95 cursor-pointer flex items-center gap-2 border border-emerald-500/30"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Sintesis Ringkasan Jadwal (Manual)</span>
                      </button>
                    </div>
                  )}
                </div>
                {summary && (
                  <div className="text-[9px] text-emerald-500 font-mono mt-3 uppercase tracking-wider border-t border-emerald-800/20 pt-1.5 flex items-center justify-between">
                    <span>Sintesis jadwal real-time aktif</span>
                    <button
                      onClick={fetchSummary}
                      disabled={loadingSummary}
                      className="text-emerald-400 hover:text-white transition-colors flex items-center gap-1 font-bold uppercase"
                    >
                      <RefreshCw className={`h-2.5 w-2.5 ${loadingSummary ? 'animate-spin' : ''}`} />
                      Sintesis Ulang
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          ) : (
            // --- CHAT INTERFACE VIEW ---
            <motion.div
              key="chat"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              transition={{ duration: 0.25 }}
              className="space-y-3.5 h-full"
            >
              {messages.map((msg, index) => (
                <div
                  key={index}
                  className={`flex items-start gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  {msg.role !== 'user' && (
                    <div className="bg-emerald-900 p-1.5 rounded-xl border border-emerald-800 shrink-0 mt-0.5 shadow-md">
                      <Bot className="h-3.5 w-3.5 text-emerald-300" />
                    </div>
                  )}

                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-sm space-y-2.5 ${
                      msg.role === 'user'
                        ? 'bg-emerald-600 text-white rounded-tr-none'
                        : 'bg-emerald-900/60 text-slate-100 border border-emerald-800/40 rounded-tl-none whitespace-pre-wrap'
                    }`}
                  >
                    {msg.role === 'user' ? msg.text : <MarkdownRenderer text={msg.text} colorTheme="emerald" />}

                    {/* Kartu Jadwal Interaktif (Langsung klik ke Kalender / Edit) */}
                    {msg.cards && msg.cards.length > 0 && (
                      <div className="space-y-1.5 pt-1 border-t border-emerald-800/50">
                        {msg.cards.map(card => (
                          <div
                            key={card.id}
                            className="bg-emerald-950/75 border border-emerald-800/70 rounded-xl p-2.5 space-y-1.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-[11px] font-extrabold text-white truncate" title={card.client_name}>
                                  {card.client_name}
                                </p>
                                <p className="text-[10px] text-emerald-300 font-mono">
                                  {card.start_date}
                                  {card.end_date > card.start_date ? ` s.d. ${card.end_date}` : ''} · {card.time_label}
                                </p>
                              </div>
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md border shrink-0 ${
                                card.status === 'Completed'
                                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                                  : card.status === 'Draft'
                                    ? 'bg-slate-700/60 text-slate-200 border-slate-600'
                                    : 'bg-sky-500/20 text-sky-200 border-sky-500/40'
                              }`}>
                                {card.status === 'Completed' ? 'Selesai' : card.status === 'Draft' ? 'Draft' : 'Terjadwal'}
                              </span>
                            </div>

                            <p className="text-[10px] text-slate-300 truncate">
                              👥 {card.team_label}
                            </p>
                            {card.progress_label && (
                              <p className="text-[10px] text-amber-200 font-semibold">
                                📋 {card.progress_label}
                              </p>
                            )}

                            <div className="flex items-center gap-1.5 pt-1">
                              {onJumpToDate && (
                                <button
                                  type="button"
                                  onClick={() => onJumpToDate(card.start_date)}
                                  className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-[10px] font-bold cursor-pointer transition-colors"
                                >
                                  <Calendar className="h-3 w-3" />
                                  <span>Lihat di Kalender</span>
                                </button>
                              )}
                              {onEditScheduleById && (
                                <button
                                  type="button"
                                  onClick={() => onEditScheduleById(card.id)}
                                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-900 hover:bg-emerald-800 border border-emerald-700/70 text-emerald-100 text-[10px] font-bold cursor-pointer transition-colors"
                                >
                                  <Pencil className="h-3 w-3" />
                                  <span>Edit</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Tombol Buka Draft Jadwal ke Form */}
                    {msg.draft && onCreateScheduleDraft && (
                      <div className="pt-1 border-t border-emerald-800/50">
                        <button
                          type="button"
                          onClick={() => onCreateScheduleDraft(msg.draft!)}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-emerald-950 text-[11px] font-extrabold shadow-sm cursor-pointer transition-all active:scale-98"
                        >
                          <PlusCircle className="h-3.5 w-3.5" />
                          <span>Buka di Form Jadwal (Terisi Otomatis)</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {msg.role === 'user' && (
                    <div className="bg-emerald-800 p-1.5 rounded-xl shrink-0 mt-0.5 shadow-md">
                      <User className="h-3.5 w-3.5 text-emerald-100" />
                    </div>
                  )}
                </div>
              ))}

              {loadingChat && (
                <div className="flex items-start gap-2.5 justify-start">
                  <div className="bg-emerald-900 p-1.5 rounded-xl border border-emerald-800 shrink-0 mt-0.5">
                    <Bot className="h-3.5 w-3.5 text-emerald-300 animate-bounce" />
                  </div>
                  <div className="bg-emerald-900/40 rounded-2xl px-4 py-3 border border-emerald-800/40 flex items-center gap-1.5">
                    <div className="w-1.5 h-1.5 bg-emerald-300 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                    <div className="w-1.5 h-1.5 bg-emerald-300 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                    <div className="w-1.5 h-1.5 bg-emerald-300 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                  </div>
                </div>
              )}

              <div ref={chatEndRef} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 3. Interactive Quick Prompts & Suggestions Row */}
      <div className="z-10 pb-1.5 flex flex-wrap gap-1.5 border-t border-emerald-800/40 pt-3">
        <button
          type="button"
          onClick={() => handleQuickQuestion('Jadwal hari ini')}
          disabled={loadingChat}
          className="bg-emerald-900/50 hover:bg-emerald-800/80 border border-emerald-800/60 text-[10px] text-emerald-300 hover:text-white px-2.5 py-1.5 rounded-xl font-bold transition-all disabled:opacity-50 cursor-pointer active:scale-95"
        >
          📅 Hari Ini
        </button>
        <button
          type="button"
          onClick={() => handleQuickQuestion('Jadwal besok')}
          disabled={loadingChat}
          className="bg-emerald-900/50 hover:bg-emerald-800/80 border border-emerald-800/60 text-[10px] text-emerald-300 hover:text-white px-2.5 py-1.5 rounded-xl font-bold transition-all disabled:opacity-50 cursor-pointer active:scale-95"
        >
          📆 Besok
        </button>
        <button
          type="button"
          onClick={() => handleQuickQuestion('Siapa kosong besok?')}
          disabled={loadingChat}
          className="bg-emerald-900/50 hover:bg-emerald-800/80 border border-emerald-800/60 text-[10px] text-emerald-300 hover:text-white px-2.5 py-1.5 rounded-xl font-bold transition-all disabled:opacity-50 cursor-pointer active:scale-95"
        >
          👥 Siapa Kosong Besok
        </button>
        <button
          type="button"
          onClick={() => handleQuickQuestion('Cek sisa unit dan kendala')}
          disabled={loadingChat}
          className="bg-emerald-900/50 hover:bg-emerald-800/80 border border-emerald-800/60 text-[10px] text-emerald-300 hover:text-white px-2.5 py-1.5 rounded-xl font-bold transition-all disabled:opacity-50 cursor-pointer active:scale-95"
        >
          ⚠️ Sisa Unit &amp; Kendala
        </button>
        <button
          type="button"
          onClick={() => handleQuickQuestion('Cek bentrok jadwal')}
          disabled={loadingChat}
          className="bg-emerald-900/50 hover:bg-emerald-800/80 border border-emerald-800/60 text-[10px] text-emerald-300 hover:text-white px-2.5 py-1.5 rounded-xl font-bold transition-all disabled:opacity-50 cursor-pointer active:scale-95"
        >
          ⚡ Cek Bentrok
        </button>
      </div>

      {/* 4. Unified Input Field */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSendMessage(inputText);
        }}
        className="flex gap-2 mt-1 relative z-10"
      >
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          disabled={loadingChat}
          placeholder='Ketik nama klien ("Maybank"), tanggal, atau "siapa kosong besok?"'
          className="flex-1 bg-emerald-950/80 border border-emerald-800 rounded-xl px-3.5 py-2 text-xs text-white placeholder-emerald-500/80 focus:outline-none focus:border-emerald-400 focus:ring-1 focus:ring-emerald-400/20 transition-all"
        />
        <button
          type="submit"
          disabled={loadingChat || !inputText.trim()}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-900 text-white p-2 rounded-xl transition-all shadow-md flex items-center justify-center shrink-0 w-9 h-9 disabled:opacity-40 cursor-pointer active:scale-95"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
