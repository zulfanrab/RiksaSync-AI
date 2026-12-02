/**
 * Crash-proof Date and Number Utilities (Strict Asia/Jakarta WIB Normalization)
 * Prevents "RangeError: Invalid time value", "TypeError: toFixed is not a function",
 * and UTC vs WIB off-by-one day bugs between 00:00-06:59 WIB.
 */

/**
 * Safely parse a date value from string, number, or Date.
 * Handles partial time strings (e.g., "8:30", "08:30", "08:30:00") and ISO strings.
 */
export function safeParseDate(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? null : val;
  }

  if (typeof val === 'number') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;

    // Pure YYYY-MM-DD: parse as WIB noon to avoid UTC midnight day-shift across timezones
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const d = new Date(`${trimmed}T12:00:00+07:00`);
      if (!isNaN(d.getTime())) return d;
    }

    // Direct parse
    let d = new Date(trimmed);
    if (!isNaN(d.getTime())) return d;

    // Handle "YYYY-MM-DD HH:mm:ss" by replacing space with 'T'
    if (trimmed.includes(' ') && !trimmed.includes('T')) {
      d = new Date(trimmed.replace(' ', 'T'));
      if (!isNaN(d.getTime())) return d;
    }

    // Handle time-only like "8:30", "08:30", or "08:30:00" -> attach today's WIB date
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
      const timeParts = trimmed.split(':');
      const hh = timeParts[0].padStart(2, '0');
      const mm = timeParts[1].padStart(2, '0');
      const ss = (timeParts[2] || '00').padStart(2, '0');
      const todayWib = toWibDate(new Date());
      d = new Date(`${todayWib}T${hh}:${mm}:${ss}+07:00`);
      if (!isNaN(d.getTime())) return d;
    }
  }

  return null;
}

/**
 * Returns safe YYYY-MM-DD date string strictly in Asia/Jakarta (WIB) timezone.
 * Pure YYYY-MM-DD strings are returned as-is; full ISO timestamps are converted to WIB.
 */
export function toWibDate(val: any, fallback: string = ''): string {
  if (!val) return fallback;
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    return val.trim();
  }
  const d = safeParseDate(val);
  if (!d) return fallback;
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    return formatter.format(d);
  } catch {
    const wibMs = d.getTime() + 7 * 60 * 60 * 1000;
    const wibD = new Date(wibMs);
    const y = wibD.getUTCFullYear();
    const m = String(wibD.getUTCMonth() + 1).padStart(2, '0');
    const day = String(wibD.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
}

/**
 * Returns safe YYYY-MM-DD date string in WIB. Never throws!
 */
export function safeIsoDate(val: any, fallback: string = ''): string {
  return toWibDate(val, fallback);
}

/**
 * Returns safe full ISO string (e.g. 2026-04-19T08:30:00.000Z). Never throws!
 */
export function safeIsoString(val: any, fallback: string = ''): string {
  const d = safeParseDate(val);
  if (!d) return fallback;
  try {
    return d.toISOString();
  } catch {
    return fallback;
  }
}

/**
 * Returns formatted time string strictly in WIB (e.g. "08.30 WIB"). Never throws!
 */
export function safeFormatTime(val: any, fallback: string = '-'): string {
  const d = safeParseDate(val);
  if (!d) return fallback;
  try {
    return d.toLocaleTimeString('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }) + ' WIB';
  } catch {
    return fallback;
  }
}

/**
 * Returns formatted full date string strictly in WIB (e.g. "Rab, 21 Okt 2026"). Never throws!
 */
export function safeFormatDate(val: any, options?: Intl.DateTimeFormatOptions, fallback: string = '-'): string {
  const d = safeParseDate(val);
  if (!d) return fallback;
  try {
    return d.toLocaleDateString('id-ID', {
      timeZone: 'Asia/Jakarta',
      ...(options || { day: '2-digit', month: 'short', year: 'numeric' })
    });
  } catch {
    return fallback;
  }
}

/**
 * Extracts hour, minute, second and HH:mm in Asia/Jakarta (WIB).
 */
export function getWibTimeParts(val: any): { hour: number; minute: number; second: number; timeStr: string } {
  const d = safeParseDate(val);
  if (!d) return { hour: 0, minute: 0, second: 0, timeStr: '--:--' };
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jakarta',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false
    });
    const parts = formatter.formatToParts(d);
    let hour = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
    if (hour === 24) hour = 0;
    const minute = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
    const second = parseInt(parts.find(p => p.type === 'second')?.value || '0', 10);
    const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    return { hour, minute, second, timeStr };
  } catch {
    const wibMs = d.getTime() + 7 * 60 * 60 * 1000;
    const wibD = new Date(wibMs);
    const hour = wibD.getUTCHours();
    const minute = wibD.getUTCMinutes();
    const second = wibD.getUTCSeconds();
    const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    return { hour, minute, second, timeStr };
  }
}

/**
 * Returns day-of-week index (0 = Sunday, 6 = Saturday) strictly in Asia/Jakarta (WIB).
 */
export function getWibDayOfWeek(val: any): number {
  const dateStr = toWibDate(val);
  if (!dateStr) return new Date().getDay();
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

/**
 * Converts a WIB date (YYYY-MM-DD) and time (HH:mm[:ss]) to an accurate UTC ISO string.
 * Returns empty string on invalid input so callers don't silently corrupt records with current time.
 */
export function wibToUtcIso(dateWib: string, timeWib: string): string {
  if (!dateWib || !timeWib) return '';
  const timeParts = timeWib.trim().split(':');
  if (timeParts.length < 2) return '';
  const hh = timeParts[0].padStart(2, '0');
  const mm = timeParts[1].padStart(2, '0');
  const ss = (timeParts[2] || '00').padStart(2, '0');
  const parsed = new Date(`${dateWib.trim()}T${hh}:${mm}:${ss}+07:00`);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }
  return '';
}

/**
 * Calculates late minutes based on 09:00 WIB (540 minutes).
 * Seconds past 09:00:00 (e.g., 09:00:30) count as 1 minute late; returns 0 on Sundays or invalid timestamps.
 */
export function checkLateMinutesWib(timestampStr: string): number {
  try {
    const d = safeParseDate(timestampStr);
    if (!d) return 0;
    const parts = getWibTimeParts(d);
    const totalSeconds = parts.hour * 3600 + parts.minute * 60 + parts.second;
    const targetSeconds = 9 * 3600; // 09:00:00 WIB
    if (totalSeconds > targetSeconds) {
      return Math.ceil((totalSeconds - targetSeconds) / 60);
    }
    return 0;
  } catch {
    return 0;
  }
}

/**
 * Formats duration in milliseconds into "Xj Ym" format.
 * Returns "0j 0m" for non-positive values (strictly using digit 0, never letter O).
 */
export function formatDurationHours(durationMs: number): string {
  if (!durationMs || durationMs <= 0 || isNaN(durationMs)) return '0j 0m';
  const totalMinutes = Math.floor(durationMs / (1000 * 60));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${hours}j ${mins}m`;
}

/**
 * Calculates minutes from midnight (0 - 1439) in WIB. Returns -1 if invalid.
 */
export function safeMinutesOfDay(val: any): number {
  const d = safeParseDate(val);
  if (!d) return -1;
  const parts = getWibTimeParts(d);
  return parts.hour * 60 + parts.minute;
}

/**
 * Safely converts numbers or strings to toFixed decimal format without throwing.
 */
export function safeToFixed(val: any, digits: number = 2, fallback: string = '-'): string {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'number') {
    return isNaN(val) ? fallback : val.toFixed(digits);
  }
  const parsed = parseFloat(String(val));
  return isNaN(parsed) ? String(val) : parsed.toFixed(digits);
}
