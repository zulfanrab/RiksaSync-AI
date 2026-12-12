export type MeetingStatus = 'upcoming' | 'ongoing' | 'completed';

export interface MonthlyMeeting {
  id: string;
  title: string;
  meeting_date: string; // YYYY-MM-DD
  location: string | null;
  summary_agenda: string | null;
  notulensi_content: string | null;
  notulensi_file_url: string | null;
  status: MeetingStatus;
  created_at: string;
}

export interface MeetingRundown {
  id: string;
  meeting_id: string;
  order_index: number;
  section_name: string;
  time_range: string | null;
  agenda_title: string;
  pic: string | null;
  duration_minutes: number;
  material_url: string | null;
  session_notes: string | null;
}

export type NewMeetingInput = Pick<MonthlyMeeting, 'title' | 'meeting_date' | 'location' | 'summary_agenda'>;

export type RundownInput = Omit<MeetingRundown, 'id'>;

export const MEETING_STATUS_META: Record<MeetingStatus, { label: string; badge: string }> = {
  upcoming: { label: 'Akan Datang', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  ongoing: { label: 'Berlangsung', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  completed: { label: 'Selesai', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
};
