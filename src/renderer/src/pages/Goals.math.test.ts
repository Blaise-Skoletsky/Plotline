import { describe, expect, it } from 'vitest'
import { goalOutlook } from './Goals.math'

const goal = { target: 1_000_000, saved: 400_000, targetDate: '2027-06-15', monthlyContribution: 100_000 }

describe('goalOutlook', () => {
  it('projects the finish month and what the date needs', () => {
    expect(goalOutlook(goal, '2026-12-21')).toEqual({ remaining: 600_000, share: 0.4, finish: '2027-06-01', neededPerMonth: 100_000, state: 'on time' })
  })
  it('is late when the contribution is too small', () => {
    expect(goalOutlook({ ...goal, monthlyContribution: 50_000 }, '2026-12-21')).toMatchObject({ finish: '2027-12-01', state: 'late' })
  })
  it('has no finish date when nothing goes in', () => {
    expect(goalOutlook({ ...goal, monthlyContribution: 0 }, '2026-12-21')).toMatchObject({ finish: null, neededPerMonth: 100_000, state: 'stalled' })
  })
  it('still counts a date later this month as ahead', () => {
    const soon = { ...goal, saved: 950_000, targetDate: '2026-12-31' }
    expect(goalOutlook(soon, '2026-12-21')).toMatchObject({ neededPerMonth: 50_000, finish: '2026-12-01', state: 'on time' })
    expect(goalOutlook({ ...soon, saved: 500_000 }, '2026-12-21')).toMatchObject({ neededPerMonth: 500_000, state: 'late' })
    expect(goalOutlook({ ...soon, targetDate: '2026-12-20' }, '2026-12-21')).toMatchObject({ neededPerMonth: null, state: 'late' })
  })
  it('is done once the target is met', () => {
    expect(goalOutlook({ ...goal, saved: 1_200_000 }, '2026-12-21')).toMatchObject({ remaining: 0, share: 1, state: 'done' })
  })
})
