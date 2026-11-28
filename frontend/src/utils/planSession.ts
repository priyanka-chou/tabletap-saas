// Frontend-only helper for persisting the selected pricing plan
// through the signup → OTP → login flow into the checkout page.
// No backend involved.

const PLAN_KEY = "tabletap.plan";

export type PlanName = "BASIC" | "PRO";

export const isValidPlan = (value: unknown): value is PlanName =>
  value === "BASIC" || value === "PRO";

export const saveSelectedPlan = (plan: PlanName) => {
  sessionStorage.setItem(PLAN_KEY, plan);
};

export const loadSelectedPlan = (): PlanName | null => {
  const raw = sessionStorage.getItem(PLAN_KEY);
  return isValidPlan(raw) ? raw : null;
};

export const clearSelectedPlan = () => {
  sessionStorage.removeItem(PLAN_KEY);
};
