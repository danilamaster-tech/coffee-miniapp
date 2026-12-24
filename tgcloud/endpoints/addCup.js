import { requireAllowedUser } from '../lib/access.js';
import { addCup, getCoffeeStats } from '../lib/coffee.js';

export default async function (input, ctx) {
  const { profile, isAdmin } = await requireAllowedUser(ctx);
  await addCup(profile, input?.drink, Boolean(input?.withSyrup));
  return getCoffeeStats(profile, isAdmin);
}
