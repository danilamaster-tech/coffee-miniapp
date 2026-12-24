import { requireAdmin } from '../lib/access.js';
import { getScheduleView, updateQueue } from '../lib/schedule.js';

export default async function (input, ctx) {
  const { profile } = await requireAdmin(ctx);
  await updateQueue(profile, input?.orderedUserIds);
  return getScheduleView();
}
