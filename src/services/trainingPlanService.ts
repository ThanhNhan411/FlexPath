import { deleteDoc, deleteField, doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { settleWrites, withTimeout } from '../lib/offlineSync';
import { PLAN_WEEKS, PlanState, normalizeWeekdays, parsePlanTemplateId } from '../lib/trainingPlan';
import { dayKey } from '../lib/streak';
import type { BmiCategory } from '../lib/bmiPlanner';

const COLLECTION = 'training_plans';
const BMI_VALUES: BmiCategory[] = ['underweight', 'normal', 'overweight', 'obese'];

const planRef = () => {
  const user = auth.currentUser;
  if (!user) throw new Error('Not authenticated');
  return doc(db, COLLECTION, user.uid);
};

/** The user's active plan, or null. Malformed documents are treated as "no plan". */
export async function fetchPlan(): Promise<PlanState | null> {
  if (!auth.currentUser) return null;
  const snap = await getDoc(planRef());
  if (!snap.exists()) return null;
  const d = snap.data();
  if (typeof d.programId !== 'string' || typeof d.startDate !== 'string' || !Array.isArray(d.weekdays)) return null;

  const done: Record<string, string> = {};
  if (d.done && typeof d.done === 'object') {
    for (const [k, v] of Object.entries(d.done)) if (typeof v === 'string') done[k] = v;
  }
  return {
    programId: d.programId,
    startDate: d.startDate,
    weekdays: normalizeWeekdays(d.weekdays),
    weeks: typeof d.weeks === 'number' ? d.weeks : PLAN_WEEKS,
    bmiCategory: BMI_VALUES.includes(d.bmiCategory) ? d.bmiCategory : null,
    done,
  };
}

export interface StartPlanInput {
  programId: string;
  startDate: string;
  weekdays: number[];
  bmiCategory?: BmiCategory | null;
}

/** Starts (or replaces) the active plan. */
export async function startPlan(input: StartPlanInput): Promise<PlanState> {
  const weekdays = normalizeWeekdays(input.weekdays);
  if (weekdays.length === 0) throw new Error('Hãy chọn ít nhất một ngày tập trong tuần.');

  const now = new Date().toISOString();
  const state: PlanState = {
    programId: input.programId,
    startDate: input.startDate,
    weekdays,
    weeks: PLAN_WEEKS,
    bmiCategory: input.bmiCategory ?? null,
    done: {},
  };
  // Plain overwrite (no merge) so progress from a previous plan is discarded.
  await settleWrites(
    setDoc(planRef(), {
      programId: state.programId,
      startDate: state.startDate,
      weekdays: state.weekdays,
      weeks: state.weeks,
      ...(state.bmiCategory ? { bmiCategory: state.bmiCategory } : {}),
      done: {},
      createdAt: now,
      updatedAt: now,
    })
  );
  return state;
}

/** Records a session as completed. `date` defaults to today. */
export async function markSessionDone(key: string, date: string = dayKey(new Date())): Promise<void> {
  await settleWrites(setDoc(planRef(), { done: { [key]: date }, updatedAt: new Date().toISOString() }, { merge: true }));
}

/** Undoes a completion (for a session marked by mistake). */
export async function unmarkSessionDone(key: string): Promise<void> {
  await settleWrites(setDoc(planRef(), { done: { [key]: deleteField() }, updatedAt: new Date().toISOString() }, { merge: true }));
}

export async function endPlan(): Promise<void> {
  await settleWrites(deleteDoc(planRef()));
}

/**
 * Called when a workout finishes. If it was started from the active plan, ticks that session off.
 * Returns true when a session was marked.
 */
export async function completePlanWorkout(templateId: string | undefined | null): Promise<boolean> {
  if (!templateId) return false;
  const parsed = parsePlanTemplateId(templateId);
  if (!parsed) return false;

  const plan = await withTimeout(fetchPlan(), 3000, 'plan read').catch(() => null);
  // Ignore workouts from a plan that has since been replaced or ended.
  if (!plan || plan.programId !== parsed.programId || plan.startDate !== parsed.startDate) return false;

  await markSessionDone(parsed.key);
  return true;
}
