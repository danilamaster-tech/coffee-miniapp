import { getCoffeeStats, requireTelegramUser } from '../lib/coffee.js';

export default async function (_input, ctx) {
  const profile = requireTelegramUser(ctx);
  return getCoffeeStats(profile);
}
