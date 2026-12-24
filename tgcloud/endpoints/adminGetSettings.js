import { requireAdmin } from '../lib/access.js';
import { getAdminCosts } from '../lib/coffee.js';
import { getAllUsers, getScheduleView } from '../lib/schedule.js';

export default async function (_input, ctx) {
  await requireAdmin(ctx);
  const [costs, schedule, users] = await Promise.all([
    getAdminCosts(),
    getScheduleView(),
    getAllUsers(),
  ]);
  return { costs, schedule, users };
}
