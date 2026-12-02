export interface WorkTask {
  id: string;
  public_reference: string;
  category: string;
  area_code: string;
  area_name?: string | null;
  status: string;
  row_version: number;
  point: { latitude: number; longitude: number };
  report_count: number;
  priority?: { score: number; band: string; overdue: boolean } | null;
  assigned_team?: string | null;
  headline?: string | null;
  address?: string | null;
  due_at?: string | null;
  last_action_at?: string | null;
}

export interface ChecklistItem {
  code: string;
  label: string;
  required: boolean;
}

export interface TaskReport {
  id: string;
  public_reference: string;
  description: string;
  claimed_category: string;
  address_text?: string | null;
  received_at: string;
  photo_urls: string[];
}

export interface RepairRecord {
  id: string;
  repaired_at: string;
  notes: string;
  verification_state: "pending" | "verified" | "failed";
  checklist: Record<string, boolean>;
  photo_urls: string[];
  distance_from_issue_m?: number | null;
  far_from_issue?: boolean;
}

export interface TaskEvent {
  action: string;
  reason?: string | null;
  created_at: string;
  actor_name?: string | null;
}

export interface TaskDetail {
  issue: WorkTask;
  reports: TaskReport[];
  checklist: ChecklistItem[];
  repairs: RepairRecord[];
  events: TaskEvent[];
}

export interface WorkerProfile {
  name: string;
  phone?: string | null;
  email?: string | null;
  joined_at: string;
  areas: string[];
  team?: string | null;
  stats: {
    to_start: number;
    in_progress: number;
    awaiting_check: number;
    completed: number;
    completed_30d: number;
    sent_back: number;
    avg_turnaround_hours: number | null;
  };
}
