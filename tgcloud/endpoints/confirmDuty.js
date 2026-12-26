import { requireAllowedUser } from '../lib/access.js';
import { confirmDuty } from '../lib/schedule.js';

export default async function (input, ctx) {
  const { profile } = await requireAllowedUser(ctx);
  return { ...await confirmDuty(profile, input?.date), viewerId: profile.tgId };
}
