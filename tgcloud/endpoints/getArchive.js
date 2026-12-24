import { requireAllowedUser } from '../lib/access.js';
import { getArchiveStats } from '../lib/coffee.js';

export default async function (input, ctx) {
  const { profile } = await requireAllowedUser(ctx);
  return getArchiveStats(profile, input?.periodId);
}
