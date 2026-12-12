-- ==============================================================================
-- MIGRATION: 009_monthly_meeting.sql
-- Modul: Monthly Meeting (Rundown, Timer, Materi, Notulensi & Arsip Bulanan)
-- Deskripsi:
--   1. Tabel monthly_meetings & meeting_rundowns
--   2. RLS permisif (konsisten dengan tabel internal lain, mis. attendance_logs)
--   3. Storage bucket publik "meeting-files" untuk upload file notulensi
--   4. Seed data: Monthly Meeting 12 Desember 2026 (23 item rundown)
-- Idempotent: Yes (aman dijalankan berulang kali)
-- Cara pakai: Copy seluruh isi file ini ke Supabase > SQL Editor > Run
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. TABEL monthly_meetings
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.monthly_meetings (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title              TEXT NOT NULL,
  meeting_date       DATE NOT NULL,
  location           TEXT,
  summary_agenda     TEXT,
  notulensi_content  TEXT DEFAULT '',
  notulensi_file_url TEXT,
  status             TEXT NOT NULL DEFAULT 'upcoming'
                     CHECK (status IN ('upcoming', 'ongoing', 'completed')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_monthly_meetings_date
  ON public.monthly_meetings (meeting_date DESC);

-- ------------------------------------------------------------------------------
-- 2. TABEL meeting_rundowns
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.meeting_rundowns (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id       UUID NOT NULL REFERENCES public.monthly_meetings(id) ON DELETE CASCADE,
  order_index      INT  NOT NULL DEFAULT 0,
  section_name     TEXT NOT NULL DEFAULT 'Umum',
  time_range       TEXT,
  agenda_title     TEXT NOT NULL,
  pic              TEXT,
  duration_minutes INT  NOT NULL DEFAULT 5 CHECK (duration_minutes >= 0),
  material_url     TEXT,
  session_notes    TEXT DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_meeting_rundowns_meeting
  ON public.meeting_rundowns (meeting_id, order_index);

-- ------------------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY (akses penuh untuk seluruh staf internal)
-- ------------------------------------------------------------------------------
ALTER TABLE public.monthly_meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_rundowns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mm_select" ON public.monthly_meetings;
DROP POLICY IF EXISTS "mm_insert" ON public.monthly_meetings;
DROP POLICY IF EXISTS "mm_update" ON public.monthly_meetings;
DROP POLICY IF EXISTS "mm_delete" ON public.monthly_meetings;
CREATE POLICY "mm_select" ON public.monthly_meetings FOR SELECT USING (true);
CREATE POLICY "mm_insert" ON public.monthly_meetings FOR INSERT WITH CHECK (true);
CREATE POLICY "mm_update" ON public.monthly_meetings FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "mm_delete" ON public.monthly_meetings FOR DELETE USING (true);

DROP POLICY IF EXISTS "mr_select" ON public.meeting_rundowns;
DROP POLICY IF EXISTS "mr_insert" ON public.meeting_rundowns;
DROP POLICY IF EXISTS "mr_update" ON public.meeting_rundowns;
DROP POLICY IF EXISTS "mr_delete" ON public.meeting_rundowns;
CREATE POLICY "mr_select" ON public.meeting_rundowns FOR SELECT USING (true);
CREATE POLICY "mr_insert" ON public.meeting_rundowns FOR INSERT WITH CHECK (true);
CREATE POLICY "mr_update" ON public.meeting_rundowns FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "mr_delete" ON public.meeting_rundowns FOR DELETE USING (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.monthly_meetings TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meeting_rundowns TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 4. STORAGE BUCKET untuk file notulensi (PDF/DOC/DOCX)
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('meeting-files', 'meeting-files', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "meeting_files_select" ON storage.objects;
DROP POLICY IF EXISTS "meeting_files_insert" ON storage.objects;
DROP POLICY IF EXISTS "meeting_files_update" ON storage.objects;
DROP POLICY IF EXISTS "meeting_files_delete" ON storage.objects;
CREATE POLICY "meeting_files_select" ON storage.objects
  FOR SELECT USING (bucket_id = 'meeting-files');
CREATE POLICY "meeting_files_insert" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'meeting-files');
CREATE POLICY "meeting_files_update" ON storage.objects
  FOR UPDATE USING (bucket_id = 'meeting-files') WITH CHECK (bucket_id = 'meeting-files');
CREATE POLICY "meeting_files_delete" ON storage.objects
  FOR DELETE USING (bucket_id = 'meeting-files');

-- ------------------------------------------------------------------------------
-- 5. SEED: Monthly Meeting Desember 2026 (dari PDF Rundown 12 Desember 2026)
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_meeting_id UUID;
BEGIN
  SELECT id INTO v_meeting_id
  FROM public.monthly_meetings
  WHERE meeting_date = DATE '2026-12-12'
  LIMIT 1;

  IF v_meeting_id IS NULL THEN
    INSERT INTO public.monthly_meetings (title, meeting_date, location, summary_agenda, status)
    VALUES (
      'Monthly Meeting Desember 2026',
      DATE '2026-12-12',
      'Kantor PT Aksara Riksa Perdana',
      'Evaluasi bulanan, pengesahan PP, rencana meeting akhir tahun dan ulang tahun PT. Waktu: 10.00–17.00 WIB.' || E'\n' ||
      'Ketentuan: Durasi pemaparan 7 menit per orang (Office Support Staff 5 menit). Tanya jawab 10 menit per bagian (Office Support Staff 15 menit, Ahli K3 35 menit). Materi memuat realisasi & capaian, kendala & solusi, pekerjaan yang belum terselesaikan, serta evaluasi & target kerja.',
      'upcoming'
    )
    RETURNING id INTO v_meeting_id;

    INSERT INTO public.meeting_rundowns
      (meeting_id, order_index, section_name, time_range, agenda_title, pic, duration_minutes, material_url)
    VALUES
      (v_meeting_id,  1, 'Pembukaan', '10.00–10.10', 'Pembukaan MC', 'MC', 10, NULL),
      (v_meeting_id,  2, 'Pembukaan', '10.10–10.20', 'Indonesia Raya & Hymne Aksara', 'MC', 10, NULL),
      (v_meeting_id,  3, 'Pembukaan', '10.20–10.35', 'Pembukaan manajemen', 'Pak Fatwa', 15, NULL),
      (v_meeting_id,  4, 'SESI 1 · Pemaparan Divisi', '10.35–10.42', 'Pemaparan Admin Umum', 'Marsya Aulia', 7, 'https://canva.link/ai12gw14fqr73a4'),
      (v_meeting_id,  5, 'SESI 1 · Pemaparan Divisi', '10.42–10.52', 'Tanya jawab Admin Umum', 'Semua peserta', 10, NULL),
      (v_meeting_id,  6, 'SESI 1 · Pemaparan Divisi', '10.52–10.59', 'Pemaparan Keuangan', 'Aulia Zahra', 7, 'https://canva.link/ai12gw14fqr73a4'),
      (v_meeting_id,  7, 'SESI 1 · Pemaparan Divisi', '10.59–11.09', 'Tanya jawab Keuangan', 'Semua peserta', 10, NULL),
      (v_meeting_id,  8, 'SESI 1 · Pemaparan Divisi', '11.09–11.16', 'Pemaparan IT', 'Zulfan Rafly', 7, 'https://canva.link/xfx88guo9o5rj1g'),
      (v_meeting_id,  9, 'SESI 1 · Pemaparan Divisi', '11.16–11.26', 'Tanya jawab IT', 'Semua peserta', 10, NULL),
      (v_meeting_id, 10, 'SESI 1 · Pemaparan Divisi', '11.26–11.33', 'Pemaparan Operasional', 'Arya Rizki', 7, 'https://canva.link/jz3e9os8zhvgm0c'),
      (v_meeting_id, 11, 'SESI 1 · Pemaparan Divisi', '11.33–11.43', 'Tanya jawab Operasional', 'Semua peserta', 10, NULL),
      (v_meeting_id, 12, 'SESI 1 · Pemaparan Divisi', '11.43–11.48', 'Pemaparan Office Support Staff', 'Rio Andrian', 5, 'https://drive.google.com/drive/u/3/folders/11X5rsszFfKRl5fzR2HTZzuzaQdqzgOGI'),
      (v_meeting_id, 13, 'SESI 1 · Pemaparan Divisi', '11.48–11.53', 'Pemaparan Office Support Staff', 'Reyhan', 5, 'https://drive.google.com/drive/u/3/folders/11X5rsszFfKRl5fzR2HTZzuzaQdqzgOGI'),
      (v_meeting_id, 14, 'SESI 1 · Pemaparan Divisi', '11.53–12.08', 'Tanya jawab Office Support Staff', 'Semua peserta', 15, NULL),
      (v_meeting_id, 15, 'SESI 1 · Pemaparan Divisi', '12.08–13.00', 'ISHOMA', 'Semua peserta', 52, NULL),
      (v_meeting_id, 16, 'SESI 1 · Pemaparan Divisi', '13.00–13.07', 'Pemaparan Teknis', 'M Fazar', 7, 'https://drive.google.com/file/d/16M8oD-hdWyF36cSg48bKEGsXOFFfi0WS/view?usp=drivesdk'),
      (v_meeting_id, 17, 'SESI 1 · Pemaparan Divisi', '13.07–13.17', 'Tanya jawab Teknis', 'Semua peserta', 10, NULL),
      (v_meeting_id, 18, 'SESI 1 · Pemaparan Divisi', '13.17–13.52', 'Pemaparan Ahli K3', 'Tim Ahli K3', 35, NULL),
      (v_meeting_id, 19, 'SESI 1 · Pemaparan Divisi', '13.52–14.27', 'Tanya jawab Ahli', 'Semua peserta', 35, NULL),
      (v_meeting_id, 20, 'SESI 2 · Peraturan Perusahaan', '14.27–15.00', 'Revisi dan pengesahan Peraturan Perusahaan (PP)', 'Manajemen & semua', 33, 'https://docs.google.com/document/d/18MY3HTaP61CAjeu8AeS6HJ2dMoNtxYTik8bfAsFRGWk/edit?usp=drivesdk'),
      (v_meeting_id, 21, 'SESI 2 · Peraturan Perusahaan', '15.00–15.30', 'Break & salat Asar', 'Semua peserta', 30, NULL),
      (v_meeting_id, 22, 'SESI 3 · Rencana Meeting Akhir Tahun', '15.30–16.45', 'Rencana meeting akhir tahun & Ultah Aksara ke-7', 'Semua tim', 75, NULL),
      (v_meeting_id, 23, 'SESI 3 · Rencana Meeting Akhir Tahun', '16.45–17.00', 'Kesimpulan, doa, penutup & foto bersama', 'Manajemen & MC', 15, NULL);
  ELSE
    -- Jika tabel sudah ter-seed sebelumnya, isi link materi yang masih kosong tanpa menimpa editan manual
    UPDATE public.meeting_rundowns SET material_url = CASE order_index
      WHEN 4  THEN 'https://canva.link/ai12gw14fqr73a4'
      WHEN 6  THEN 'https://canva.link/ai12gw14fqr73a4'
      WHEN 8  THEN 'https://canva.link/xfx88guo9o5rj1g'
      WHEN 10 THEN 'https://canva.link/jz3e9os8zhvgm0c'
      WHEN 12 THEN 'https://drive.google.com/drive/u/3/folders/11X5rsszFfKRl5fzR2HTZzuzaQdqzgOGI'
      WHEN 13 THEN 'https://drive.google.com/drive/u/3/folders/11X5rsszFfKRl5fzR2HTZzuzaQdqzgOGI'
      WHEN 16 THEN 'https://drive.google.com/file/d/16M8oD-hdWyF36cSg48bKEGsXOFFfi0WS/view?usp=drivesdk'
      WHEN 20 THEN 'https://docs.google.com/document/d/18MY3HTaP61CAjeu8AeS6HJ2dMoNtxYTik8bfAsFRGWk/edit?usp=drivesdk'
    END
    WHERE meeting_id = v_meeting_id
      AND order_index IN (4, 6, 8, 10, 12, 13, 16, 20)
      AND (material_url IS NULL OR material_url = '');
  END IF;
END $$;
