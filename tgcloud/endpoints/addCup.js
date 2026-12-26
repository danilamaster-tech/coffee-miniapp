import { requireAllowedUser } from '../lib/access.js';
import { addCup, getCoffeeStats } from '../lib/coffee.js';

export default async function (input, ctx) {
  const { profile, isAdmin } = await requireAllowedUser(ctx);
  await addCup(profile, input?.drink, Boolean(input?.withSyrup), input?.quantity ?? 1);
  return getCoffeeStats(profile, isAdmin);
}
