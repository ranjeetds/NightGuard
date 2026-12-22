// Billing contracts use UTC calendar days.
export function billingDay(iso) {
  return new Date(iso).getDate();
}
