import { describe, it, expect } from 'vitest';
import {
  PLAN_WEEKS,
  WEEK_PHASES,
  GRACE_DAYS,
  addDays,
  daysBetween,
  defaultWeekdays,
  generateSlots,
  getProgram,
  nextSlot,
  normalizeWeekdays,
  parsePlanTemplateId,
  phaseFor,
  planProgress,
  planTemplateId,
  sessionForWeek,
  slotSession,
  slotStatus,
  slotTemplate,
} from './trainingPlan';
import { PRESET_PROGRAMS, PresetSession } from './presetRoutines';
import { Exercise } from '../types';

// 2026-06-15 is a Monday.
const MON = '2026-06-15';

describe('date helpers', () => {
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-06-30', 1)).toBe('2026-07-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('counts days between dates', () => {
    expect(daysBetween('2026-06-15', '2026-06-22')).toBe(7);
    expect(daysBetween('2026-06-22', '2026-06-15')).toBe(-7);
    expect(daysBetween('2026-06-15', '2026-06-15')).toBe(0);
  });
});

describe('weekdays', () => {
  it('provides a default spread per number of days', () => {
    expect(defaultWeekdays(3)).toEqual([1, 3, 5]);
    expect(defaultWeekdays(2)).toEqual([1, 4]);
    expect(defaultWeekdays(0)).toEqual([3]);
    expect(defaultWeekdays(99)).toHaveLength(7);
  });

  it('sorts Monday first (Sunday last), dedupes and drops invalid days', () => {
    expect(normalizeWeekdays([0, 5, 1, 1, 9, -1, 2.5])).toEqual([1, 5, 0]);
  });
});

describe('week phases', () => {
  it('covers every week of the plan once', () => {
    expect(WEEK_PHASES).toHaveLength(PLAN_WEEKS);
    expect(WEEK_PHASES.map(p => p.week)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('puts deloads mid-plan and at the end', () => {
    expect(WEEK_PHASES.filter(p => p.deload).map(p => p.week)).toEqual([5, 8]);
  });

  it('clamps out of range weeks', () => {
    expect(phaseFor(0).week).toBe(1);
    expect(phaseFor(99).week).toBe(8);
  });
});

describe('sessionForWeek', () => {
  const session: PresetSession = {
    name: 'Test',
    focus: 'Test',
    exercises: [
      { name: 'Barbell Squat', sets: 4, reps: 8 },
      { name: 'Plank', sets: 3, reps: 1, notes: 'Giữ 30 giây' },
      { name: 'Rope Jumping', sets: 4, reps: 60 },
      { name: 'Single Set Move', sets: 1, reps: 10 },
    ],
  };
  const ex = (s: PresetSession, name: string) => s.exercises.find(e => e.name === name)!;

  it('eases in during week 1 (one set fewer, never below 2)', () => {
    const w1 = sessionForWeek(session, 1);
    expect(ex(w1, 'Barbell Squat').sets).toBe(3);
    expect(ex(w1, 'Plank').sets).toBe(2);
  });

  it('keeps the base volume in week 2', () => {
    const w2 = sessionForWeek(session, 2);
    expect(ex(w2, 'Barbell Squat')).toMatchObject({ sets: 4, reps: 8 });
  });

  it('adds a rep in week 3 and a set in week 4', () => {
    expect(ex(sessionForWeek(session, 3), 'Barbell Squat')).toMatchObject({ sets: 4, reps: 9 });
    expect(ex(sessionForWeek(session, 4), 'Barbell Squat')).toMatchObject({ sets: 5, reps: 8 });
  });

  it('peaks in week 7 with more sets and reps, then deloads in week 8', () => {
    expect(ex(sessionForWeek(session, 7), 'Barbell Squat')).toMatchObject({ sets: 5, reps: 9 });
    expect(ex(sessionForWeek(session, 8), 'Barbell Squat')).toMatchObject({ sets: 3, reps: 8 });
  });

  it('never exceeds 6 sets', () => {
    const big: PresetSession = { ...session, exercises: [{ name: 'X', sets: 6, reps: 8 }] };
    expect(sessionForWeek(big, 7).exercises[0].sets).toBe(6);
  });

  it('leaves holds, long cardio sets and single sets alone', () => {
    const w7 = sessionForWeek(session, 7);
    expect(ex(w7, 'Plank').reps).toBe(1);
    expect(ex(w7, 'Rope Jumping').reps).toBe(60);
    expect(ex(w7, 'Single Set Move').sets).toBe(1);
  });

  it('adds the weekly tip to the first exercise and keeps existing notes', () => {
    const w3 = sessionForWeek({ ...session, exercises: [{ name: 'A', sets: 3, reps: 10, notes: 'Giữ lưng thẳng' }] }, 3);
    expect(w3.exercises[0].notes).toContain('Giữ lưng thẳng');
    expect(w3.exercises[0].notes).toContain('Tuần 3');
  });

  it('adapts to BMI before applying the week (obese users get low-impact swaps)', () => {
    const circuit = PRESET_PROGRAMS.find(p => p.id === 'fatloss-circuit')!.sessions[0];
    const names = sessionForWeek(circuit, 2, 'obese').exercises.map(e => e.name);
    expect(names).not.toContain('Freehand Jump Squat');
  });

  it('does not mutate the source session', () => {
    const before = JSON.stringify(session);
    sessionForWeek(session, 7, 'obese');
    expect(JSON.stringify(session)).toBe(before);
  });
});

describe('generateSlots', () => {
  it('lays out weekdays for every week with rotating sessions', () => {
    const slots = generateSlots(MON, [1, 3, 5], 8, 2);
    expect(slots).toHaveLength(24);
    expect(slots[0]).toMatchObject({ key: 'w1-1', week: 1, date: '2026-06-15', sessionIndex: 0 });
    expect(slots[1]).toMatchObject({ key: 'w1-3', date: '2026-06-17', sessionIndex: 1 });
    expect(slots[2]).toMatchObject({ key: 'w1-5', date: '2026-06-19', sessionIndex: 0 });
    // rotation continues across weeks: slot 3 is session 1
    expect(slots[3]).toMatchObject({ key: 'w2-1', date: '2026-06-22', sessionIndex: 1 });
  });

  it('has unique keys and ascending dates', () => {
    const slots = generateSlots(MON, [1, 2, 4, 5], 8, 3);
    expect(new Set(slots.map(s => s.key)).size).toBe(slots.length);
    for (let i = 1; i < slots.length; i++) expect(slots[i].date > slots[i - 1].date).toBe(true);
  });

  it('skips days before a mid-week start without breaking the rotation', () => {
    // Start on Wednesday 2026-06-17: Monday of week 1 is skipped.
    const slots = generateSlots('2026-06-17', [1, 3, 5], 2, 3);
    expect(slots[0]).toMatchObject({ key: 'w1-3', date: '2026-06-17', sessionIndex: 0 });
    expect(slots[1]).toMatchObject({ key: 'w1-5', sessionIndex: 1 });
    expect(slots[2]).toMatchObject({ key: 'w2-1', sessionIndex: 2 });
    expect(slots).toHaveLength(5);
  });

  it('puts Sunday at the end of the week', () => {
    const slots = generateSlots(MON, [0, 1], 1, 1);
    expect(slots.map(s => s.date)).toEqual(['2026-06-15', '2026-06-21']);
  });

  it('returns nothing for impossible input', () => {
    expect(generateSlots(MON, [], 8, 2)).toEqual([]);
    expect(generateSlots(MON, [1], 8, 0)).toEqual([]);
    expect(generateSlots(MON, [1], 0, 2)).toEqual([]);
  });
});

describe('slot status and next session', () => {
  const slots = generateSlots(MON, [1, 3, 5], 2, 2);

  it('classifies slots', () => {
    const done = { 'w1-1': '2026-06-15' };
    const today = '2026-06-17';
    expect(slotStatus(slots[0], done, today)).toBe('done');
    expect(slotStatus(slots[1], done, today)).toBe('today');
    expect(slotStatus(slots[2], done, today)).toBe('upcoming');
    expect(slotStatus(slots[0], {}, today)).toBe('missed');
  });

  it('picks the earliest unfinished session', () => {
    expect(nextSlot(slots, { 'w1-1': 'x' }, '2026-06-17')?.key).toBe('w1-3');
  });

  it('keeps a recently missed session as next, within the grace period', () => {
    // Monday was missed; on Wednesday (2 days later) it is still next.
    expect(nextSlot(slots, {}, '2026-06-17')?.key).toBe('w1-1');
  });

  it('writes off sessions older than the grace period', () => {
    const today = addDays('2026-06-15', 6); // Sunday: Monday and Wednesday are older than 3 days
    expect(GRACE_DAYS).toBe(3);
    expect(nextSlot(slots, {}, today)?.key).toBe('w1-5');
    // just inside the grace period, Wednesday is still on offer
    expect(nextSlot(slots, {}, addDays('2026-06-17', GRACE_DAYS))?.key).toBe('w1-3');
  });

  it('is null when everything is done or over', () => {
    const allDone = Object.fromEntries(slots.map(s => [s.key, '2026-01-01']));
    expect(nextSlot(slots, allDone, '2026-06-16')).toBeNull();
    expect(nextSlot(slots, {}, '2027-01-01')).toBeNull();
  });
});

describe('planProgress', () => {
  const slots = generateSlots(MON, [1, 3, 5], 8, 2);
  const plan = { startDate: MON, weeks: 8, done: { 'w1-1': MON, 'w1-3': '2026-06-17' } as Record<string, string> };

  it('computes completed, due and adherence', () => {
    const p = planProgress(plan, slots, '2026-06-19');
    expect(p).toMatchObject({ total: 24, completed: 2, due: 3, currentWeek: 1, finished: false });
    expect(p.adherence).toBeCloseTo(2 / 3, 5);
  });

  it('has no adherence before the first session is due', () => {
    expect(planProgress({ ...plan, done: {} }, slots, '2026-06-10').adherence).toBeNull();
  });

  it('tracks the current week and clamps it', () => {
    expect(planProgress(plan, slots, '2026-06-22').currentWeek).toBe(2);
    expect(planProgress(plan, slots, '2026-07-06').currentWeek).toBe(4);
    expect(planProgress(plan, slots, '2027-03-01').currentWeek).toBe(8);
    expect(planProgress(plan, slots, '2026-06-01').currentWeek).toBe(1);
  });

  it('is finished once the last day passes or all sessions are done', () => {
    expect(planProgress(plan, slots, '2026-08-20').finished).toBe(true);
    const all = Object.fromEntries(slots.map(s => [s.key, '2026-01-01']));
    expect(planProgress({ ...plan, done: all }, slots, '2026-06-16').finished).toBe(true);
  });
});

describe('plan template ids', () => {
  it('round trips', () => {
    const id = planTemplateId('ppl-intermediate', MON, 'w3-1');
    expect(id).toBe('plan:ppl-intermediate:2026-06-15:w3-1');
    expect(parsePlanTemplateId(id)).toEqual({ programId: 'ppl-intermediate', startDate: MON, key: 'w3-1' });
  });

  it('rejects other ids', () => {
    expect(parsePlanTemplateId('preset-fatloss-circuit-0')).toBeNull();
    expect(parsePlanTemplateId('plan:x:2026-06-15:bad')).toBeNull();
    expect(parsePlanTemplateId('')).toBeNull();
  });
});

describe('slotTemplate', () => {
  const program = getProgram('home-bodyweight-beginner')!;
  const library = (names: string[]): Exercise[] =>
    names.map((name, i) => ({
      id: `ex${i}`, name, force: null, level: 'beginner', mechanic: null, equipment: null,
      primaryMuscles: [], secondaryMuscles: [], instructions: [], category: 'strength', images: [], gifUrl: null,
    }));

  it('builds a startable template for a slot with the week applied', () => {
    const slots = generateSlots(MON, [1, 3, 5], 8, program.sessions.length);
    const slot = slots.find(s => s.week === 4)!;
    const t = slotTemplate(program, { startDate: MON, bmiCategory: null }, slot, library(program.sessions[slot.sessionIndex].exercises.map(e => e.name)));
    expect(t.id).toBe(planTemplateId(program.id, MON, slot.key));
    expect(t.name).toContain('Tuần 4');
    expect(t.exercises.length).toBe(program.sessions[slot.sessionIndex].exercises.length);
    const base = program.sessions[slot.sessionIndex].exercises[0];
    expect(t.exercises[0].sets).toBe(base.sets + 1); // week 4 adds a set
  });

  it('every program works for every week with every BMI band', () => {
    for (const p of PRESET_PROGRAMS) {
      const slots = generateSlots(MON, [1, 3, 5], PLAN_WEEKS, p.sessions.length);
      for (const slot of slots) {
        for (const bmi of [null, 'underweight', 'normal', 'overweight', 'obese'] as const) {
          const s = slotSession(p, { bmiCategory: bmi }, slot);
          expect(s.exercises.length).toBeGreaterThan(0);
          s.exercises.forEach(e => {
            expect(e.sets).toBeGreaterThanOrEqual(1);
            expect(e.sets).toBeLessThanOrEqual(6);
            expect(e.reps).toBeGreaterThan(0);
          });
        }
      }
    }
  });
});
