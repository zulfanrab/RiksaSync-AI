import type { InspectionUnitCheck, Unit } from '../types';

export interface UnitDescItem {
  name: string;
  qty: number;
}

export interface GroupedUnitProgress {
  baseName: string;
  items: InspectionUnitCheck[];
  done: number;
  issues: number;
  pending: number;
}

/**
 * Parse teks deskripsi unit menjadi { name, qty } secara aman.
 * Hanya menganggap angka sebagai Qty jika memakai format eksplisit:
 * - "Gondola (5 Unit)" / "Gondola [5 Unit]"
 * - "Gondola 5 Unit" / "Gondola 5 unit" di akhir string
 * - "5x Gondola" di awal string
 * Tidak akan salah membaca kapasitas/nomor seri seperti "Genset 250 kVA" atau "Forklift 3 Ton".
 */
export function parseUnitDescriptionWithQty(raw: string): UnitDescItem {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { name: '', qty: 1 };

  // Format: "Nama Alat (5 Unit)" atau "Nama Alat (5)"
  const parenMatch = trimmed.match(/^(.+?)\s*\((\d+)\s*(?:unit|buah|pcs|set)?\)\s*$/i);
  if (parenMatch) {
    const qty = Math.max(1, Math.min(200, parseInt(parenMatch[2], 10) || 1));
    return { name: parenMatch[1].trim(), qty };
  }

  // Format: "Nama Alat 5 Unit" / "Nama Alat - 5 Unit"
  const suffixMatch = trimmed.match(/^(.+?)(?:\s*[-–—·]\s*|\s+)(\d+)\s+unit\s*$/i);
  if (suffixMatch) {
    const qty = Math.max(1, Math.min(200, parseInt(suffixMatch[2], 10) || 1));
    return { name: suffixMatch[1].trim(), qty };
  }

  // Format: "5x Nama Alat"
  const prefixMatch = trimmed.match(/^(\d+)\s*x\s+(.+)$/i);
  if (prefixMatch) {
    const qty = Math.max(1, Math.min(200, parseInt(prefixMatch[1], 10) || 1));
    return { name: prefixMatch[2].trim(), qty };
  }

  return { name: trimmed, qty: 1 };
}

/**
 * Format kembali { name, qty } ke string unit_descriptions yang kompatibel dengan
 * Surat Tugas Word/PDF, WA Dispatcher, dan database TEXT[] yang sudah ada.
 */
export function formatUnitDescriptionWithQty(name: string, qty: number): string {
  const cleanName = (name || '').trim();
  if (!cleanName) return '';
  const safeQty = Math.max(1, Math.min(200, Math.round(Number(qty) || 1)));
  if (safeQty <= 1) return cleanName;
  return `${cleanName} (${safeQty} Unit)`;
}

/**
 * Pecah deskripsi unit + quantity menjadi item checklist yang bisa dicentang per unit.
 * Contoh: "Gondola (5 Unit)" -> Gondola #1, Gondola #2, ..., Gondola #5.
 */
export function expandUnitDescriptionsToChecklist(
  unitDescriptions: string[] | undefined,
  unitIds: string[] | undefined,
  units: Unit[]
): InspectionUnitCheck[] {
  const descItems = (unitDescriptions || []).map(d => d.trim()).filter(Boolean);
  if (descItems.length > 0) {
    const result: InspectionUnitCheck[] = [];
    descItems.forEach((raw, rowIdx) => {
      const { name, qty } = parseUnitDescriptionWithQty(raw);
      if (!name) return;
      if (qty <= 1) {
        result.push({
          id: `desc-${rowIdx}`,
          name,
          status: 'belum',
          note: '',
        });
      } else {
        for (let i = 1; i <= qty; i++) {
          result.push({
            id: `desc-${rowIdx}-${i}`,
            name: `${name} #${i}`,
            status: 'belum',
            note: '',
          });
        }
      }
    });
    return result;
  }

  const unitNames = (unitIds || [])
    .map(uid => units.find(u => u.id === uid)?.unit_name)
    .filter((n): n is string => Boolean(n));

  return unitNames.map((name, idx) => ({
    id: `unit-${idx}`,
    name,
    status: 'belum',
    note: '',
  }));
}

/**
 * Hilangkan akhiran "#1", "#2" untuk mengelompokkan unit sejenis.
 */
export function getUnitBaseName(itemName: string): string {
  const stripped = (itemName || '').replace(/\s+#\d+\s*$/, '').trim();
  return stripped || itemName;
}

export function groupChecklistByBaseName(
  checklist: InspectionUnitCheck[]
): GroupedUnitProgress[] {
  const map = new Map<string, GroupedUnitProgress>();
  for (const item of checklist) {
    const baseName = getUnitBaseName(item.name);
    let group = map.get(baseName);
    if (!group) {
      group = { baseName, items: [], done: 0, issues: 0, pending: 0 };
      map.set(baseName, group);
    }
    group.items.push(item);
    if (item.status === 'selesai') group.done += 1;
    else if (item.status === 'kendala') group.issues += 1;
    else group.pending += 1;
  }
  return Array.from(map.values());
}

export interface ShortUnitCategoryMeta {
  code: string;
  fullName: string;
  badgeCls: string;
}

const SHORT_CATEGORY_META_MAP: Record<string, ShortUnitCategoryMeta> = {
  PTP: {
    code: 'PTP',
    fullName: 'Pesawat Tenaga dan Produksi (PTP)',
    badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  PAA: {
    code: 'PAA',
    fullName: 'Pesawat Angkat dan Angkut (PAA)',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  PUBT: {
    code: 'PUBT',
    fullName: 'Pesawat Uap dan Bejana Tekan (PUBT)',
    badgeCls: 'bg-orange-50 text-orange-700 border-orange-200',
  },
  'E&E': {
    code: 'E&E',
    fullName: 'Elevator & Eskalator',
    badgeCls: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  Listrik: {
    code: 'Listrik',
    fullName: 'Instalasi Listrik',
    badgeCls: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  Petir: {
    code: 'Petir',
    fullName: 'Instalasi Penyalur Petir',
    badgeCls: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  TKPK: {
    code: 'TKPK',
    fullName: 'Angkur & TKPK',
    badgeCls: 'bg-teal-50 text-teal-700 border-teal-200',
  },
  IPK: {
    code: 'IPK',
    fullName: 'Instalasi Proteksi Kebakaran',
    badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
  },
};

/**
 * Konversi nama kategori unit panjang (mis. "Pesawat Tenaga dan Produksi (PTP)")
 * menjadi kode singkat yang rapi (PTP, PAA, PUBT, E&E, Listrik, Petir, TKPK, IPK).
 */
export function getShortUnitCategory(rawNameOrSkp?: string | null): string {
  const raw = (rawNameOrSkp || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();

  if (/\b(ipk|proteksi kebakaran|kebakaran)\b/.test(lower)) return 'IPK';
  if (/\b(petir|penyalur petir|lightning)\b/.test(lower)) return 'Petir';
  if (/\b(listrik|instalasi listrik)\b/.test(lower)) return 'Listrik';
  if (/\b(e&e|elevator|eskalator|escalator|travelator)\b/.test(lower)) return 'E&E';
  if (/\b(tkpk|angkur|ketinggian)\b/.test(lower)) return 'TKPK';
  if (/\b(pubt|pesawat uap|bejana tekan)\b/.test(lower)) return 'PUBT';
  if (/\b(paa|pesawat angkat|angkat dan angkut)\b/.test(lower)) return 'PAA';
  if (/\b(ptp|pesawat tenaga|tenaga dan produksi)\b/.test(lower)) return 'PTP';

  // Jika ada singkatan dalam kurung seperti "Nama Unit (ABC)", gunakan singkatannya
  const acronym = raw.match(/\(([A-Za-z0-9&/]{2,10})\)\s*$/);
  if (acronym) return acronym[1].toUpperCase();

  return raw.length > 14 ? `${raw.slice(0, 12)}…` : raw;
}

export function getShortCategoryMeta(code: string): ShortUnitCategoryMeta {
  const existing = SHORT_CATEGORY_META_MAP[code];
  if (existing) return existing;
  return {
    code,
    fullName: code,
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-200',
  };
}

/**
 * Ambil daftar kode kategori K3 singkat unik dari unit_ids suatu jadwal.
 */
export function getScheduleShortUnitTags(
  unitIds: string[] | undefined,
  units: Unit[]
): ShortUnitCategoryMeta[] {
  const seen = new Set<string>();
  const result: ShortUnitCategoryMeta[] = [];

  for (const uid of unitIds || []) {
    const u = units.find(item => item.id === uid);
    if (!u) continue;
    const code = getShortUnitCategory(u.unit_name || u.required_skp);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    result.push(getShortCategoryMeta(code));
  }

  return result;
}

/**
 * Tebak kode kategori K3 singkat (PTP, PAA, PUBT, E&E, Listrik, Petir, TKPK, IPK)
 * untuk sebuah nama alat/deskripsi unit (mis. "Motor Diesel" -> "PTP", "Elevator (3 Unit)" -> "E&E").
 * Memanfaatkan unit_ids jadwal sebagai konteks untuk kasus ambigu (mis. Gondola bisa PAA atau TKPK).
 */
export function inferEquipmentShortCategory(
  equipDesc: string,
  scheduleUnitIds?: string[],
  units: Unit[] = []
): ShortUnitCategoryMeta | null {
  const baseName = parseUnitDescriptionWithQty(equipDesc).name.toLowerCase();
  const scheduleTags = getScheduleShortUnitTags(scheduleUnitIds, units);
  const scheduleCodes = new Set(scheduleTags.map(t => t.code));

  if (!baseName) {
    return scheduleTags.length === 1 ? scheduleTags[0] : null;
  }

  // 1. Proteksi Kebakaran (cek sebelum diesel/pompa agar "Pompa Diesel Hydrant" -> IPK)
  if (
    /\b(hydrant|hidran|fire\s*alarm|sprinkler|springkel|apar|mcfa|fm\s*200|kebakaran|jockey\s*pump|proteksi\s*kebakaran|ipk|smoke\s*detector|heat\s*detector|fire\s*pump)\b/.test(
      baseName
    )
  ) {
    return getShortCategoryMeta('IPK');
  }

  // 2. Penyalur Petir
  if (/\b(petir|penyalur\s*petir|lightning|penangkal\s*petir)\b/.test(baseName)) {
    return getShortCategoryMeta('Petir');
  }

  // 3. Instalasi Listrik (cek sebelum genset agar "Genset Control Panel" -> Listrik)
  if (
    /\b(listrik|panel|mdp|sdp|lvmdp|mvdp|trafo|transformator|grounding|pembumian|kabel\s*feeder|kapasitor\s*bank|capacitor|amf|ats|\bups\b|gardu|cubicle|switchgear)\b/.test(
      baseName
    )
  ) {
    return getShortCategoryMeta('Listrik');
  }

  // 4. Bucket Elevator & aerial/vehicle lifts adalah alat angkat-angkut (PAA), cek sebelum Elevator penumpang
  if (/\b(bucket\s*elevator|scissor\s*lift|boom\s*lift|car\s*lift)\b/.test(baseName)) {
    return getShortCategoryMeta('PAA');
  }

  // 5. Elevator & Eskalator
  if (
    /\b(elevator|eskalator|escalator|travelator|moving\s*walk|dumbwaiter|platform\s*lift|lift)\b/.test(
      baseName
    )
  ) {
    return getShortCategoryMeta('E&E');
  }

  // 6. Gondola (bisa masuk PAA atau TKPK tergantung klasifikasi jadwal)
  if (/\bgondola\b/.test(baseName)) {
    if (scheduleCodes.has('PAA') && !scheduleCodes.has('TKPK')) {
      return getShortCategoryMeta('PAA');
    }
    if (scheduleCodes.has('TKPK')) {
      return getShortCategoryMeta('TKPK');
    }
    return getShortCategoryMeta('PAA');
  }

  // 7. Angkur & TKPK
  if (
    /\b(angkur|anchor|tkpk|scaffolding|perancah|lifeline|fall\s*arrester|safety\s*net|suspended\s*platform|ketinggian)\b/.test(
      baseName
    )
  ) {
    return getShortCategoryMeta('TKPK');
  }

  // 8. PUBT (cek sebelum kompresor agar "Air Compressor Tank" / "Bejana Tekan" -> PUBT)
  if (
    /\b(pubt|boiler|ketel|bejana|tangki|tank|compressor\s*tank|air\s*receiver|receiver\s*tank|sterilizer|autoclave|silo|water\s*heater|heat\s*exchanger|reaktor|accumulator|dearator|deaerator|evaporator|separator|vessel|pipanisasi|pressure\s*vessel|tabung\s*tekan|lpg)\b/.test(
      baseName
    )
  ) {
    return getShortCategoryMeta('PUBT');
  }

  // 9. PAA (Pesawat Angkat dan Angkut)
  if (
    /\b(paa|forklift|crane|excavator|dump\s*truck|wheel\s*loader|loader|bulldozer|hoist|conveyor|reach\s*stacker|reach\s*truck|tractor|traktor|grader|bobcat|backhoe|scraper|compactor|roller|asphalt|hand\s*pallet|pallet\s*mover|manlift|scissor\s*lift|boom\s*lift|telehandler|winch|dongkrak|car\s*lift)\b/.test(
      baseName
    )
  ) {
    return getShortCategoryMeta('PAA');
  }

  // 10. PTP (Pesawat Tenaga dan Produksi)
  if (
    /\b(ptp|genset|generator|motor\s*diesel|diesel|mesin|turbin|furnace|tungku|kompresor|compressor|crusher|mixer|cnc|bubut|press|milling|gerinda|gergaji|welding|las|drilling|bor|plong|tenun|sentrifugal|injection\s*molding|pompa|kincir|penggerak\s*mula|motor\s*bakar)\b/.test(
      baseName
    )
  ) {
    return getShortCategoryMeta('PTP');
  }

  // 11. Fallback bila jadwal hanya memiliki 1 kategori unit
  if (scheduleTags.length === 1) {
    return scheduleTags[0];
  }

  return null;
}

/**
 * Ambil daftar unit yang BELUM selesai (masih 'belum' atau 'kendala')
 * dalam format unit_descriptions siap pakai untuk Jadwal Lanjutan hari berikutnya.
 */
export function buildRemainingUnitDescriptions(
  checklist: InspectionUnitCheck[]
): string[] {
  const groups = groupChecklistByBaseName(checklist);
  const remaining: string[] = [];
  for (const g of groups) {
    const remCount = g.items.filter(i => i.status !== 'selesai').length;
    if (remCount > 0) {
      remaining.push(formatUnitDescriptionWithQty(g.baseName, remCount));
    }
  }
  return remaining;
}
