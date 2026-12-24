import { requireAllowedUser } from '../lib/access.js';
import { listArchives } from '../lib/coffee.js';

export default async function (_input, ctx) {
  await requireAllowedUser(ctx);
  return { archives: await listArchives() };
}
