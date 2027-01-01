/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Importer CSV Idempotent + Verifikator Otomatis `cek_hasil_status.csv`:
 * - Membaca UTF-8 CSV dengan benar (nomor HP selalu dibaca sebagai TEXT, menjaga angka 0 di depan).
 * - Aman diulang berkali-kali tanpa menghasilkan duplikat (`kode_klien` + `import_key`).
 * - Menyambungkan `klien.csv` ke tabel `public.clients` yang sudah ada (Single Master Klien).
 * - Baris bermasalah masuk ke `fu_perlu_dicek` (tidak dibuang diam-diam), `PT XXX` dilewati.
 * - Membandingkan hasil kalkulasi per `2027-01-01` terhadap `cek_hasil_status.csv` & menjelaskan setiap selisih.
 */

import { supabase, isSupabaseConfigured } from './supabase';
import {
  DEFAULT_FOLLOWUP_SETTINGS,
  type CsvImportResultReport,
  type CsvVerificationMismatch,
  type FollowUpClient,
  type FollowUpJob,
  type FollowUpLog,
  type FollowUpMasterCategory,
} from '../types/followup';
import {
  computeAllClientRows,
  normalizeIsoDate,
  parseIndonesianMonthName,
} from './followUpEngine';

/**
 * Parser CSV standar RFC-4180 (UTF-8, strip BOM, mendukung koma & newline di dalam tanda kutip).
 * Seluruh kolom tetap dibaca sebagai string agar nomor HP tidak kehilangan angka 0 di depan.
 */
export function parseUtf8Csv(rawText: string): Record<string, string>[] {
  const text = (rawText || '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  const out: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    if (cells.every((c) => !c.trim())) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      if (headers[c]) obj[headers[c]] = (cells[c] ?? '').trim();
    }
    out.push(obj);
  }
  return out;
}

export interface CsvImportFilesInput {
  klienCsv?: string;
  followUpCsv?: string;
  pekerjaanCsv?: string;
  masterPilihanCsv?: string;
  cekHasilStatusCsv?: string;
}

function normalizeMatchText(s?: string | null): string {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isPtXxxTestRow(name?: string | null): boolean {
  const n = normalizeMatchText(name).replace(/\./g, '');
  return n === 'pt xxx' || n === 'xxx';
}

export async function runFollowUpCsvImport(
  files: CsvImportFilesInput,
  actorName: string,
  onProgress?: (label: string) => void
): Promise<CsvImportResultReport> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Koneksi Supabase belum aktif.');
  }

  const report: CsvImportResultReport = {
    clientsUpserted: 0,
    clientsMatchedExisting: 0,
    fuInserted: 0,
    fuSkippedTest: 0,
    fuEmptyTahapCount: 0,
    fuFlaggedReview: 0,
    jobsInserted: 0,
    jobsSkippedHeader: 0,
    jobsFlaggedReview: 0,
    masterOptionsAdded: 0,
  };

  // 1. Impor Master Pilihan (opsional, idempotent)
  if (files.masterPilihanCsv) {
    onProgress?.('Menyinkronkan master pilihan dropdown...');
    const rows = parseUtf8Csv(files.masterPilihanCsv);
    const validCats = new Set<FollowUpMasterCategory>([
      'tahap',
      'kanal',
      'jenis_klien',
      'pic_internal',
      'jenis_alat',
      'bulan',
    ]);
    const seen = new Set<string>();
    const toUpsert: Array<{ kategori: string; nilai: string; urutan: number; aktif: boolean; created_by: string }> = [];
    rows.forEach((r, idx) => {
      const kat = (r.kategori || '').trim().toLowerCase() as FollowUpMasterCategory;
      const val = (r.nilai || '').trim();
      if (!validCats.has(kat) || !val) return;
      const key = `${kat}::${val.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      toUpsert.push({ kategori: kat, nilai: val, urutan: idx + 1, aktif: true, created_by: actorName });
    });

    if (toUpsert.length > 0) {
      const { error } = await supabase
        .from('fu_master_pilihan')
        .upsert(toUpsert, { onConflict: 'kategori,nilai', ignoreDuplicates: true });
      if (error) throw new Error(`Gagal impor master_pilihan: ${error.message}`);
      report.masterOptionsAdded = toUpsert.length;
    }
  }

  // 2. Muat semua klien existing di `public.clients` untuk menyambungkan Single Master tanpa duplikasi
  onProgress?.('Membaca master klien yang sudah ada...');
  const { data: existingClientsRaw, error: fetchClientsErr } = await supabase
    .from('clients')
    .select('*')
    .limit(5000);
  if (fetchClientsErr) throw new Error(`Gagal membaca tabel clients: ${fetchClientsErr.message}`);

  const existingClients = (existingClientsRaw || []) as FollowUpClient[];
  const byKode = new Map<string, FollowUpClient>();
  const byNormName = new Map<string, FollowUpClient>();
  for (const c of existingClients) {
    if (c.kode_klien) byKode.set(c.kode_klien.trim().toUpperCase(), c);
    if (c.client_name) byNormName.set(normalizeMatchText(c.client_name), c);
  }

  // 3. Impor `klien.csv` ke `public.clients`
  if (files.klienCsv) {
    onProgress?.('Menyinkronkan master klien (klien.csv)...');
    const klienRows = parseUtf8Csv(files.klienCsv);
    const nowIso = new Date().toISOString();

    for (const r of klienRows) {
      const nama = (r.nama || '').trim();
      const kode = (r.id_klien || '').trim().toUpperCase();
      if (!nama || isPtXxxTestRow(nama)) continue;

      const aliases = (r.nama_data_lama || '')
        .split(';')
        .map((a) => normalizeMatchText(a))
        .filter(Boolean);

      let matched = (kode ? byKode.get(kode) : undefined) || byNormName.get(normalizeMatchText(nama));
      if (!matched) {
        for (const al of aliases) {
          const hit = byNormName.get(al);
          if (hit) {
            matched = hit;
            break;
          }
        }
      }

      const bulanNum = parseIndonesianMonthName(r.bulan_target);
      const barisNum = parseInt(r.baris_excel || '', 10);
      const csvRowPayload = {
        kode_klien: kode || null,
        client_name: nama,
        grup: r.grup || null,
        jenis_klien: r.jenis_klien || null,
        pic_name: r.pic || matched?.pic_name || '',
        pic_phone: r.no_hp || matched?.pic_phone || '',
        pic_2: r.pic_2 || null,
        no_hp_2: r.no_hp_2 || null,
        client_address: r.lokasi || matched?.client_address || null,
        bulan_target: bulanNum,
        tahun_input: 2026, // Aturan impor: target bulan memakai 2026
        catatan: r.catatan || null,
        nama_data_lama: r.nama_data_lama || null,
        link_penawaran: r.link_penawaran || null,
        tgl_periksa_manual: normalizeIsoDate(r.tgl_periksa_manual),
        baris_excel: Number.isFinite(barisNum) ? barisNum : null,
        updated_at: nowIso,
        updated_by: actorName,
      };

      if (matched) {
        const { data: updated, error } = await supabase
          .from('clients')
          .update(csvRowPayload)
          .eq('id', matched.id)
          .select('*')
          .single();
        if (error) throw new Error(`Gagal memperbarui klien ${kode || nama}: ${error.message}`);
        const saved = updated as FollowUpClient;
        if (saved.kode_klien) byKode.set(saved.kode_klien.toUpperCase(), saved);
        byNormName.set(normalizeMatchText(saved.client_name), saved);
        report.clientsMatchedExisting++;
        report.clientsUpserted++;
      } else {
        const { data: inserted, error } = await supabase
          .from('clients')
          .insert([{ ...csvRowPayload, created_by: actorName }])
          .select('*')
          .single();
        if (error) throw new Error(`Gagal menambah klien ${kode || nama}: ${error.message}`);
        const saved = inserted as FollowUpClient;
        if (saved.kode_klien) byKode.set(saved.kode_klien.toUpperCase(), saved);
        byNormName.set(normalizeMatchText(saved.client_name), saved);
        report.clientsUpserted++;
      }
    }
  }

  const perluDicekBatch: Array<{
    sumber: 'follow_up' | 'pekerjaan';
    baris_excel: number | null;
    alasan: string[];
    raw_payload: Record<string, string>;
    status_review: 'pending';
    import_key: string;
  }> = [];

  // 4. Impor `follow_up.csv`
  if (files.followUpCsv) {
    onProgress?.('Mengimpor riwayat follow up (follow_up.csv)...');
    const fuRows = parseUtf8Csv(files.followUpCsv);
    const validFuBatch: any[] = [];

    fuRows.forEach((r, idx) => {
      const nama = (r.nama_klien || '').trim();
      if (isPtXxxTestRow(nama)) {
        report.fuSkippedTest++;
        return;
      }

      const barisNum = parseInt(r.baris_excel || '', 10);
      const safeBaris = Number.isFinite(barisNum) ? barisNum : idx + 2;
      const kode = (r.id_klien || '').trim().toUpperCase();
      const matchedClient =
        (kode.startsWith('K-') ? byKode.get(kode) : undefined) ||
        (nama ? byNormName.get(normalizeMatchText(nama)) : undefined);
      const tglFu = normalizeIsoDate(r.tanggal_fu);
      const tahap = (r.tahap || '').trim();

      const alasan: string[] = [];
      if (!nama) alasan.push('FU tanpa nama klien');
      else if (!matchedClient) alasan.push('Klien tidak terdaftar');
      if (!tglFu) alasan.push('FU tanpa tanggal valid');

      // Baris tanpa klien/tanggal masuk Perlu Dicek (tidak dibuang diam-diam!)
      if (alasan.length > 0) {
        if (!tahap) alasan.push('Tahap kosong');
        perluDicekBatch.push({
          sumber: 'follow_up',
          baris_excel: safeBaris,
          alasan,
          raw_payload: r,
          status_review: 'pending',
          import_key: `review_fu_row_${safeBaris}`,
        });
        report.fuFlaggedReview++;
        return;
      }

      // Baris klien valid + tanggal valid tetapi tahap kosong: tetap masuk timeline (tidak menimpa status klien) + ikut dicatat di Perlu Dicek bila ingin dilengkapi
      if (!tahap) {
        report.fuEmptyTahapCount++;
        perluDicekBatch.push({
          sumber: 'follow_up',
          baris_excel: safeBaris,
          alasan: ['Tahap kosong (sudah masuk timeline tanpa menimpa status klien)'],
          raw_payload: r,
          status_review: 'pending',
          import_key: `review_fu_tahap_row_${safeBaris}`,
        });
      }

      validFuBatch.push({
        client_id: matchedClient!.id,
        kode_klien: matchedClient!.kode_klien || kode || null,
        tanggal_fu: tglFu,
        pic_internal: (r.pic_internal || '').trim() || null,
        kanal: (r.kanal || '').trim() || null,
        isi: (r.isi || '').trim(),
        tahap: tahap || null,
        fu_berikutnya: normalizeIsoDate(r.fu_berikutnya),
        catatan: (r.catatan || '').trim() || null,
        tracking_cashback: (r.tracking_cashback || '').trim() || null,
        link_dokumen: (r.link_dokumen || '').trim() || null,
        baris_excel: safeBaris,
        import_key: `csv_fu_row_${safeBaris}`,
        created_by: actorName,
        updated_by: actorName,
      });
    });

    for (let i = 0; i < validFuBatch.length; i += 150) {
      const chunk = validFuBatch.slice(i, i + 150);
      const { error } = await supabase
        .from('fu_logs')
        .upsert(chunk, { onConflict: 'import_key' });
      if (error) throw new Error(`Gagal impor follow_up batch ${i + 1}: ${error.message}`);
    }
    report.fuInserted = validFuBatch.length;
  }

  // 5. Impor `pekerjaan.csv`
  if (files.pekerjaanCsv) {
    onProgress?.('Mengimpor riwayat pekerjaan & link dokumen (pekerjaan.csv)...');
    const jobRows = parseUtf8Csv(files.pekerjaanCsv);
    const validJobsBatch: any[] = [];

    jobRows.forEach((r, idx) => {
      if ((r.tgl_pemeriksaan || '').trim().toLowerCase() === 'tgl pemeriksaan') {
        report.jobsSkippedHeader++;
        return;
      }
      const nama = (r.nama_klien || '').trim();
      if (isPtXxxTestRow(nama)) return;

      const barisNum = parseInt(r.baris_excel || '', 10);
      const safeBaris = Number.isFinite(barisNum) ? barisNum : idx + 2;
      const kode = (r.id_klien || '').trim().toUpperCase();
      const matchedClient =
        (kode.startsWith('K-') ? byKode.get(kode) : undefined) ||
        (nama ? byNormName.get(normalizeMatchText(nama)) : undefined);
      const tglPeriksa = normalizeIsoDate(r.tgl_pemeriksaan);

      const alasan: string[] = [];
      if (!nama) alasan.push('Pekerjaan tanpa nama klien');
      else if (!matchedClient) alasan.push('Klien tidak terdaftar');
      if (!tglPeriksa) alasan.push('Pekerjaan tanpa tanggal pemeriksaan');

      if (alasan.length > 0) {
        perluDicekBatch.push({
          sumber: 'pekerjaan',
          baris_excel: safeBaris,
          alasan,
          raw_payload: r,
          status_review: 'pending',
          import_key: `review_pek_row_${safeBaris}`,
        });
        report.jobsFlaggedReview++;
        return;
      }

      validJobsBatch.push({
        client_id: matchedClient!.id,
        kode_klien: matchedClient!.kode_klien || kode || null,
        tgl_pemeriksaan: tglPeriksa,
        lokasi: (r.lokasi || '').trim() || null,
        jenis_alat: (r.jenis_alat || '').trim() || null,
        no_bap: (r.no_bap || '').trim() || null,
        link_penawaran: (r.link_penawaran || '').trim() || null,
        link_invoice: (r.link_invoice || '').trim() || null,
        link_faktur_pajak: (r.link_faktur_pajak || '').trim() || null,
        link_kwitansi: (r.link_kwitansi || '').trim() || null,
        link_bap: (r.link_bap || '').trim() || null,
        link_laporan: (r.link_laporan || '').trim() || null,
        link_suket: (r.link_suket || '').trim() || null,
        catatan: (r.catatan || '').trim() || null,
        nama_data_lama: (r.nama_data_lama || '').trim() || null,
        baris_excel: safeBaris,
        import_key: `csv_pek_row_${safeBaris}`,
        created_by: actorName,
        updated_by: actorName,
      });
    });

    for (let i = 0; i < validJobsBatch.length; i += 150) {
      const chunk = validJobsBatch.slice(i, i + 150);
      const { error } = await supabase
        .from('fu_pekerjaan')
        .upsert(chunk, { onConflict: 'import_key' });
      if (error) throw new Error(`Gagal impor pekerjaan batch ${i + 1}: ${error.message}`);
    }
    report.jobsInserted = validJobsBatch.length;
  }

  // 6. Simpan seluruh antrean Perlu Dicek (idempotent)
  if (perluDicekBatch.length > 0) {
    onProgress?.(`Menyimpan ${perluDicekBatch.length} baris ke daftar Perlu Dicek...`);
    for (let i = 0; i < perluDicekBatch.length; i += 100) {
      const chunk = perluDicekBatch.slice(i, i + 100);
      await supabase
        .from('fu_perlu_dicek')
        .upsert(chunk, { onConflict: 'import_key', ignoreDuplicates: true });
    }
  }

  // 7. Verifikasi otomatis terhadap `cek_hasil_status.csv` per 2027-01-01 (jika dilampirkan)
  if (files.cekHasilStatusCsv) {
    onProgress?.('Mencocokkan hasil hitungan dengan cek_hasil_status.csv per 1 Jan 2027...');
    const [allClRes, allFuRes, allJobRes] = await Promise.all([
      supabase.from('clients').select('*').limit(5000),
      supabase.from('fu_logs').select('*').is('deleted_at', null).limit(5000),
      supabase.from('fu_pekerjaan').select('*').limit(5000),
    ]);

    const clientsNow = (allClRes.data || []) as FollowUpClient[];
    const logsNow = (allFuRes.data || []) as FollowUpLog[];
    const jobsNow = (allJobRes.data || []) as FollowUpJob[];

    const computedWithRollover = computeAllClientRows(
      clientsNow,
      logsNow,
      jobsNow,
      '2027-01-01',
      DEFAULT_FOLLOWUP_SETTINGS,
      { enableYearRollover: true }
    );
    const computedNoRollover = computeAllClientRows(
      clientsNow,
      logsNow,
      jobsNow,
      '2027-01-01',
      DEFAULT_FOLLOWUP_SETTINGS,
      { enableYearRollover: false }
    );

    const byKodeRoll = new Map(computedWithRollover.map((r) => [r.client.kode_klien.toUpperCase(), r]));
    const byKodeNoRoll = new Map(computedNoRollover.map((r) => [r.client.kode_klien.toUpperCase(), r]));

    const expectedRows = parseUtf8Csv(files.cekHasilStatusCsv);
    const diffByReason: Record<CsvVerificationMismatch['reasonCategory'], number> = {
      excel_row_cutoff: 0,
      blank_tahap_preserved: 0,
      year_rollover: 0,
      other: 0,
    };
    const sampleDiffs: CsvVerificationMismatch[] = [];
    let exactMatchCount = 0;

    for (const exp of expectedRows) {
      const kode = (exp.id_klien || '').trim().toUpperCase();
      const got = byKodeRoll.get(kode);
      const gotNoRoll = byKodeNoRoll.get(kode);
      if (!got || !gotNoRoll) continue;

      const checks: Array<{ field: string; appVal: string; noRollVal: string; expVal: string }> = [
        { field: 'status_saat_ini', appVal: got.statusSaatIni, noRollVal: gotNoRoll.statusSaatIni, expVal: exp.status_saat_ini || '' },
        { field: 'fu_terakhir', appVal: got.fuTerakhir || '', noRollVal: gotNoRoll.fuTerakhir || '', expVal: exp.fu_terakhir || '' },
        { field: 'jumlah_fu', appVal: String(got.jumlahFu), noRollVal: String(gotNoRoll.jumlahFu), expVal: exp.jumlah_fu || '0' },
        { field: 'batas_fu', appVal: got.batasFu || '', noRollVal: gotNoRoll.batasFu || '', expVal: exp.batas_fu || '' },
        { field: 'status_reachout', appVal: got.statusReachout, noRollVal: gotNoRoll.statusReachout, expVal: exp.status_reachout || '' },
        { field: 'jatuh_tempo', appVal: got.jatuhTempo || '', noRollVal: gotNoRoll.jatuhTempo || '', expVal: exp.jatuh_tempo || '' },
      ];

      const mismatch = checks.find((c) => c.appVal !== c.expVal);
      if (!mismatch) {
        exactMatchCount++;
        continue;
      }

      const hasRowAbove1500 = got.logs.some((l) => (l.baris_excel || 0) >= 1500);
      const hasBlankLatestTahap = got.logs.length > 0 && !(got.logs[0].tahap || '').trim();
      const isRolloverDiff = mismatch.noRollVal === mismatch.expVal && mismatch.appVal !== mismatch.noRollVal;

      let reasonCategory: CsvVerificationMismatch['reasonCategory'] = 'other';
      let explanation = 'Perbedaan sumber data atau tanggal.';
      if (isRolloverDiff) {
        reasonCategory = 'year_rollover';
        explanation = 'Aturan ganti tahun 2027 memajukan jatuh tempo (+12 bln) karena siklus 2026 sudah di-FU.';
      } else if (hasRowAbove1500) {
        reasonCategory = 'excel_row_cutoff';
        explanation = 'Di follow_up.csv ada baris baru (baris_excel >= 1516) yang sebelumnya terpotong batas rentang rumus Excel.';
      } else if (hasBlankLatestTahap) {
        reasonCategory = 'blank_tahap_preserved';
        explanation = 'Baris FU terakhir memiliki tahap kosong; aplikasi menjaga tahap terisi sebelumnya (bukan menimpa).';
      }

      diffByReason[reasonCategory]++;
      if (sampleDiffs.length < 25) {
        sampleDiffs.push({
          kodeKlien: kode,
          nama: got.client.client_name,
          field: mismatch.field,
          appValue: mismatch.appVal || '(kosong)',
          excelValue: mismatch.expVal || '(kosong)',
          reasonCategory,
          explanation,
        });
      }
    }

    report.verification = {
      checkedCount: expectedRows.length,
      exactMatchCount,
      diffCount: expectedRows.length - exactMatchCount,
      diffByReason,
      sampleDiffs,
    };
  }

  return report;
}
