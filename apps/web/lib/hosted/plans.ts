export type Plan = 'free' | 'single' | 'team' | 'enterprise'

export interface PlanLimits {
  label: string
  maxEndpoints: number
  /** Days between scheduled rescans. */
  rescanEveryDays: number
}

/**
 * What each plan gets. The scheduler and the "add endpoint" check both read
 * this table, so changing a number here is the whole change.
 */
export const PLANS: Record<Plan, PlanLimits> = {
  free: { label: 'free', maxEndpoints: 0, rescanEveryDays: 0 },
  single: { label: 'single', maxEndpoints: 1, rescanEveryDays: 7 },
  team: { label: 'team', maxEndpoints: 10, rescanEveryDays: 1 },
  enterprise: { label: 'enterprise', maxEndpoints: 100, rescanEveryDays: 1 },
}

export function isPlan(v: unknown): v is Plan {
  return typeof v === 'string' && v in PLANS
}
