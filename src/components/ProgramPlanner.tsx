import { useEffect, useMemo, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { CalendarDays, Check, ChevronDown, Loader2, Play, RotateCcw, Trophy } from 'lucide-react';
import { auth, db } from '../lib/firebase';
import { Exercise, WorkoutTemplate } from '../types';
import {
  EQUIPMENT_LABEL,
  GOAL_LABEL,
  LEVEL_LABEL,
  PRESET_PROGRAMS,
  PresetProgram,
} from '../lib/presetRoutines';
import { BmiCategory, getBmiCategory, computeBmi } from '../lib/bmiPlanner';
import {
  PLAN_WEEKS,
  PlanState,
  PlanSlot,
  WEEKDAY_LABEL,
  WEEK_PHASES,
  defaultWeekdays,
  generateSlots,
  getProgram,
  normalizeWeekdays,
  phaseFor,
  planProgress,
  slotSession,
  slotStatus,
  slotTemplate,
} from '../lib/trainingPlan';
import { dayKey } from '../lib/streak';
import { endPlan, fetchPlan, markSessionDone, startPlan, unmarkSessionDone } from '../services/trainingPlanService';
import { cn } from '../lib/utils';

interface ProgramPlannerProps {
  exercises: Exercise[];
  onStartFromTemplate: (template: WorkoutTemplate) => void;
}

const BMI_LABEL: Record<BmiCategory, string> = {
  underweight: 'thiếu cân',
  normal: 'bình thường',
  overweight: 'thừa cân',
  obese: 'béo phì',
};

const fmtDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  const wd = new Date(y, m - 1, d).getDay();
  return `${WEEKDAY_LABEL[wd]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
};

const STATUS_STYLE = {
  done: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  today: 'bg-accent/20 text-accent border-accent/40',
  missed: 'bg-red-500/10 text-red-300 border-red-500/20',
  upcoming: 'bg-white/5 text-brand/50 border-white/10',
} as const;
const STATUS_LABEL = { done: 'Đã tập', today: 'Hôm nay', missed: 'Bỏ lỡ', upcoming: 'Sắp tới' } as const;

export default function ProgramPlanner({ exercises, onStartFromTemplate }: ProgramPlannerProps) {
  const [plan, setPlan] = useState<PlanState | null | undefined>(undefined);
  const [bmi, setBmi] = useState<BmiCategory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<PresetProgram | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    try {
      setPlan(await fetchPlan());
    } catch (e) {
      console.error('Error loading plan:', e);
      setError('Không tải được chương trình. Vui lòng thử lại sau.');
      setPlan(null);
    }
  };

  useEffect(() => {
    reload();
    (async () => {
      try {
        if (!auth.currentUser) return;
        const snap = await getDoc(doc(db, 'health_profiles', auth.currentUser.uid));
        if (!snap.exists()) return;
        const d = snap.data();
        const value = typeof d.bmi === 'number' ? d.bmi : computeBmi(d.height, d.weight);
        if (value && value > 5 && value < 80) setBmi(getBmiCategory(value));
      } catch (e) {
        console.error('Error loading BMI:', e);
      }
    })();
  }, []);

  if (plan === undefined) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="w-8 h-8 animate-spin text-accent" />
      </div>
    );
  }

  if (plan) {
    return (
      <ActivePlan
        plan={plan}
        exercises={exercises}
        error={error}
        setError={setError}
        onChange={setPlan}
        onStart={onStartFromTemplate}
      />
    );
  }

  if (chosen) {
    return (
      <PlanSetup
        program={chosen}
        bmi={bmi}
        busy={busy}
        error={error}
        onCancel={() => {
          setChosen(null);
          setError(null);
        }}
        onConfirm={async input => {
          setBusy(true);
          setError(null);
          try {
            setPlan(await startPlan({ programId: chosen.id, ...input }));
          } catch (e: any) {
            setError(e?.message || 'Không bắt đầu được chương trình.');
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-lg font-bold">Chương trình {PLAN_WEEKS} tuần</h3>
        <p className="text-xs text-brand/50 mt-1 leading-relaxed">
          Chọn một giáo án, app xếp lịch theo ngày trong tuần và tự tăng dần cường độ qua {PLAN_WEEKS} tuần, có tuần giảm tải để cơ thể hồi phục.
        </p>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="grid grid-cols-1 gap-3">
        {PRESET_PROGRAMS.map(p => (
          <button
            key={p.id}
            onClick={() => setChosen(p)}
            className="glass-panel p-5 text-left hover:border-accent/40 transition-all active:scale-[0.99]"
          >
            <p className="font-bold">{p.name}</p>
            <p className="text-xs text-brand/50 mt-1">{p.tagline}</p>
            <div className="flex flex-wrap gap-1.5 mt-3">
              {[LEVEL_LABEL[p.level], GOAL_LABEL[p.goal], EQUIPMENT_LABEL[p.equipment], `${p.daysPerWeek} buổi/tuần`].map(t => (
                <span key={t} className="px-2 py-1 bg-white/5 rounded-md text-[10px] font-mono uppercase text-brand/60">
                  {t}
                </span>
              ))}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

// --- Setup ----------------------------------------------------------------------------------

function PlanSetup({
  program,
  bmi,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  program: PresetProgram;
  bmi: BmiCategory | null;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (input: { startDate: string; weekdays: number[]; bmiCategory: BmiCategory | null }) => void;
}) {
  const today = dayKey(new Date());
  const [weekdays, setWeekdays] = useState<number[]>(() => defaultWeekdays(program.daysPerWeek));
  const [startDate, setStartDate] = useState(today);
  const [adapt, setAdapt] = useState(true);

  const toggle = (d: number) =>
    setWeekdays(prev => normalizeWeekdays(prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d]));

  const slots = useMemo(
    () => generateSlots(startDate, weekdays, PLAN_WEEKS, program.sessions.length),
    [startDate, weekdays, program]
  );

  return (
    <div className="space-y-6">
      <button onClick={onCancel} className="text-xs font-mono uppercase tracking-widest text-brand/50 hover:text-accent">
        ← Chọn chương trình khác
      </button>
      <div>
        <h3 className="text-xl font-bold">{program.name}</h3>
        <p className="text-xs text-brand/50 mt-1">{program.description}</p>
      </div>

      <section className="glass-panel p-5 space-y-3">
        <p className="text-[10px] font-mono uppercase tracking-widest text-brand/40">Ngày tập trong tuần</p>
        <div className="flex flex-wrap gap-1.5">
          {[1, 2, 3, 4, 5, 6, 0].map(d => (
            <button
              key={d}
              onClick={() => toggle(d)}
              aria-pressed={weekdays.includes(d)}
              className={cn(
                'w-11 h-11 rounded-lg text-xs font-mono border transition-all',
                weekdays.includes(d) ? 'bg-accent border-accent text-white' : 'bg-white/5 border-white/10 text-brand/50'
              )}
            >
              {WEEKDAY_LABEL[d]}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-brand/40">
          Giáo án này gợi ý {program.daysPerWeek} buổi mỗi tuần ({program.schedule}).
        </p>
      </section>

      <section className="glass-panel p-5 space-y-3">
        <label className="block space-y-1.5 max-w-xs">
          <span className="text-[10px] font-mono uppercase tracking-widest text-brand/40">Ngày bắt đầu</span>
          <input
            type="date"
            min={today}
            value={startDate}
            onChange={e => e.target.value && setStartDate(e.target.value)}
            className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-accent/50"
          />
        </label>
        {bmi && (
          <label className="flex items-start gap-2 text-xs text-brand/60 cursor-pointer">
            <input type="checkbox" checked={adapt} onChange={e => setAdapt(e.target.checked)} className="accent-[#FF6B00] mt-0.5" />
            <span>
              Điều chỉnh bài tập theo BMI của bạn ({BMI_LABEL[bmi]}), ví dụ thay động tác nhảy bằng động tác ít va đập khi thừa cân.
            </span>
          </label>
        )}
      </section>

      <section className="space-y-2">
        <p className="text-[10px] font-mono uppercase tracking-widest text-brand/40">Lộ trình {PLAN_WEEKS} tuần</p>
        <ul className="glass-panel divide-y divide-white/5">
          {WEEK_PHASES.map(ph => (
            <li key={ph.week} className="p-3 flex items-start gap-3 text-sm">
              <span className="font-mono text-xs text-accent w-14 shrink-0">Tuần {ph.week}</span>
              <span>
                <b>{ph.label}</b>
                <span className="text-xs text-brand/50"> – {ph.tip}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <p className="text-xs text-brand/50">
        Tổng cộng <b>{slots.length} buổi</b>, buổi cuối vào {slots.length ? fmtDate(slots[slots.length - 1].date) : '–'}.
      </p>
      {error && <p className="text-xs text-red-400">{error}</p>}
      <button
        disabled={busy || weekdays.length === 0}
        onClick={() => onConfirm({ startDate, weekdays, bmiCategory: bmi && adapt ? bmi : null })}
        className="flex items-center gap-2 bg-accent text-white px-6 py-3 rounded-full font-bold shadow-lg shadow-accent/20 hover:bg-accent/80 transition-all active:scale-95 disabled:opacity-40"
      >
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}
        Bắt đầu chương trình
      </button>
    </div>
  );
}

// --- Active plan ----------------------------------------------------------------------------

function ActivePlan({
  plan,
  exercises,
  error,
  setError,
  onChange,
  onStart,
}: {
  plan: PlanState;
  exercises: Exercise[];
  error: string | null;
  setError: (e: string | null) => void;
  onChange: (p: PlanState | null) => void;
  onStart: (t: WorkoutTemplate) => void;
}) {
  const program = getProgram(plan.programId);
  const today = dayKey(new Date());
  const slots = useMemo(
    () => (program ? generateSlots(plan.startDate, plan.weekdays, plan.weeks, program.sessions.length) : []),
    [plan.startDate, plan.weekdays, plan.weeks, program]
  );
  const progress = useMemo(() => planProgress(plan, slots, today), [plan, slots, today]);
  const [openWeek, setOpenWeek] = useState<number | null>(progress.currentWeek);
  const [openSlot, setOpenSlot] = useState<string | null>(null);

  if (!program) {
    return (
      <div className="glass-panel p-8 text-center space-y-3">
        <p className="font-bold">Chương trình này không còn tồn tại</p>
        <button
          onClick={async () => {
            await endPlan();
            onChange(null);
          }}
          className="px-4 py-2 rounded-lg bg-white/10 text-xs font-mono uppercase"
        >
          Xóa chương trình
        </button>
      </div>
    );
  }

  const start = (slot: PlanSlot) => {
    const t = slotTemplate(program, plan, slot, exercises);
    if (t.exercises.length === 0) return setError('Chưa tải được danh sách bài tập. Vui lòng thử lại sau.');
    setError(null);
    onStart(t);
  };

  const toggleDone = async (slot: PlanSlot) => {
    const wasDone = !!plan.done[slot.key];
    const next = { ...plan.done };
    if (wasDone) delete next[slot.key];
    else next[slot.key] = today;
    onChange({ ...plan, done: next }); // optimistic
    try {
      await (wasDone ? unmarkSessionDone(slot.key) : markSessionDone(slot.key));
    } catch (e) {
      console.error('Error updating session:', e);
      setError('Không cập nhật được buổi tập.');
      onChange(plan);
    }
  };

  const phase = phaseFor(progress.currentWeek);
  const pct = progress.total ? Math.round((progress.completed / progress.total) * 100) : 0;
  const weeks = Array.from({ length: plan.weeks }, (_, i) => i + 1);

  return (
    <div className="space-y-6">
      <section className="glass-panel p-5 space-y-4 border-accent/30">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-brand/40">
              <CalendarDays className="w-3.5 h-3.5" /> Chương trình đang theo
            </p>
            <h3 className="text-lg font-bold mt-1">{program.name}</h3>
            <p className="text-xs text-brand/50 mt-1">
              {progress.finished ? 'Đã kết thúc' : `Tuần ${progress.currentWeek}/${plan.weeks}: ${phase.label}`} •{' '}
              {plan.weekdays.map(d => WEEKDAY_LABEL[d]).join(', ')}
            </p>
          </div>
          <button
            onClick={async () => {
              if (!confirm('Kết thúc chương trình? Tiến độ của chương trình này sẽ bị xóa.')) return;
              try {
                await endPlan();
                onChange(null);
              } catch (e) {
                setError('Không kết thúc được chương trình.');
              }
            }}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-red-500/10 hover:text-red-400 text-[10px] font-mono uppercase tracking-wider"
          >
            Kết thúc
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs font-mono">
            <span className="text-brand/50">
              {progress.completed}/{progress.total} buổi
            </span>
            <span className="text-accent">
              {progress.adherence !== null ? `Chuyên cần ${Math.round(progress.adherence * 100)}%` : 'Chưa đến buổi đầu'}
            </span>
          </div>
          <div className="h-2 rounded-full bg-white/5 overflow-hidden">
            <div className="h-full bg-accent rounded-full transition-all" style={{ width: `${pct}%` }} />
          </div>
        </div>

        {!progress.finished && <p className="text-xs text-brand/60">{phase.tip}</p>}
        {progress.finished && (
          <p className="flex items-center gap-2 text-sm text-emerald-300">
            <Trophy className="w-4 h-4" /> Bạn đã hoàn thành {progress.completed}/{progress.total} buổi. Hãy bắt đầu một chương trình mới!
          </p>
        )}
      </section>

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="space-y-2">
        {weeks.map(w => {
          const weekSlots = slots.filter(s => s.week === w);
          if (weekSlots.length === 0) return null;
          const doneCount = weekSlots.filter(s => plan.done[s.key]).length;
          const ph = phaseFor(w);
          const open = openWeek === w;
          return (
            <div key={w} className="glass-panel overflow-hidden">
              <button
                onClick={() => setOpenWeek(open ? null : w)}
                aria-expanded={open}
                className="w-full flex items-center justify-between gap-3 p-4 text-left"
              >
                <div>
                  <p className="font-bold">
                    Tuần {w} <span className="text-brand/40 font-normal">• {ph.label}</span>
                    {w === progress.currentWeek && !progress.finished && (
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-accent/20 text-accent text-[9px] font-mono uppercase">Hiện tại</span>
                    )}
                  </p>
                  <p className="text-[11px] text-brand/40 mt-0.5">
                    {doneCount}/{weekSlots.length} buổi{ph.deload ? ' • tuần giảm tải' : ''}
                  </p>
                </div>
                <ChevronDown className={cn('w-4 h-4 text-brand/40 transition-transform', open && 'rotate-180')} />
              </button>

              {open && (
                <ul className="divide-y divide-white/5 border-t border-white/5">
                  {weekSlots.map(slot => {
                    const status = slotStatus(slot, plan.done, today);
                    const session = slotSession(program, plan, slot);
                    const expanded = openSlot === slot.key;
                    return (
                      <li key={slot.key} className="p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <button onClick={() => setOpenSlot(expanded ? null : slot.key)} className="text-left min-w-0">
                            <p className="font-mono text-xs text-brand/50">{fmtDate(slot.date)}</p>
                            <p className="font-bold">{session.name}</p>
                            <p className="text-[11px] text-brand/40">{session.focus}</p>
                          </button>
                          <div className="flex items-center gap-2">
                            <span className={cn('px-2 py-1 rounded-md border text-[10px] font-mono uppercase', STATUS_STYLE[status])}>
                              {STATUS_LABEL[status]}
                            </span>
                            {status !== 'done' && (
                              <button
                                onClick={() => start(slot)}
                                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-accent text-white text-[11px] font-mono uppercase tracking-wider active:scale-95"
                              >
                                <Play className="w-3.5 h-3.5 fill-white" /> Tập
                              </button>
                            )}
                            <button
                              onClick={() => toggleDone(slot)}
                              title={status === 'done' ? 'Bỏ đánh dấu' : 'Đánh dấu đã tập'}
                              aria-label={status === 'done' ? 'Bỏ đánh dấu đã tập' : 'Đánh dấu đã tập'}
                              className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/10 flex items-center justify-center"
                            >
                              {status === 'done' ? <RotateCcw className="w-4 h-4" /> : <Check className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>

                        {expanded && (
                          <ul className="rounded-lg bg-white/[0.03] divide-y divide-white/5">
                            {session.exercises.map((e, i) => (
                              <li key={i} className="px-3 py-2 flex items-start justify-between gap-3 text-sm">
                                <div>
                                  <span>{e.name}</span>
                                  {e.notes && <p className="text-[11px] text-brand/40 mt-0.5">{e.notes}</p>}
                                </div>
                                <span className="font-mono text-xs text-accent shrink-0">
                                  {e.sets} × {e.reps}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
