import type { MonthlyMeeting, RundownInput } from '../types/meeting';

/**
 * Seed data Monthly Meeting 12 Desember 2026 (sumber: PDF Rundown Monthly Meeting).
 * Dipakai sebagai data awal mode lokal (jika tabel Supabase belum dibuat).
 * Isi sama persis dengan bagian SEED di migrations/009_monthly_meeting.sql.
 */
export const SEED_MEETING: Omit<MonthlyMeeting, 'id' | 'created_at'> = {
  title: 'Monthly Meeting Desember 2026',
  meeting_date: '2026-12-12',
  location: 'Kantor PT Aksara Riksa Perdana',
  summary_agenda:
    'Evaluasi bulanan, pengesahan PP, rencana meeting akhir tahun dan ulang tahun PT. Waktu: 10.00–17.00 WIB.\n' +
    'Ketentuan: Durasi pemaparan 7 menit per orang (Office Support Staff 5 menit). Tanya jawab 10 menit per bagian (Office Support Staff 15 menit, Ahli K3 35 menit). Materi memuat realisasi & capaian, kendala & solusi, pekerjaan yang belum terselesaikan, serta evaluasi & target kerja.',
  notulensi_content: '',
  notulensi_file_url: null,
  status: 'upcoming'
};

const S0 = 'Pembukaan';
const S1 = 'SESI 1 · Pemaparan Divisi';
const S2 = 'SESI 2 · Peraturan Perusahaan';
const S3 = 'SESI 3 · Rencana Meeting Akhir Tahun';

const RAW: [string, string, string, string, number][] = [
  [S0, '10.00–10.10', 'Pembukaan MC', 'MC', 10],
  [S0, '10.10–10.20', 'Indonesia Raya & Hymne Aksara', 'MC', 10],
  [S0, '10.20–10.35', 'Pembukaan manajemen', 'Pak Fatwa', 15],
  [S1, '10.35–10.42', 'Pemaparan Admin Umum', 'Marsya Aulia', 7],
  [S1, '10.42–10.52', 'Tanya jawab Admin Umum', 'Semua peserta', 10],
  [S1, '10.52–10.59', 'Pemaparan Keuangan', 'Aulia Zahra', 7],
  [S1, '10.59–11.09', 'Tanya jawab Keuangan', 'Semua peserta', 10],
  [S1, '11.09–11.16', 'Pemaparan IT', 'Zulfan Rafly', 7],
  [S1, '11.16–11.26', 'Tanya jawab IT', 'Semua peserta', 10],
  [S1, '11.26–11.33', 'Pemaparan Operasional', 'Arya Rizki', 7],
  [S1, '11.33–11.43', 'Tanya jawab Operasional', 'Semua peserta', 10],
  [S1, '11.43–11.48', 'Pemaparan Office Support Staff', 'Rio Andrian', 5],
  [S1, '11.48–11.53', 'Pemaparan Office Support Staff', 'Reyhan', 5],
  [S1, '11.53–12.08', 'Tanya jawab Office Support Staff', 'Semua peserta', 15],
  [S1, '12.08–13.00', 'ISHOMA', 'Semua peserta', 52],
  [S1, '13.00–13.07', 'Pemaparan Teknis', 'M Fazar', 7],
  [S1, '13.07–13.17', 'Tanya jawab Teknis', 'Semua peserta', 10],
  [S1, '13.17–13.52', 'Pemaparan Ahli K3', 'Tim Ahli K3', 35],
  [S1, '13.52–14.27', 'Tanya jawab Ahli', 'Semua peserta', 35],
  [S2, '14.27–15.00', 'Revisi dan pengesahan Peraturan Perusahaan (PP)', 'Manajemen & semua', 33],
  [S2, '15.00–15.30', 'Break & salat Asar', 'Semua peserta', 30],
  [S3, '15.30–16.45', 'Rencana meeting akhir tahun & Ultah Aksara ke-7', 'Semua tim', 75],
  [S3, '16.45–17.00', 'Kesimpulan, doa, penutup & foto bersama', 'Manajemen & MC', 15]
];

export const SEED_MATERIAL_BY_ORDER: Record<number, string> = {
  4: 'https://canva.link/ai12gw14fqr73a4', // Pemaparan Admin Umum (Marsya Aulia)
  6: 'https://canva.link/ai12gw14fqr73a4', // Pemaparan Keuangan (Aulia Zahra)
  8: 'https://canva.link/xfx88guo9o5rj1g', // Pemaparan IT (Zulfan Rafly)
  10: 'https://canva.link/jz3e9os8zhvgm0c', // Pemaparan Operasional (Arya Rizki)
  12: 'https://drive.google.com/drive/u/3/folders/11X5rsszFfKRl5fzR2HTZzuzaQdqzgOGI', // Office Support Staff (Rio Andrian)
  13: 'https://drive.google.com/drive/u/3/folders/11X5rsszFfKRl5fzR2HTZzuzaQdqzgOGI', // Office Support Staff (Reyhan)
  16: 'https://drive.google.com/file/d/16M8oD-hdWyF36cSg48bKEGsXOFFfi0WS/view?usp=drivesdk', // Pemaparan Teknis (M Fazar / Ajay)
  20: 'https://docs.google.com/document/d/18MY3HTaP61CAjeu8AeS6HJ2dMoNtxYTik8bfAsFRGWk/edit?usp=drivesdk' // Revisi & pengesahan PP
};

export const buildSeedRundowns = (meetingId: string): RundownInput[] =>
  RAW.map(([section, time, title, pic, dur], idx) => {
    const order = idx + 1;
    return {
      meeting_id: meetingId,
      order_index: order,
      section_name: section,
      time_range: time,
      agenda_title: title,
      pic,
      duration_minutes: dur,
      material_url: SEED_MATERIAL_BY_ORDER[order] || null,
      session_notes: ''
    };
  });
