import type { Cents, Goal, IsoDate } from '@shared/types'
import { addMonths } from '../format'

export interface GoalOutlook {
  remaining: Cents
  share: number
  /** First day of the month the goal is reached, or null when nothing is going in. */
  finish: IsoDate | null
  /** What each month from now to the target date would need. Null without a date or once the date has passed. */
  neededPerMonth: Cents | null
  state: 'done' | 'on time' | 'late' | 'stalled' | 'no date'
}

const monthsBetween = (from: IsoDate, to: IsoDate) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7))

export function goalOutlook(goal: Pick<Goal, 'target' | 'saved' | 'targetDate' | 'monthlyContribution'>, today: IsoDate): GoalOutlook {
  const remaining = Math.max(0, goal.target - goal.saved)
  const share = goal.target > 0 ? Math.min(1, Math.max(0, goal.saved / goal.target)) : 1
  if (!remaining) return { remaining, share, finish: null, neededPerMonth: null, state: 'done' }
  const dueThisMonth = goal.targetDate !== null && goal.targetDate >= today && monthsBetween(today, goal.targetDate) === 0
  const months = goal.monthlyContribution > 0 ? Math.ceil(remaining / goal.monthlyContribution) : null
  // Payments normally start next month, but a goal due this month can only be met by this month's.
  const finish = months === null ? null : addMonths(today, dueThisMonth && months === 1 ? 0 : months)
  const monthsLeft = dueThisMonth ? 1 : goal.targetDate ? monthsBetween(today, goal.targetDate) : 0
  const neededPerMonth = monthsLeft > 0 ? Math.ceil(remaining / monthsLeft) : null
  const state = finish === null ? 'stalled' : !goal.targetDate ? 'no date' : finish.slice(0, 7) <= goal.targetDate.slice(0, 7) ? 'on time' : 'late'
  return { remaining, share, finish, neededPerMonth, state }
}
