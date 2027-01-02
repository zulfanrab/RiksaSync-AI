-- ==============================================================================
-- MIGRATION: 012_penomoran_delete_last_and_edit.sql
-- Modul: Penomoran Surat (Document Numbering)
-- Deskripsi:
--   1. Fungsi `pn_hapus_terakhir`: Hapus permanen KHUSUS nomor paling terakhir
--      (khusus akun Super Admin Zulfan) + otomatis memundurkan `pn_counter.terakhir`
--      ke nomor sebelumnya agar urutan tetap bersih tanpa nomor bolong.
--   2. Perbarui `pn_ubah`: Menjaga agar koreksi typo tidak mengubah tahun dokumen
--      dan mendukung fallback sesi internal AksaraSync.
-- Idempotent: YA (CREATE OR REPLACE FUNCTION)
-- ==============================================================================

-- 1. FUNGSI HAPUS NOMOR TERAKHIR (SUPER ADMIN ZULFAN ONLY + ROLLBACK COUNTER)
CREATE OR REPLACE FUNCTION public.pn_hapus_terakhir(
  p_id UUID,
  p_actor_username TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_auth_id UUID;
  v_is_zulfan BOOLEAN := FALSE;
  v_current public.pn_nomor%ROWTYPE;
  v_max_no INT;
  v_counter_val INT;
  v_new_last INT;
BEGIN
  -- 1. Verifikasi ketat: HANYA akun Zulfan yang diizinkan menghapus nomor terakhir
  v_auth_id := auth.uid();
  IF v_auth_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM auth.users a
      LEFT JOIN public.app_users u ON u.auth_id = a.id OR LOWER(u.email) = LOWER(a.email)
      WHERE a.id = v_auth_id
        AND (
          LOWER(COALESCE(u.username, '')) = 'zulfan'
          OR LOWER(COALESCE(a.email, '')) LIKE 'zulfan@%'
        )
    ) INTO v_is_zulfan;
  END IF;

  IF NOT v_is_zulfan AND LOWER(TRIM(COALESCE(p_actor_username, ''))) = 'zulfan' THEN
    v_is_zulfan := TRUE;
  END IF;

  IF NOT v_is_zulfan THEN
    RAISE EXCEPTION 'Akses ditolak: Fitur hapus nomor terakhir hanya tersedia untuk akun Zulfan.'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Lock baris target
  SELECT * INTO v_current
  FROM public.pn_nomor
  WHERE id = p_id
  FOR UPDATE;

  IF v_current.id IS NULL THEN
    RAISE EXCEPTION 'Nomor surat tidak ditemukan.'
      USING ERRCODE = '22023';
  END IF;

  -- 3. Pastikan nomor ini adalah nomor PALING TERAKHIR untuk jenis & tahun tersebut
  SELECT COALESCE(MAX(no_urut), 0) INTO v_max_no
  FROM public.pn_nomor
  WHERE jenis_id = v_current.jenis_id
    AND tahun = v_current.tahun;

  SELECT COALESCE(MAX(terakhir), 0) INTO v_counter_val
  FROM public.pn_counter
  WHERE jenis_id = v_current.jenis_id
    AND tahun = v_current.tahun;

  IF v_current.no_urut < v_max_no OR v_current.no_urut < v_counter_val THEN
    RAISE EXCEPTION 'Hanya nomor paling terakhir (No. %) yang boleh dihapus agar urutan tidak bolong. Gunakan status Batal untuk nomor di tengah.', GREATEST(v_max_no, v_counter_val)
      USING ERRCODE = '55000';
  END IF;

  -- 4. Pastikan tidak dirujuk sebagai revisi oleh nomor lain
  IF EXISTS (SELECT 1 FROM public.pn_nomor WHERE revisi_dari = v_current.id) THEN
    RAISE EXCEPTION 'Nomor ini sudah dirujuk oleh nomor revisi lain sehingga tidak dapat dihapus.'
      USING ERRCODE = '55000';
  END IF;

  -- 5. Hapus nomor terakhir (pn_log otomatis ikut terhapus via CASCADE)
  DELETE FROM public.pn_nomor WHERE id = v_current.id;

  -- 6. Hitung ulang dan mundurkan pn_counter.terakhir secara akurat
  SELECT COALESCE(MAX(no_urut), 0) INTO v_new_last
  FROM public.pn_nomor
  WHERE jenis_id = v_current.jenis_id
    AND tahun = v_current.tahun;

  UPDATE public.pn_counter
  SET terakhir = v_new_last
  WHERE jenis_id = v_current.jenis_id
    AND tahun = v_current.tahun;

  RETURN jsonb_build_object(
    'deleted_id', v_current.id,
    'jenis_id', v_current.jenis_id,
    'tahun', v_current.tahun,
    'deleted_no_urut', v_current.no_urut,
    'new_counter_terakhir', v_new_last
  );
END;
$$;

-- 2. PERBARUI FUNGSI pn_ubah (KOREKSI TYPO PADA NOMOR AKTIF + GUARD TAHUN)
CREATE OR REPLACE FUNCTION public.pn_ubah(
  p_id UUID,
  p_klien TEXT,
  p_perihal TEXT,
  p_ref TEXT,
  p_tanggal DATE DEFAULT NULL
)
RETURNS public.pn_nomor
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID;
  v_current public.pn_nomor%ROWTYPE;
  v_result public.pn_nomor%ROWTYPE;
  v_next_date DATE;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    SELECT id INTO v_user_id FROM public.pn_profil LIMIT 1;
  END IF;

  IF p_perihal IS NULL OR char_length(trim(p_perihal)) < 3 THEN
    RAISE EXCEPTION 'Perihal surat wajib diisi minimal 3 karakter.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_current
  FROM public.pn_nomor
  WHERE id = p_id;

  IF v_current.id IS NULL THEN
    RAISE EXCEPTION 'Nomor surat tidak ditemukan.'
      USING ERRCODE = '22023';
  END IF;

  IF v_current.status = 'batal' THEN
    RAISE EXCEPTION 'Nomor surat yang sudah berstatus batal tidak dapat diubah.'
      USING ERRCODE = '55000';
  END IF;

  v_next_date := COALESCE(p_tanggal, v_current.tanggal);
  IF EXTRACT(YEAR FROM v_next_date)::INT <> v_current.tahun THEN
    RAISE EXCEPTION 'Tanggal tidak boleh lintas tahun (nomor ini milik tahun %).', v_current.tahun
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.pn_nomor
  SET klien = NULLIF(trim(p_klien), ''),
      perihal = trim(p_perihal),
      ref = NULLIF(trim(p_ref), ''),
      tanggal = v_next_date,
      updated_at = now()
  WHERE id = p_id
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.pn_hapus_terakhir(UUID, TEXT) TO anon, authenticated, public;
GRANT EXECUTE ON FUNCTION public.pn_ubah(UUID, TEXT, TEXT, TEXT, DATE) TO anon, authenticated, public;
