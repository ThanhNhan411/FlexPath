/**
 * Multi-week training plans: turns a preset program into a dated schedule with weekly progression.
 * Pure logic (no Firebase or React) so it can be unit tested.
 */

import { Exercise, WorkoutTemplate } from '../types';
import { PRESET_PROGRAMS, PresetProgram, PresetSession, resolveSession } from './presetRoutines';
import { BmiCategory, adaptSession } from './bmiPlanner';
import { dayKey, weekStart } from './streak';

export const PLAN_WEEKS = 8;

// --- Weekly progression ---------------------------------------------------------------------

export interface WeekPhase {
  week: number;
  label: string;
  /** What this week is for. */
  tip: string;
  setsDelta: number;
  repsDelta: number;
  deload: boolean;
}

/** An 8 week wave: ramp up, a mid-plan deload, a peak, then a final deload to test progress. */
export const WEEK_PHASES: WeekPhase[] = [
  { week: 1, label: 'Làm quen', tip: 'Chọn mức tạ nhẹ, tập trung kỹ thuật.', setsDelta: -1, repsDelta: 0, deload: false },
  { week: 2, label: 'Nền tảng', tip: 'Khối lượng chuẩn. Bắt đầu tăng tạ nhẹ nếu còn dư sức.', setsDelta: 0, repsDelta: 0, deload: false },
  { week: 3, label: 'Tăng tiến', tip: 'Thêm 1 rep mỗi hiệp so với tuần trước.', setsDelta: 0, repsDelta: 1, deload: false },
  { week: 4, label: 'Tăng khối lượng', tip: 'Thêm 1 hiệp. Giữ nhịp nghỉ đều.', setsDelta: 1, repsDelta: 0, deload: false },
  { week: 5, label: 'Giảm tải', tip: 'Tuần nhẹ để cơ thể hồi phục. Đừng bỏ qua.', setsDelta: -1, repsDelta: 0, deload: true },
  { week: 6, label: 'Cao điểm I', tip: 'Quay lại khối lượng cao, thêm 1 hiệp.', setsDelta: 1, repsDelta: 0, deload: false },
  { week: 7, label: 'Cao điểm II', tip: 'Tuần nặng nhất: thêm 1 hiệp và 1 rep.', setsDelta: 1, repsDelta: 1, deload: false },
  { week: 8, label: 'Giảm tải và kiểm tra', tip: 'Giảm khối lượng, thử mức tạ cao nhất của bạn.', setsDelta: -1, repsDelta: 0, deload: true },
];

export const phaseFor = (week: number): WeekPhase => WEEK_PHASES[Math.min(Math.max(week, 1), WEEK_PHASES.length) - 1];

const MIN_SETS = 2;
const MAX_SETS = 6;
/** Rep changes only apply to ordinary rep ranges; holds (1) and long cardio sets (60) are left alone. */
const REP_RANGE = { min: 5, max: 20 };

/** The program session as it should be done in `week`, optionally adapted to the user's BMI. */
export function sessionForWeek(session: PresetSession, week: number, bmi?: BmiCategory | null): PresetSession {
  const base = bmi ? adaptSession(session, bmi).session : session;
  const phase = phaseFor(week);

  const exercises = base.exercises.map((e, i) => {
    const sets = e.sets <= 1 ? e.sets : Math.min(MAX_SETS, Math.max(MIN_SETS, e.sets + phase.setsDelta));
    const reps = e.reps >= REP_RANGE.min && e.reps <= REP_RANGE.max ? e.reps + phase.repsDelta : e.reps;
    const notes = i === 0 ? [e.notes, `Tuần ${week} (${phase.label}): ${phase.tip}`].filter(Boolean).join('. ') : e.notes;
    return { ...e, sets, reps, notes };
  });
  return { ...base, exercises };
}

// --- Schedule ---------------------------------------------------------------------------------

export interface PlanState {
  programId: string;
  /** First day of the plan, yyyy-MM-dd. */
  startDate: string;
  /** Training weekdays, 0 = Sunday ... 6 = Saturday. */
  weekdays: number[];
  weeks: number;
  bmiCategory?: BmiCategory | null;
  /** slot key -> yyyy-MM-dd the session was completed. */
  done: Record<string, string>;
}

export interface PlanSlot {
  /** Stable id within a plan, e.g. "w3-1" (week 3, Monday). */
  key: string;
  week: number;
  weekday: number;
  /** yyyy-MM-dd */
  date: string;
  /** Index into the program's sessions. */
  sessionIndex: number;
}

const parseKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export function addDays(key: string, n: number): string {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

export function daysBetween(a: string, b: string): number {
  const utc = (k: string) => {
    const [y, m, d] = k.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(b) - utc(a)) / 86400000);
}

/** Monday-first offset of a JS weekday. */
const mondayOffset = (weekday: number) => (weekday + 6) % 7;

export const WEEKDAY_LABEL = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** Sensible spread of training days for a given number of sessions per week. */
export function defaultWeekdays(daysPerWeek: number): number[] {
  const presets: Record<number, number[]> = {
    1: [3],
    2: [1, 4],
    3: [1, 3, 5],
    4: [1, 2, 4, 5],
    5: [1, 2, 3, 4, 5],
    6: [1, 2, 3, 4, 5, 6],
    7: [1, 2, 3, 4, 5, 6, 0],
  };
  return presets[Math.min(7, Math.max(1, Math.round(daysPerWeek)))];
}

/** Training weekdays sorted Monday first, deduplicated and validated. */
export function normalizeWeekdays(days: number[]): number[] {
  const unique = Array.from(new Set(days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6)));
  return unique.sort((a, b) => mondayOffset(a) - mondayOffset(b));
}

export function generateSlots(startDate: string, weekdays: number[], weeks: number, sessionCount: number): PlanSlot[] {
  const days = normalizeWeekdays(weekdays);
  if (days.length === 0 || sessionCount <= 0 || weeks <= 0) return [];

  const firstMonday = dayKey(weekStart(parseKey(startDate)));
  const slots: PlanSlot[] = [];
  let counter = 0;
  for (let w = 1; w <= weeks; w++) {
    for (const wd of days) {
      const date = addDays(firstMonday, (w - 1) * 7 + mondayOffset(wd));
      if (date < startDate) continue; // plan started mid-week: earlier days do not exist
      slots.push({ key: `w${w}-${wd}`, week: w, weekday: wd, date, sessionIndex: counter % sessionCount });
      counter++;
    }
  }
  return slots;
}

export type SlotStatus = 'done' | 'today' | 'missed' | 'upcoming';

export function slotStatus(slot: PlanSlot, done: Record<string, string>, today: string): SlotStatus {
  if (done[slot.key]) return 'done';
  if (slot.date === today) return 'today';
  return slot.date < today ? 'missed' : 'upcoming';
}

/** Overdue sessions stay doable for a few days; older ones are written off as missed. */
export const GRACE_DAYS = 3;

export function nextSlot(slots: PlanSlot[], done: Record<string, string>, today: string): PlanSlot | null {
  const earliest = addDays(today, -GRACE_DAYS);
  return slots.find(s => !done[s.key] && s.date >= earliest) ?? null;
}

export interface PlanProgress {
  total: number;
  completed: number;
  /** Sessions whose date has arrived (today or earlier). */
  due: number;
  /** completed / due, or null before the first session is due. */
  adherence: number | null;
  /** Every session done, or the last scheduled day has passed. */
  finished: boolean;
  /** 1-based week containing today, clamped to the plan length. */
  currentWeek: number;
}

export function planProgress(plan: Pick<PlanState, 'startDate' | 'weeks' | 'done'>, slots: PlanSlot[], today: string): PlanProgress {
  const completed = slots.filter(s => plan.done[s.key]).length;
  const due = slots.filter(s => s.date <= today).length;
  const last = slots[slots.length - 1];
  const finished = slots.length > 0 && (completed === slots.length || today > last.date);

  const firstMonday = dayKey(weekStart(parseKey(plan.startDate)));
  const weeksIn = Math.floor(daysBetween(firstMonday, today) / 7) + 1;
  return {
    total: slots.length,
    completed,
    due,
    adherence: due > 0 ? Math.min(1, completed / due) : null,
    finished,
    currentWeek: Math.min(plan.weeks, Math.max(1, weeksIn)),
  };
}

// --- Bridging to the workout flow -------------------------------------------------------------

export const planTemplateId = (programId: string, startDate: string, key: string) => `plan:${programId}:${startDate}:${key}`;

export function parsePlanTemplateId(id: string): { programId: string; startDate: string; key: string } | null {
  const m = /^plan:([^:]+):(\d{4}-\d{2}-\d{2}):(w\d+-\d)$/.exec(id);
  return m ? { programId: m[1], startDate: m[2], key: m[3] } : null;
}

export function getProgram(id: string): PresetProgram | undefined {
  return PRESET_PROGRAMS.find(p => p.id === id);
}

export function slotSession(program: PresetProgram, plan: Pick<PlanState, 'bmiCategory'>, slot: PlanSlot): PresetSession {
  return sessionForWeek(program.sessions[slot.sessionIndex % program.sessions.length], slot.week, plan.bmiCategory);
}

/** A ready-to-start workout template for a scheduled session. Unknown exercises are skipped. */
export function slotTemplate(
  program: PresetProgram,
  plan: Pick<PlanState, 'startDate' | 'bmiCategory'>,
  slot: PlanSlot,
  library: Exercise[]
): WorkoutTemplate {
  const session = slotSession(program, plan, slot);
  const now = new Date().toISOString();
  return {
    id: planTemplateId(program.id, plan.startDate, slot.key),
    userId: '',
    name: `${program.name} – Tuần ${slot.week}: ${session.name}`.slice(0, 100),
    description: `${phaseFor(slot.week).label}. ${session.focus}.`,
    exercises: resolveSession(session, library),
    createdAt: now,
    updatedAt: now,
  };
}
