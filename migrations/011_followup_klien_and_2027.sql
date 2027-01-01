-- ==============================================================================
-- MIGRATION: 011_followup_klien_and_2027.sql
-- Deskripsi:
--   1. Persiapan Penomoran Surat 2027 (mulai dari 0 -> nomor pertama 1 / 001)
--      + memastikan jenis dokumen Kuitansi tersedia di pn_jenis.
--   2. Perluasan tabel public.clients sebagai SATU Master Klien Tunggal
--      (terhubung ke Jadwal, Waiting List, Kendala, Scanner, dan Follow Up Klien).
--   3. Tabel modul Follow Up Klien:
--      - public.fu_logs (riwayat follow up + audit edit/hapus soft-delete)
--      - public.fu_pekerjaan (riwayat pemeriksaan + 7 link dokumen)
--      - public.fu_master_pilihan (dropdown dinamis, bisa ditambah dari aplikasi)
--      - public.fu_perlu_dicek (antrean baris bermasalah hasil impor CSV)
--      - public.fu_settings (parameter aturan hitung: 7 hari, 12 bulan, 3 bulan)
-- Idempotent: YA (aman dijalankan ulang berkali-kali tanpa merusak data 2026)
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── BAGIAN 1: PENOMORAN SURAT 2027 (MULAI DARI 0 -> NOMOR PERTAMA 1 / 001) ────

DO $$
BEGIN
  IF to_regclass('public.pn_jenis') IS NOT NULL THEN
    -- Tambahkan jenis Kuitansi secara mandiri jika belum ada
    INSERT INTO public.pn_jenis (
      kode, nama, urutan, kelompok, pad_digit, label_klien, label_perihal, label_ref, aktif
    )
    SELECT 'kuitansi', 'Kuitansi', 5, 'tagihan', 3, 'Klien', 'Perihal / Pembayaran', 'Ref (No Invoice)', true
    WHERE NOT EXISTS (SELECT 1 FROM public.pn_jenis WHERE kode = 'kuitansi');

    -- Pastikan counter tahun 2027 mulai dari 0 untuk SEMUA jenis surat aktif (tanpa bergantung constraint)
    IF to_regclass('public.pn_counter') IS NOT NULL THEN
      INSERT INTO public.pn_counter (jenis_id, tahun, terakhir)
      SELECT j.id, 2027, 0
      FROM public.pn_jenis j
      WHERE j.aktif = true
        AND NOT EXISTS (
          SELECT 1 FROM public.pn_counter c
          WHERE c.jenis_id = j.id AND c.tahun = 2027
        );
    END IF;
  END IF;
END $$;

-- ── BAGIAN 2: PERLUASAN SINGLE MASTER KLIEN (public.clients) ──────────────────

CREATE TABLE IF NOT EXISTS public.clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_name TEXT UNIQUE NOT NULL,
  pic_name TEXT NOT NULL DEFAULT '',
  pic_phone TEXT NOT NULL DEFAULT '',
  client_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Longgarkan NOT NULL/default agar input klien baru hanya wajib Nama Klien
ALTER TABLE public.clients ALTER COLUMN pic_name SET DEFAULT '';
ALTER TABLE public.clients ALTER COLUMN pic_phone SET DEFAULT '';
ALTER TABLE public.clients ALTER COLUMN pic_name DROP NOT NULL;
ALTER TABLE public.clients ALTER COLUMN pic_phone DROP NOT NULL;

-- Tambah kolom Follow Up Klien pada public.clients (Single Source of Truth)
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS client_address TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS kode_klien TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS grup TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS jenis_klien TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS pic_2 TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS no_hp_2 TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS bulan_target SMALLINT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS tahun_input SMALLINT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS catatan TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS nama_data_lama TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS link_penawaran TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS tgl_periksa_manual DATE;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS baris_excel INT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DROP INDEX IF EXISTS public.uq_clients_kode_klien;
CREATE UNIQUE INDEX uq_clients_kode_klien
  ON public.clients(kode_klien);

-- Sequence K-xxxx mulai dari 227 agar impor K-0001..K-0226 tetap presisi dan ID baru tidak pernah dipakai ulang
CREATE SEQUENCE IF NOT EXISTS public.fu_klien_kode_seq START WITH 227 INCREMENT BY 1;

CREATE OR REPLACE FUNCTION public.fu_assign_kode_klien()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_num BIGINT;
  v_candidate TEXT;
BEGIN
  -- Normalisasi null pada kolom kontak lama agar tetap aman di aplikasi
  NEW.pic_name := COALESCE(NEW.pic_name, '');
  NEW.pic_phone := COALESCE(NEW.pic_phone, '');
  NEW.updated_at := now();

  IF NEW.tahun_input IS NULL THEN
    NEW.tahun_input := EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Jakarta'))::SMALLINT;
  END IF;

  IF NEW.kode_klien IS NULL OR btrim(NEW.kode_klien) = '' THEN
    LOOP
      v_num := nextval('public.fu_klien_kode_seq');
      v_candidate := 'K-' || lpad(v_num::TEXT, 4, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.clients WHERE kode_klien = v_candidate);
    END LOOP;
    NEW.kode_klien := v_candidate;
  ELSE
    -- Jika kode_klien diisi manual/impor (mis. K-0226), pastikan sequence selalu di atas angka tertinggi
    IF NEW.kode_klien ~ '^K-[0-9]+$' THEN
      v_num := substring(NEW.kode_klien FROM 3)::BIGINT;
      PERFORM setval(
        'public.fu_klien_kode_seq',
        GREATEST((SELECT last_value FROM public.fu_klien_kode_seq), v_num),
        true
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clients_assign_kode_klien ON public.clients;
CREATE TRIGGER trg_clients_assign_kode_klien
  BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW
  EXECUTE FUNCTION public.fu_assign_kode_klien();

-- Pastikan klien lama yang sudah ada di public.clients tetapi belum punya tahun_input terisi rapi
UPDATE public.clients
SET tahun_input = COALESCE(tahun_input, EXTRACT(YEAR FROM COALESCE(created_at, now()) AT TIME ZONE 'Asia/Jakarta')::SMALLINT)
WHERE tahun_input IS NULL;

-- ── BAGIAN 3: TABEL RIWAYAT FOLLOW UP (public.fu_logs) ────────────────────────

CREATE TABLE IF NOT EXISTS public.fu_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  kode_klien TEXT,
  tanggal_fu DATE NOT NULL,
  pic_internal TEXT,
  kanal TEXT,
  isi TEXT NOT NULL DEFAULT '',
  tahap TEXT,
  fu_berikutnya DATE NULL,
  catatan TEXT,
  tracking_cashback TEXT,
  link_dokumen TEXT,
  baris_excel INT NULL,
  import_key TEXT NULL,
  edit_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT,
  deleted_at TIMESTAMPTZ NULL,
  deleted_by TEXT NULL
);

DROP INDEX IF EXISTS public.uq_fu_logs_import_key;
CREATE UNIQUE INDEX uq_fu_logs_import_key
  ON public.fu_logs(import_key);

CREATE INDEX IF NOT EXISTS idx_fu_logs_client_tgl
  ON public.fu_logs(client_id, tanggal_fu DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_fu_logs_tanggal
  ON public.fu_logs(tanggal_fu DESC)
  WHERE deleted_at IS NULL;

-- ── BAGIAN 4: TABEL RIWAYAT PEKERJAAN & DOKUMEN (public.fu_pekerjaan) ─────────

CREATE TABLE IF NOT EXISTS public.fu_pekerjaan (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  kode_klien TEXT,
  tgl_pemeriksaan DATE NULL,
  lokasi TEXT,
  jenis_alat TEXT,
  no_bap TEXT,
  link_penawaran TEXT,
  link_invoice TEXT,
  link_faktur_pajak TEXT,
  link_kwitansi TEXT,
  link_bap TEXT,
  link_laporan TEXT,
  link_suket TEXT,
  catatan TEXT,
  nama_data_lama TEXT,
  baris_excel INT NULL,
  import_key TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);

DROP INDEX IF EXISTS public.uq_fu_pekerjaan_import_key;
CREATE UNIQUE INDEX uq_fu_pekerjaan_import_key
  ON public.fu_pekerjaan(import_key);

CREATE INDEX IF NOT EXISTS idx_fu_pekerjaan_client_tgl
  ON public.fu_pekerjaan(client_id, tgl_pemeriksaan DESC);

-- ── BAGIAN 5: MASTER PILIHAN DROPDOWN DINAMIS (public.fu_master_pilihan) ──────

CREATE TABLE IF NOT EXISTS public.fu_master_pilihan (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kategori TEXT NOT NULL CHECK (kategori IN ('tahap', 'kanal', 'jenis_klien', 'pic_internal', 'jenis_alat', 'bulan')),
  nilai TEXT NOT NULL,
  urutan INT NOT NULL DEFAULT 100,
  aktif BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT,
  CONSTRAINT uq_fu_master_pilihan UNIQUE (kategori, nilai)
);

-- Seed awal sesuai master_pilihan.csv (idempotent, aman diulang)
INSERT INTO public.fu_master_pilihan (kategori, nilai, urutan) VALUES
  -- Tahap
  ('tahap', 'Baru dihubungi', 1),
  ('tahap', 'Dalam proses', 2),
  ('tahap', 'SURVEY', 3),
  ('tahap', 'Deal', 4),
  ('tahap', 'Penagihan', 5),
  ('tahap', 'Tidak lanjut', 6),
  -- Kanal
  ('kanal', 'WhatsApp', 1),
  ('kanal', 'Telepon', 2),
  ('kanal', 'Visit', 3),
  ('kanal', 'Email', 4),
  ('kanal', 'Meeting', 5),
  -- Jenis Klien
  ('jenis_klien', 'Hotel / Apartemen / Gedung', 1),
  ('jenis_klien', 'Industri / Pabrik', 2),
  ('jenis_klien', 'Kesehatan', 3),
  ('jenis_klien', 'Pendidikan', 4),
  ('jenis_klien', 'Pemerintah / BUMN', 5),
  ('jenis_klien', 'Keuangan / Asuransi', 6),
  ('jenis_klien', 'Perbankan', 7),
  ('jenis_klien', 'Proyek / Konstruksi', 8),
  ('jenis_klien', 'Lainnya', 9),
  -- PIC Internal
  ('pic_internal', 'Marsya', 1),
  ('pic_internal', 'Aul', 2),
  ('pic_internal', 'Bu Nisa', 3),
  ('pic_internal', 'Pak Habsi', 4),
  ('pic_internal', 'Pak Fatwa', 5),
  ('pic_internal', 'Angga', 6),
  ('pic_internal', 'Zulfan', 7),
  ('pic_internal', 'Ajay', 8),
  ('pic_internal', 'Arya', 9),
  ('pic_internal', 'Pengawas', 10),
  -- Jenis Alat
  ('jenis_alat', 'Elevator', 1),
  ('jenis_alat', 'Escalator', 2),
  ('jenis_alat', 'Dumbwaiter', 3),
  ('jenis_alat', 'Cargo Hoist', 4),
  ('jenis_alat', 'Gondola', 5),
  ('jenis_alat', 'Forklift', 6),
  ('jenis_alat', 'Reach Truck / Electric Stacker', 7),
  ('jenis_alat', 'Overhead / Gantry Crane', 8),
  ('jenis_alat', 'Truck Crane / Mobile Crane', 9),
  ('jenis_alat', 'Tower Crane', 10),
  ('jenis_alat', 'Hoist / Chain Block', 11),
  ('jenis_alat', 'Excavator', 12),
  ('jenis_alat', 'Dozer', 13),
  ('jenis_alat', 'Dump Truck', 14),
  ('jenis_alat', 'Concrete Pump', 15),
  ('jenis_alat', 'Concrete Truck Mixer', 16),
  ('jenis_alat', 'Batching Plant', 17),
  ('jenis_alat', 'Crawler Rig / Drilling', 18),
  ('jenis_alat', 'Compressor', 19),
  ('jenis_alat', 'Bejana Tekan / Air Receiver Tank', 20),
  ('jenis_alat', 'Boiler', 21),
  ('jenis_alat', 'Genset', 22),
  ('jenis_alat', 'Motor Diesel', 23),
  ('jenis_alat', 'Pompa Diesel', 24),
  ('jenis_alat', 'Instalasi Listrik', 25),
  ('jenis_alat', 'Instalasi Penyalur Petir', 26),
  ('jenis_alat', 'Proteksi Kebakaran (APAR / Alarm / Hydrant)', 27),
  ('jenis_alat', 'Angkur / Anchor', 28),
  ('jenis_alat', 'Chiller / Cooling System', 29),
  ('jenis_alat', 'Autoclave', 30)
ON CONFLICT (kategori, nilai) DO NOTHING;

-- ── BAGIAN 6: ANTREAN PERLU DICEK & PENGATURAN HITUNGAN ───────────────────────

CREATE TABLE IF NOT EXISTS public.fu_perlu_dicek (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sumber TEXT NOT NULL CHECK (sumber IN ('follow_up', 'pekerjaan')),
  baris_excel INT NULL,
  alasan TEXT[] NOT NULL DEFAULT '{}',
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status_review TEXT NOT NULL DEFAULT 'pending' CHECK (status_review IN ('pending', 'resolved', 'ignored')),
  resolved_at TIMESTAMPTZ NULL,
  resolved_by TEXT NULL,
  import_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fu_perlu_dicek_status
  ON public.fu_perlu_dicek(status_review, sumber);

CREATE TABLE IF NOT EXISTS public.fu_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  batas_fu_hari SMALLINT NOT NULL DEFAULT 7,
  jatuh_tempo_bulan SMALLINT NOT NULL DEFAULT 12,
  mulai_reachout_bulan SMALLINT NOT NULL DEFAULT 3,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);

INSERT INTO public.fu_settings (id, batas_fu_hari, jatuh_tempo_bulan, mulai_reachout_bulan)
VALUES (1, 7, 12, 3)
ON CONFLICT (id) DO NOTHING;

-- ── BAGIAN 7: RLS & PERMISSIONS (SELURUH KARYAWAN INTERNAL AKSARASYNC) ────────

ALTER TABLE public.fu_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fu_pekerjaan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fu_master_pilihan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fu_perlu_dicek ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fu_settings ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.clients TO authenticated, anon;
GRANT USAGE, SELECT ON SEQUENCE public.fu_klien_kode_seq TO authenticated, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fu_logs TO authenticated, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fu_pekerjaan TO authenticated, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fu_master_pilihan TO authenticated, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fu_perlu_dicek TO authenticated, anon;
GRANT SELECT, INSERT, UPDATE ON public.fu_settings TO authenticated, anon;

DROP POLICY IF EXISTS "fu_logs_all_access" ON public.fu_logs;
CREATE POLICY "fu_logs_all_access" ON public.fu_logs FOR ALL TO authenticated, anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "fu_pekerjaan_all_access" ON public.fu_pekerjaan;
CREATE POLICY "fu_pekerjaan_all_access" ON public.fu_pekerjaan FOR ALL TO authenticated, anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "fu_master_pilihan_all_access" ON public.fu_master_pilihan;
CREATE POLICY "fu_master_pilihan_all_access" ON public.fu_master_pilihan FOR ALL TO authenticated, anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "fu_perlu_dicek_all_access" ON public.fu_perlu_dicek;
CREATE POLICY "fu_perlu_dicek_all_access" ON public.fu_perlu_dicek FOR ALL TO authenticated, anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "fu_settings_all_access" ON public.fu_settings;
CREATE POLICY "fu_settings_all_access" ON public.fu_settings FOR ALL TO authenticated, anon USING (true) WITH CHECK (true);
