import { requireAllowedUser } from '../lib/access.js';
import { getScheduleView } from '../lib/schedule.js';

export default async function (_input, ctx) {
  await requireAllowedUser(ctx);
  return getScheduleView();
}
