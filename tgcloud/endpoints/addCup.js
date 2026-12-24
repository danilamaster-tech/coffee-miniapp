import { addCup, getCoffeeStats, requireTelegramUser } from '../lib/coffee.js';

export default async function (input, ctx) {
  const profile = requireTelegramUser(ctx);
  await addCup(profile, input?.drink);
  return getCoffeeStats(profile);
}
