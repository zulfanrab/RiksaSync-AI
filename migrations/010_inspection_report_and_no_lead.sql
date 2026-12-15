-- ==============================================================================
-- MIGRATION: 010_inspection_report_and_no_lead.sql
-- Deskripsi:
--   1. Menambahkan kolom hide_lead_expert (opsi tanpa Lead Expert di Riksa Uji)
--   2. Menambahkan kolom inspection_report (JSONB catatan hasil pemeriksaan & pengondisian Ajay)
-- Idempotent: Yes (aman dijalankan berulang kali)
-- ==============================================================================

ALTER TABLE public.schedules
  ADD COLUMN IF NOT EXISTS hide_lead_expert BOOLEAN DEFAULT false;

ALTER TABLE public.schedules
  ADD COLUMN IF NOT EXISTS inspection_report JSONB;
