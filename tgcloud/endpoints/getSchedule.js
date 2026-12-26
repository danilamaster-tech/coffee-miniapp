import { requireAllowedUser } from '../lib/access.js';
import { getScheduleView } from '../lib/schedule.js';

export default async function (_input, ctx) {
  const { profile } = await requireAllowedUser(ctx);
  return { ...await getScheduleView(), viewerId: profile.tgId };
}
