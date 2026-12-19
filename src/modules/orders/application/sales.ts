import type { Clock } from '../../../shared/kernel/index.js';
import { SOLD_STATUSES } from '../domain/order.js';
import type { OrderRepository } from '../domain/repositories.js';

const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// Midnight in Lagos at the start of today, this week (from Monday) and this month.
function periodStarts(now: Date) {
  const local = new Date(now.getTime() + LAGOS_OFFSET_MS);
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - LAGOS_OFFSET_MS;
  const sinceMonday = (local.getUTCDay() + 6) % 7;
  return {
    today: new Date(today),
    week: new Date(today - sinceMonday * DAY_MS),
    month: new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - LAGOS_OFFSET_MS),
  };
}

// The vendor's sales screen: money from paid orders today, this week and this month, and orders completed
// this month.
export async function salesSummary(orders: OrderRepository, clock: Clock, vendorId: string) {
  const starts = periodStarts(clock.now());
  const [today, week, month, completed] = await Promise.all([
    orders.sales(vendorId, SOLD_STATUSES, starts.today),
    orders.sales(vendorId, SOLD_STATUSES, starts.week),
    orders.sales(vendorId, SOLD_STATUSES, starts.month),
    orders.sales(vendorId, ['completed'], starts.month),
  ]);
  return {
    todayKobo: today.totalKobo,
    weekKobo: week.totalKobo,
    monthKobo: month.totalKobo,
    ordersThisMonth: month.orders,
    completedThisMonth: completed.orders,
  };
}
