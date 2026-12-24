import { requireAdmin } from '../lib/access.js';
import { getAdminCosts, updateCosts } from '../lib/coffee.js';

export default async function (input, ctx) {
  const { profile } = await requireAdmin(ctx);
  await updateCosts(profile, input);
  return getAdminCosts();
}
