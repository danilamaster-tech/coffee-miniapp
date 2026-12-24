import { requireAllowedUser } from '../lib/access.js';
import { getCoffeeStats } from '../lib/coffee.js';

export default async function (_input, ctx) {
  const { profile, isAdmin } = await requireAllowedUser(ctx);
  return getCoffeeStats(profile, isAdmin);
}
