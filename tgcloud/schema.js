import { table, integer, text, index, sql } from 'sdk/db';

// Профили сотрудников. Имя и username обновляются из проверенных данных
// Telegram при каждом открытии приложения или нажатии на напиток.
export const users = table('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  tgId: integer('tg_id').notNull().unique(),
  firstName: text('first_name').notNull().default(''),
  lastName: text('last_name').notNull().default(''),
  username: text('username'),
});

// Каждая строка — одна выпитая чашка. Счётчики считаются по этим записям,
// поэтому история и общая статистика всегда согласованы.
export const cups = table(
  'cups',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tgId: integer('tg_id').notNull(),
    drink: text('drink').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => ({
    byUser: index('idx_cups_tg_id').on(t.tgId),
    byDrink: index('idx_cups_drink').on(t.drink),
  })
);
