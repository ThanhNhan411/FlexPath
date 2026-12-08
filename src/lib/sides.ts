/**
 * One-sided (unilateral) exercises: every set has to be done on both the left and the right side.
 * A set only counts as completed once both sides are ticked.
 */

import type { ExerciseLog, SetLog } from '../types';

export type Side = 'left' | 'right';

export const SIDES: Side[] = ['left', 'right'];
export const SIDE_LABEL: Record<Side, string> = { left: 'trái', right: 'phải' };

// Exercises that already work both sides within one set.
const ALREADY_BOTH_SIDES = /alternat|walking|two[\s-]?arm|double|jump|sprint|pass through|to side plank/i;

const ONE_SIDED_NAMES = [
  /\b(one|single)[\s-]?(arm|armed|leg|legged|hand|handed)\b/i,
  /concentration curl/i,
  /split squat/i,
  /pistol/i,
  /step[\s-]?ups?\b/i,
  /\blunges?\b/i,
  /turkish get/i,
  /side[\s-](bridge|plank|bend)/i,
  /pallof/i,
  /wood\s?chop/i,
  /glute kickback/i,
];

/** Guess from the name (and the data source's flag) whether an exercise is trained one side at a time. */
export function detectUnilateral(name: string, flaggedBySource?: boolean): boolean {
  if (ALREADY_BOTH_SIDES.test(name)) return false;
  return flaggedBySource === true || ONE_SIDED_NAMES.some(re => re.test(name));
}

/** The user's own choice on the log wins over the automatic guess. */
export function isLogUnilateral(log: Pick<ExerciseLog, 'exerciseName' | 'unilateral'>, exercise?: { unilateral?: boolean }): boolean {
  return log.unilateral ?? detectUnilateral(log.exerciseName, exercise?.unilateral);
}

const sidesOf = (set: SetLog) => set.sides ?? { left: set.completed, right: set.completed };

/** The side still to be done (left first), or null when both are done. */
export function nextSide(set: SetLog): Side | null {
  const s = sidesOf(set);
  return !s.left ? 'left' : !s.right ? 'right' : null;
}

function withSide(set: SetLog, side: Side, value: boolean): SetLog {
  const sides = { ...sidesOf(set), [side]: value };
  return { ...set, sides, completed: sides.left && sides.right };
}

export const completeSide = (set: SetLog, side: Side): SetLog => withSide(set, side, true);
export const toggleSide = (set: SetLog, side: Side): SetLog => withSide(set, side, !sidesOf(set)[side]);
export const isSideDone = (set: SetLog, side: Side): boolean => sidesOf(set)[side];

/** Switch an exercise between one-sided and normal logging, keeping completed sets completed. */
export function setUnilateral(log: ExerciseLog, on: boolean): ExerciseLog {
  const sets = log.sets.map(set => {
    if (on) return { ...set, sides: { left: set.completed, right: set.completed } };
    const { sides: _sides, ...rest } = set;
    return rest;
  });
  return { ...log, unilateral: on, sets };
}

export interface PartialSet {
  exerciseName: string;
  setNumber: number;
  missing: Side;
}

/** Sets where only one side was done: they are not complete and would be lost on finishing. */
export function findPartialSets(logs: ExerciseLog[], isUnilateral: (log: ExerciseLog) => boolean): PartialSet[] {
  const result: PartialSet[] = [];
  for (const log of logs) {
    if (!isUnilateral(log)) continue;
    log.sets.forEach((set, i) => {
      const s = sidesOf(set);
      if (s.left !== s.right) {
        result.push({ exerciseName: log.exerciseName, setNumber: i + 1, missing: s.left ? 'right' : 'left' });
      }
    });
  }
  return result;
}
