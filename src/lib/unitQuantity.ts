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
