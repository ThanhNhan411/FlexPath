import { ChevronDown, Eye } from 'lucide-react';
import { Exercise } from '../types';
import { ExerciseAnimation } from './ExerciseAnimation';
import { cn } from '../lib/utils';

interface ExerciseDemoProps {
  exercise: Exercise;
  expanded: boolean;
  /** True for the exercise the user should be doing right now. */
  isCurrent: boolean;
  onToggle: () => void;
}

/** Collapsible "how to do it" panel (animated images and steps) shown inside a workout exercise card. */
export default function ExerciseDemo({ exercise, expanded, isCurrent, onToggle }: ExerciseDemoProps) {
  const steps = exercise.instructions ?? [];

  return (
    <div className={cn('mx-4 mt-3 rounded-xl border overflow-hidden', isCurrent ? 'border-accent/40 bg-accent/[0.04]' : 'border-white/5 bg-white/[0.02]')}>
      <button
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left"
      >
        <span className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-widest text-brand/60">
          <Eye className="w-3.5 h-3.5 text-accent" />
          Cách tập
          {isCurrent && <span className="px-1.5 py-0.5 rounded bg-accent/20 text-accent text-[9px]">Đang tới</span>}
        </span>
        <ChevronDown className={cn('w-4 h-4 text-brand/40 transition-transform', expanded && 'rotate-180')} />
      </button>

      {expanded && (
        <div className="px-3 pb-3 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-black/40 border border-white/5">
            <ExerciseAnimation exercise={exercise} className="w-full h-full object-contain p-2" />
            {exercise.images.length > 1 && (
              <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-black/60 text-[8px] font-bold uppercase font-mono tracking-widest text-white/70">
                Minh họa chuyển động
              </span>
            )}
          </div>

          <div className="space-y-2 text-xs">
            {exercise.primaryMuscles.length > 0 && (
              <p className="text-brand/50">
                Nhóm cơ chính: <span className="text-brand/80 capitalize">{exercise.primaryMuscles.join(', ')}</span>
              </p>
            )}
            {steps.length > 0 ? (
              <ol className="list-decimal pl-4 space-y-1.5 text-brand/70 leading-relaxed max-h-48 overflow-y-auto pr-1">
                {steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            ) : (
              <p className="text-brand/40">Chưa có hướng dẫn chi tiết cho bài này.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
