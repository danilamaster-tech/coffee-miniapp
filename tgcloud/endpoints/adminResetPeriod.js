import { requireAdmin } from '../lib/access.js';
import { getCoffeeStats, resetPeriod } from '../lib/coffee.js';

export default async function (input, ctx) {
  const { profile } = await requireAdmin(ctx);
  const result = await resetPeriod(profile, input?.confirm);
  return {
    ...result,
    stats: await getCoffeeStats(profile, true),
  };
}
