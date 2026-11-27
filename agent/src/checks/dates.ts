import { DAY_MS, dayMs, outcome, reason, utcDayMs, type CheckContext, type CheckOutcome } from './types';

/** Receipt older than policy.dateWindowDays (measured against the submission date) is flagged. */
export function dateWindowCheck(ctx: CheckContext): CheckOutcome {
  const { date } = ctx.receipt;
  if (!date) {
    return outcome('date_window', 'fail', [
      reason('DATE_MISSING', 'warn', 'The receipt has no readable date, so the age window could not be checked.'),
    ]);
  }
  const ageDays = Math.floor((utcDayMs(ctx.submittedAt) - dayMs(date)) / DAY_MS);
  if (ageDays > ctx.policy.dateWindowDays) {
    return outcome('date_window', 'fail', [
      reason('DATE_TOO_OLD', 'warn', `Receipt dated ${date} is ${ageDays} days old; the club window is ${ctx.policy.dateWindowDays} days.`),
    ]);
  }
  return outcome('date_window', 'pass');
}

/** A receipt dated after today (one day of timezone slack) cannot be genuine. */
export function futureDateCheck(ctx: CheckContext): CheckOutcome {
  const { date } = ctx.receipt;
  if (!date) return outcome('future_date', 'skip');
  const daysAhead = Math.floor((dayMs(date) - utcDayMs(ctx.now)) / DAY_MS);
  if (daysAhead > 1) {
    return outcome('future_date', 'fail', [
      reason('DATE_IN_FUTURE', 'block', `Receipt is dated ${date}, ${daysAhead} days in the future.`),
    ]);
  }
  return outcome('future_date', 'pass');
}
