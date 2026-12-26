// Схема и миграции базы для обычного Node.js-сервера (Bothost / VPS).
// SQLite-файл лежит в DATA_DIR (на Bothost — /app/data).
import { getDatabase } from './sdk.js';

function tableColumns(db, table) {
  return new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((row) => row.name));
}

function ensureColumn(db, table, column, definition) {
  if (!tableColumns(db, table).has(column)) {
    db.exec(`ALTER TABLE "${table}" ADD COLUMN ${definition}`);
  }
}

export function migrateDatabase() {
  const db = getDatabase();

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tg_id INTEGER NOT NULL UNIQUE,
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      username TEXT,
      last_seen_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS periods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      closed_by_tg_id INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS cups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tg_id INTEGER NOT NULL,
      drink TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      period_id INTEGER,
      unit_cost REAL NOT NULL DEFAULT 0,
      with_syrup INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      unit TEXT NOT NULL,
      price_per_unit REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS recipe_items (
      drink TEXT NOT NULL,
      ingredient_id INTEGER NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (drink, ingredient_id)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS duty_queue (
      tg_id INTEGER PRIMARY KEY,
      position INTEGER NOT NULL UNIQUE,
      added_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS duty_completions (
      work_date TEXT PRIMARY KEY,
      performed_by INTEGER NOT NULL REFERENCES users(tg_id),
      confirmed_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS duty_assignments (
      work_date TEXT PRIMARY KEY,
      tg_id INTEGER NOT NULL,
      assigned_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS duty_notifications (
      work_date TEXT PRIMARY KEY,
      sent_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tg_id INTEGER,
      action TEXT NOT NULL,
      payload TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_cups_period_user_drink
      ON cups (period_id, tg_id, drink);
    CREATE INDEX IF NOT EXISTS idx_cups_tg_id ON cups (tg_id);
  `);

  // Старые базы (минимальная версия) не имеют этих колонок.
  ensureColumn(db, 'users', 'last_seen_at', 'last_seen_at INTEGER');
  ensureColumn(db, 'cups', 'period_id', 'period_id INTEGER');
  ensureColumn(db, 'cups', 'unit_cost', 'unit_cost REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'cups', 'with_syrup', 'with_syrup INTEGER NOT NULL DEFAULT 0');

  // Текущий отчётный период.
  let current = db
    .prepare('SELECT id FROM periods WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1')
    .get();
  if (!current) {
    const now = Math.floor(Date.now() / 1000);
    const info = db
      .prepare('INSERT INTO periods (started_at, created_at) VALUES (?, ?)')
      .run(now, now);
    current = { id: Number(info.lastInsertRowid) };
  }
  db.prepare('UPDATE cups SET period_id = ? WHERE period_id IS NULL').run(current.id);

  // Начальные ингредиенты и цены. INSERT OR IGNORE не перезаписывает
  // цены, изменённые администратором.
  const insertIngredient = db.prepare(
    'INSERT OR IGNORE INTO ingredients (code, name, unit, price_per_unit) VALUES (?, ?, ?, ?)'
  );
  insertIngredient.run('coffee', 'Кофе', 'кг', 1800);
  insertIngredient.run('milk', 'Молоко', 'л', 110);
  insertIngredient.run('syrup', 'Сироп', 'л', 500);

  const ingredientRows = db.prepare('SELECT id, code FROM ingredients').all();
  const ingredientId = Object.fromEntries(ingredientRows.map((row) => [row.code, row.id]));

  const insertRecipe = db.prepare(
    'INSERT OR IGNORE INTO recipe_items (drink, ingredient_id, amount) VALUES (?, ?, ?)'
  );
  if (ingredientId.coffee && ingredientId.milk) {
    insertRecipe.run('espresso', ingredientId.coffee, 12);
    insertRecipe.run('americano', ingredientId.coffee, 12);
    insertRecipe.run('latte', ingredientId.coffee, 12);
    insertRecipe.run('latte', ingredientId.milk, 250);
    insertRecipe.run('cappuccino', ingredientId.coffee, 12);
    insertRecipe.run('cappuccino', ingredientId.milk, 200);
  }

  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('syrup_grams', '15')").run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('duty_notify_time', '15:45')").run();
}
