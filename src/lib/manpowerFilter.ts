import type { Manpower } from '../types';

const EXTERNAL_ROLE_RE = /\b(eksternal|external|mitra|vendor|freelance)\b/i;

/**
 * Menentukan secara ketat apakah personel merupakan Eksternal / Mitra / Vendor.
 * Mengecek BOTH `status` dan `kategori_tim` (serta role/jabatan) karena migrasi DB lama
 * sempat memberi nilai DEFAULT 'Internal' pada kolom `kategori_tim` untuk baris `status = 'external'`.
 */
export function isExternalManpower(
  person: Partial<Manpower> | null | undefined
): boolean {
  if (!person) return true;
  const status = String(person.status || '').trim().toLowerCase();
  const kat = String(person.kategori_tim || '').trim().toLowerCase();
  const role = String(person.role || '').trim();
  const jabatan = String(person.jabatan_resmi || '').trim();

  if (status === 'external' || status === 'eksternal') return true;
  if (kat === 'eksternal' || kat === 'external') return true;
  if (EXTERNAL_ROLE_RE.test(role) || EXTERNAL_ROLE_RE.test(jabatan)) return true;
  return false;
}

/**
 * Menentukan apakah personel merupakan tim Internal PT Aksara Riksa Perdana.
 * Secara default juga mewajibkan `status_aktif !== false`.
 */
export function isInternalManpower(
  person: Partial<Manpower> | null | undefined,
  opts?: { requireActive?: boolean }
): boolean {
  if (!person) return false;
  if (isExternalManpower(person)) return false;
  if (opts?.requireActive !== false && person.status_aktif === false) return false;
  return true;
}

function slugifyEmailPart(val: string): string {
  return val.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Bangun himpunan identitas (email, slug email, dan nama lengkap) milik personel eksternal
 * agar log absensi/izin nyasar dari pihak eksternal tidak ikut masuk ke rekap absensi internal.
 */
export function buildExternalIdentitySet(manpowerList: Manpower[]): {
  emails: Set<string>;
  names: Set<string>;
} {
  const emails = new Set<string>();
  const names = new Set<string>();

  for (const mp of manpowerList || []) {
    if (!isExternalManpower(mp)) continue;

    const explicitEmail = String((mp as { email?: string }).email || '').trim().toLowerCase();
    if (explicitEmail) emails.add(explicitEmail);

    const candidates = [mp.name, mp.nama_panggilan, mp.nama_lengkap];
    for (const raw of candidates) {
      const clean = String(raw || '').trim().toLowerCase();
      if (!clean) continue;
      names.add(clean);
      const slug = slugifyEmailPart(clean);
      if (slug) {
        emails.add(`${slug}@aksarariksapjk3.com`);
      }
    }
  }

  return { emails, names };
}

export function isRecordFromExternalManpower(
  email: string | null | undefined,
  name: string | null | undefined,
  externalIds: { emails: Set<string>; names: Set<string> }
): boolean {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail && externalIds.emails.has(cleanEmail)) return true;

  const cleanName = String(name || '').trim().toLowerCase();
  if (cleanName && externalIds.names.has(cleanName)) return true;

  return false;
}
