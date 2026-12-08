import { describe, it, expect } from 'vitest';
import {
  completeSide,
  detectUnilateral,
  findPartialSets,
  isLogUnilateral,
  isSideDone,
  nextSide,
  setUnilateral,
  toggleSide,
} from './sides';
import type { ExerciseLog, SetLog } from '../types';

const set = (over: Partial<SetLog> = {}): SetLog => ({ reps: 10, weight: 12, completed: false, timestamp: 't', ...over });
const log = (name: string, sets: SetLog[], unilateral?: boolean): ExerciseLog => ({
  id: name,
  exerciseId: name,
  exerciseName: name,
  order: 0,
  sets,
  ...(unilateral === undefined ? {} : { unilateral }),
});

describe('detectUnilateral', () => {
  it.each([
    'One-Arm Dumbbell Row',
    'Single-Arm Push-Up',
    'Dumbbell One-Arm Shoulder Press',
    'Single Leg Glute Bridge',
    'Kettlebell One-Legged Deadlift',
    'Concentration Curls',
    'Dumbbell Rear Lunge',
    'Barbell Side Split Squat',
    'Dumbbell Step Ups',
    'Kettlebell Pistol Squat',
    'Side Bridge',
    'Pallof Press',
    'Standing Cable Wood Chop',
    'Glute Kickback',
  ])('%s is one-sided', name => expect(detectUnilateral(name)).toBe(true));

  it.each([
    'Barbell Squat',
    'Pushups',
    'Dumbbell Bench Press',
    'Alternate Hammer Curl',
    'Bodyweight Walking Lunge',
    'Alternating Kettlebell Row',
    'Two-Arm Kettlebell Clean',
    'Push Up to Side Plank',
    'Single-Cone Sprint Drill',
    'Split Jump',
  ])('%s trains both sides in one set', name => expect(detectUnilateral(name)).toBe(false));

  it('trusts the data source flag, unless the exercise alternates sides', () => {
    expect(detectUnilateral('Archer Something', true)).toBe(true);
    expect(detectUnilateral('Alternating Something', true)).toBe(false);
  });

  it("the user's choice on the log wins", () => {
    expect(isLogUnilateral(log('One-Arm Dumbbell Row', [], false))).toBe(false);
    expect(isLogUnilateral(log('Barbell Squat', [], true))).toBe(true);
    expect(isLogUnilateral(log('Barbell Squat', []), { unilateral: true })).toBe(true);
  });
});

describe('completing sides', () => {
  it('needs both sides before a set counts as completed', () => {
    let s = set();
    expect(nextSide(s)).toBe('left');

    s = completeSide(s, 'left');
    expect(s.completed).toBe(false);
    expect(nextSide(s)).toBe('right');

    s = completeSide(s, 'right');
    expect(s.completed).toBe(true);
    expect(nextSide(s)).toBeNull();
  });

  it('works in either order', () => {
    const s = completeSide(set(), 'right');
    expect(s.completed).toBe(false);
    expect(nextSide(s)).toBe('left');
  });

  it('unticking one side makes the set incomplete again', () => {
    const done = completeSide(completeSide(set(), 'left'), 'right');
    const undone = toggleSide(done, 'left');
    expect(undone.completed).toBe(false);
    expect(isSideDone(undone, 'right')).toBe(true);
  });

  it('does not mutate the original set', () => {
    const s = set();
    completeSide(s, 'left');
    expect(s.sides).toBeUndefined();
  });

  it('treats a completed set without side info as done on both sides', () => {
    expect(nextSide(set({ completed: true }))).toBeNull();
  });
});

describe('setUnilateral', () => {
  it('keeps completed sets completed when switching on', () => {
    const l = setUnilateral(log('X', [set({ completed: true }), set()]), true);
    expect(l.unilateral).toBe(true);
    expect(l.sets[0].sides).toEqual({ left: true, right: true });
    expect(l.sets[1].sides).toEqual({ left: false, right: false });
  });

  it('removes side data entirely when switching off (Firestore rejects undefined)', () => {
    const l = setUnilateral(log('X', [completeSide(set(), 'left')]), false);
    expect(l.unilateral).toBe(false);
    expect('sides' in l.sets[0]).toBe(false);
  });
});

describe('findPartialSets', () => {
  it('lists sets with only one side done, naming the missing side', () => {
    const logs = [
      log('One-Arm Dumbbell Row', [completeSide(set(), 'left'), completeSide(completeSide(set(), 'left'), 'right'), set()]),
      log('Single Leg Glute Bridge', [completeSide(set(), 'right')]),
      log('Barbell Squat', [set()]),
    ];
    expect(findPartialSets(logs, l => isLogUnilateral(l))).toEqual([
      { exerciseName: 'One-Arm Dumbbell Row', setNumber: 1, missing: 'right' },
      { exerciseName: 'Single Leg Glute Bridge', setNumber: 1, missing: 'left' },
    ]);
  });
});
