import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Play, Trophy } from 'lucide-react';
import { Exercise, WorkoutTemplate } from '../types';
import { fetchPlan } from '../services/trainingPlanService';
import {
  PlanState,
  WEEKDAY_LABEL,
  daysBetween,
  generateSlots,
  getProgram,
  nextSlot,
  phaseFor,
  planProgress,
  slotSession,
  slotTemplate,
} from '../lib/trainingPlan';
import { dayKey } from '../lib/streak';

interface NextSessionCardProps {
  exercises: Exercise[];
  onStart: (template: WorkoutTemplate) => void;
}

function whenLabel(date: string, today: string) {
  const diff = daysBetween(today, date);
  if (diff === 0) return 'Hôm nay';
  if (diff === 1) return 'Ngày mai';
  if (diff < 0) return `Quá hạn ${-diff} ngày`;
  const [y, m, d] = date.split('-').map(Number);
  return `${WEEKDAY_LABEL[new Date(y, m - 1, d).getDay()]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

/** Dashboard card: the next scheduled session of the active training plan. Renders nothing without a plan. */
export default function NextSessionCard({ exercises, onStart }: NextSessionCardProps) {
  const [plan, setPlan] = useState<PlanState | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchPlan()
      .then(p => !cancelled && setPlan(p))
      .catch(e => console.error('Error loading training plan:', e));
    return () => {
      cancelled = true;
    };
  }, []);

  const view = useMemo(() => {
    if (!plan) return null;
    const program = getProgram(plan.programId);
    if (!program) return null;
    const today = dayKey(new Date());
    const slots = generateSlots(plan.startDate, plan.weekdays, plan.weeks, program.sessions.length);
    const progress = planProgress(plan, slots, today);
    const slot = nextSlot(slots, plan.done, today);
    return { program, today, progress, slot };
  }, [plan]);

  if (!plan || !view) return null;
  const { program, today, progress, slot } = view;

  if (!slot) {
    return (
      <div className="glass-panel p-5 flex items-center gap-4 border border-white/5">
        <Trophy className="w-8 h-8 text-emerald-400 shrink-0" />
        <div>
          <p className="font-bold">{progress.finished ? 'Đã hoàn thành chương trình' : 'Chưa có buổi nào cần tập'}</p>
          <p className="text-xs text-brand/50 mt-0.5">
            {program.name} • {progress.completed}/{progress.total} buổi
          </p>
        </div>
      </div>
    );
  }

  const session = slotSession(program, plan, slot);
  const phase = phaseFor(slot.week);
  const template = slotTemplate(program, plan, slot, exercises);
  const overdue = slot.date < today;

  return (
    <div className="glass-panel p-5 border border-accent/30 flex flex-col md:flex-row md:items-center gap-4">
      <div className="flex-1 min-w-0 space-y-1.5">
        <p className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-brand/40">
          <CalendarDays className="w-3.5 h-3.5" />
          {program.name} • Tuần {slot.week}/{plan.weeks} ({phase.label})
        </p>
        <p className="text-lg font-bold">
          <span className={overdue ? 'text-red-300' : 'text-accent'}>{whenLabel(slot.date, today)}</span>
          <span className="text-brand/30"> · </span>
          {session.name}
        </p>
        <p className="text-xs text-brand/50">
          {session.focus} • {session.exercises.length} bài
          {progress.adherence !== null && ` • chuyên cần ${Math.round(progress.adherence * 100)}%`}
        </p>
      </div>
      <button
        onClick={() => onStart(template)}
        disabled={template.exercises.length === 0}
        className="flex items-center justify-center gap-2 bg-accent text-white px-6 py-3 rounded-full font-bold shadow-lg shadow-accent/20 hover:bg-accent/80 transition-all active:scale-95 disabled:opacity-40"
      >
        <Play className="w-4 h-4 fill-white" /> Tập ngay
      </button>
    </div>
  );
}
