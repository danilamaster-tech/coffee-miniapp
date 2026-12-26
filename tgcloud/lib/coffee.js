import { db, EndpointError } from 'sdk';
import { DRINKS, isDrink } from './drinks.js';
import { saveUser, displayName } from './user.js';
import { dateStringFromUnix } from './time.js';
import { writeAudit } from './audit.js';
import { getSetting, setSetting } from './access.js';

const SYRUP_CODE = 'syrup';

export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function emptyDrinkMap() {
  return Object.fromEntries(DRINKS.map((drink) => [drink.id, 0]));
}

async function getCurrentPeriodRow() {
  let row = await db.get(
    'SELECT * FROM periods WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1'
  );
  if (!row) {
    const now = Math.floor(Date.now() / 1000);
    const info = await db.run(
      'INSERT INTO periods (started_at, created_at) VALUES (:now, :now)',
      { ':now': now }
    );
    row = await db.get('SELECT * FROM periods WHERE id = :id', {
      ':id': info.lastInsertRowid,
    });
  }
  return row;
}

function periodInfo(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    startedAt: Number(row.started_at),
    startedDate: dateStringFromUnix(row.started_at),
    endedAt: row.ended_at ? Number(row.ended_at) : null,
    endedDate: row.ended_at ? dateStringFromUnix(row.ended_at) : null,
  };
}

async function loadCostData() {
  const ingredients = (await db.all('SELECT * FROM ingredients ORDER BY id')).map((row) => ({
    id: Number(row.id),
    code: row.code,
    name: row.name,
    unit: row.unit,
    pricePerUnit: Number(row.price_per_unit),
  }));
  const ingredientByCode = Object.fromEntries(ingredients.map((item) => [item.code, item]));

  const syrupGramsRaw = Number(await getSetting('syrup_grams'));
  const syrupGrams = Number.isFinite(syrupGramsRaw) && syrupGramsRaw > 0 ? syrupGramsRaw : 15;

  const recipeRows = await db.all(
    `SELECT r.drink, r.amount, i.code
     FROM recipe_items r
     JOIN ingredients i ON i.id = r.ingredient_id`
  );
  const recipeAmounts = {};
  for (const drink of DRINKS) recipeAmounts[drink.id] = {};
  for (const row of recipeRows) {
    if (!recipeAmounts[row.drink]) continue;
    recipeAmounts[row.drink][row.code] = Number(row.amount);
  }

  const recipeIngredients = ingredients.filter((item) => item.code !== SYRUP_CODE);
  const recipes = {};
  for (const drink of DRINKS) {
    recipes[drink.id] = {};
    for (const ingredient of recipeIngredients) {
      recipes[drink.id][ingredient.code] = recipeAmounts[drink.id]?.[ingredient.code] ?? 0;
    }
  }

  const syrupIngredient = ingredientByCode[SYRUP_CODE] || null;
  const syrupCost = syrupIngredient
    ? roundMoney((syrupGrams / 1000) * syrupIngredient.pricePerUnit)
    : 0;

  const costByDrink = {};
  for (const drink of DRINKS) {
    let total = 0;
    for (const [code, amount] of Object.entries(recipeAmounts[drink.id] || {})) {
      const ingredient = ingredientByCode[code];
      if (!ingredient || !amount) continue;
      total += (Number(amount) / 1000) * ingredient.pricePerUnit;
    }
    costByDrink[drink.id] = roundMoney(total);
  }

  return {
    ingredients,
    ingredientByCode,
    recipes,
    recipeAmounts,
    syrupGrams,
    syrupCost,
    costByDrink,
    prices: Object.fromEntries(ingredients.map((item) => [item.code, item.pricePerUnit])),
  };
}

async function getDrinkCatalog(costData) {
  const data = costData || (await loadCostData());
  return {
    drinks: DRINKS.map((drink) => ({
      id: drink.id,
      title: drink.title,
      cost: data.costByDrink[drink.id] ?? 0,
      costWithSyrup: roundMoney((data.costByDrink[drink.id] ?? 0) + data.syrupCost),
    })),
    syrup: {
      grams: data.syrupGrams,
      pricePerLiter: data.prices[SYRUP_CODE] ?? 0,
      cost: data.syrupCost,
    },
  };
}

export async function addCup(profile, drink, withSyrup = false, quantity = 1) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    throw new EndpointError('Количество должно быть от 1 до 100', { code: 'INVALID_QUANTITY' });
  }
  if (!isDrink(drink)) {
    throw new EndpointError('Неизвестный напиток', { code: 'INVALID_DRINK' });
  }
  await saveUser(profile);
  const costData = await loadCostData();
  const baseCost = costData.costByDrink[drink] ?? 0;
  const useSyrup = Boolean(withSyrup) && Boolean(costData.ingredientByCode[SYRUP_CODE]);
  const unitCost = roundMoney(baseCost + (useSyrup ? costData.syrupCost : 0));
  const period = await getCurrentPeriodRow();

  await db.run(
    `INSERT INTO cups (tg_id, drink, period_id, unit_cost, with_syrup)
     WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < :quantity)
     SELECT :tgId, :drink, :periodId, :unitCost, :withSyrup FROM numbers`,
    {
      ':tgId': profile.tgId,
      ':quantity': quantity,
      ':drink': drink,
      ':periodId': Number(period.id),
      ':unitCost': unitCost,
      ':withSyrup': useSyrup ? 1 : 0,
    }
  );
}

async function buildPeriodStats(period, meProfile, isAdmin) {
  const userRows = await db.all(
    'SELECT tg_id, first_name, last_name, username FROM users ORDER BY id ASC'
  );
  const countRows = await db.all(
    `SELECT tg_id, drink, COUNT(*) AS cups, COALESCE(SUM(unit_cost), 0) AS cost
     FROM cups
     WHERE period_id = :periodId
     GROUP BY tg_id, drink`,
    { ':periodId': Number(period.id) }
  );

  const users = userRows.map((row) => ({
    tgId: Number(row.tg_id),
    name: displayName(row),
    username: row.username || null,
    total: 0,
    cost: 0,
    byDrink: emptyDrinkMap(),
    costByDrink: emptyDrinkMap(),
    isMe: Boolean(meProfile && Number(row.tg_id) === meProfile.tgId),
  }));
  const byTgId = new Map(users.map((user) => [user.tgId, user]));

  const totalsByDrink = emptyDrinkMap();
  const costByDrink = emptyDrinkMap();
  let totalCups = 0;
  let totalCost = 0;

  for (const row of countRows) {
    const entry = byTgId.get(Number(row.tg_id));
    if (!entry) continue;
    const drink = row.drink;
    if (!Object.prototype.hasOwnProperty.call(entry.byDrink, drink)) continue;
    const cups = Number(row.cups) || 0;
    const cost = roundMoney(row.cost);
    entry.byDrink[drink] = cups;
    entry.costByDrink[drink] = cost;
    entry.total += cups;
    entry.cost = roundMoney(entry.cost + cost);
    totalsByDrink[drink] += cups;
    costByDrink[drink] = roundMoney(costByDrink[drink] + cost);
    totalCups += cups;
    totalCost = roundMoney(totalCost + cost);
  }

  users.sort(
    (a, b) =>
      b.total - a.total ||
      a.name.localeCompare(b.name, 'ru') ||
      a.tgId - b.tgId
  );

  let me = users.find((user) => user.isMe) || null;
  if (me) me.isAdmin = Boolean(isAdmin);

  return {
    period: periodInfo(period),
    me,
    users,
    totalCups,
    totalCost,
    totalsByDrink,
    costByDrink,
  };
}

export async function listArchives() {
  const rows = await db.all(
    `SELECT p.id, p.started_at, p.ended_at,
            COUNT(c.id) AS cups,
            COALESCE(SUM(c.unit_cost), 0) AS cost
     FROM periods p
     LEFT JOIN cups c ON c.period_id = p.id
     WHERE p.ended_at IS NOT NULL
     GROUP BY p.id
     ORDER BY p.ended_at DESC, p.id DESC`
  );
  return rows.map((row) => ({
    id: Number(row.id),
    startedAt: Number(row.started_at),
    endedAt: Number(row.ended_at),
    startedDate: dateStringFromUnix(row.started_at),
    endedDate: dateStringFromUnix(row.ended_at),
    totalCups: Number(row.cups) || 0,
    totalCost: roundMoney(row.cost),
  }));
}

export async function getCoffeeStats(profile, isAdmin) {
  await saveUser(profile);
  const period = await getCurrentPeriodRow();
  const costData = await loadCostData();
  const catalog = await getDrinkCatalog(costData);
  const stats = await buildPeriodStats(period, profile, isAdmin);
  return {
    ...stats,
    drinks: catalog.drinks,
    syrup: catalog.syrup,
    archives: await listArchives(),
  };
}

export async function getArchiveStats(profile, periodId) {
  const id = Number(periodId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new EndpointError('Неверный номер периода', { code: 'INVALID_PERIOD' });
  }
  const period = await db.get('SELECT * FROM periods WHERE id = :id', { ':id': id });
  if (!period || !period.ended_at) {
    throw new EndpointError('Архивный период не найден', { code: 'ARCHIVE_NOT_FOUND' });
  }
  const stats = await buildPeriodStats(period, profile, false);
  const costData = await loadCostData();
  const catalog = await getDrinkCatalog(costData);
  return {
    ...stats,
    drinks: catalog.drinks,
    syrup: catalog.syrup,
    archive: periodInfo(period),
  };
}

export async function getAdminCosts() {
  const costData = await loadCostData();
  const period = await getCurrentPeriodRow();
  return {
    ingredients: costData.ingredients,
    prices: costData.prices,
    recipes: costData.recipes,
    syrupGrams: costData.syrupGrams,
    syrupCost: costData.syrupCost,
    costByDrink: costData.costByDrink,
    period: periodInfo(period),
  };
}

function parseAmount(value, field, { allowZero = true } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) {
    throw new EndpointError(`Некорректное значение: ${field}`, {
      code: 'INVALID_INPUT',
      field,
    });
  }
  return n;
}

export async function updateCosts(profile, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new EndpointError('Ожидался объект настроек', { code: 'INVALID_INPUT' });
  }
  const current = await loadCostData();
  const ingredientByCode = current.ingredientByCode;
  const nextPrices = { ...current.prices };
  const nextRecipes = {};
  for (const drink of DRINKS) {
    nextRecipes[drink.id] = { ...(current.recipes[drink.id] || {}) };
  }
  let nextSyrupGrams = current.syrupGrams;

  if (input.prices !== undefined) {
    if (!input.prices || typeof input.prices !== 'object' || Array.isArray(input.prices)) {
      throw new EndpointError('Поле prices должно быть объектом', { code: 'INVALID_INPUT' });
    }
    for (const [code, value] of Object.entries(input.prices)) {
      if (!ingredientByCode[code]) {
        throw new EndpointError(`Неизвестный ингредиент: ${code}`, { code: 'INVALID_INPUT' });
      }
      nextPrices[code] = parseAmount(value, `prices.${code}`);
    }
  }

  if (input.recipes !== undefined) {
    if (!input.recipes || typeof input.recipes !== 'object' || Array.isArray(input.recipes)) {
      throw new EndpointError('Поле recipes должно быть объектом', { code: 'INVALID_INPUT' });
    }
    for (const [drink, recipe] of Object.entries(input.recipes)) {
      if (!isDrink(drink)) {
        throw new EndpointError(`Неизвестный напиток: ${drink}`, { code: 'INVALID_INPUT' });
      }
      if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) {
        throw new EndpointError(`Рецепт ${drink} должен быть объектом`, { code: 'INVALID_INPUT' });
      }
      for (const [code, value] of Object.entries(recipe)) {
        if (code === SYRUP_CODE) continue;
        if (!ingredientByCode[code]) {
          throw new EndpointError(`Неизвестный ингредиент: ${code}`, { code: 'INVALID_INPUT' });
        }
        nextRecipes[drink][code] = parseAmount(value, `recipes.${drink}.${code}`);
      }
    }
  }

  if (input.syrupGrams !== undefined) {
    nextSyrupGrams = parseAmount(input.syrupGrams, 'syrupGrams', { allowZero: false });
  }

  await db.run('BEGIN IMMEDIATE');
  try {
    for (const ingredient of current.ingredients) {
      await db.run(
        'UPDATE ingredients SET price_per_unit = :price WHERE code = :code',
        { ':price': nextPrices[ingredient.code], ':code': ingredient.code }
      );
    }
    for (const drink of DRINKS) {
      await db.run('DELETE FROM recipe_items WHERE drink = :drink', { ':drink': drink.id });
      for (const [code, amount] of Object.entries(nextRecipes[drink.id])) {
        if (!amount) continue;
        const ingredient = ingredientByCode[code];
        if (!ingredient) continue;
        await db.run(
          `INSERT INTO recipe_items (drink, ingredient_id, amount)
           VALUES (:drink, :ingredientId, :amount)`,
          { ':drink': drink.id, ':ingredientId': ingredient.id, ':amount': amount }
        );
      }
    }
    await setSetting('syrup_grams', String(nextSyrupGrams));
    await writeAudit(profile.tgId, 'update_costs', {
      prices: nextPrices,
      recipes: nextRecipes,
      syrupGrams: nextSyrupGrams,
    });
    await db.run('COMMIT');
  } catch (error) {
    try {
      await db.run('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw error;
  }

  return getAdminCosts();
}

export async function resetPeriod(profile, confirm) {
  if (confirm !== true) {
    throw new EndpointError(
      'Сброс периода требует подтверждения. Текущий период будет перенесён в архив.',
      { code: 'CONFIRM_REQUIRED' }
    );
  }

  const now = Math.floor(Date.now() / 1000);
  await db.run('BEGIN IMMEDIATE');
  try {
    const current = await db.get(
      'SELECT * FROM periods WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1'
    );
    if (!current) {
      throw new EndpointError('Текущий период не найден', { code: 'NO_CURRENT_PERIOD' });
    }
    const update = await db.run(
      `UPDATE periods
       SET ended_at = :now, closed_by_tg_id = :tgId
       WHERE id = :id AND ended_at IS NULL`,
      { ':now': now, ':tgId': profile.tgId, ':id': current.id }
    );
    if (!update.rowsAffected) {
      throw new EndpointError('Период уже был закрыт', { code: 'PERIOD_ALREADY_CLOSED' });
    }
    const inserted = await db.run(
      'INSERT INTO periods (started_at, created_at) VALUES (:now, :now)',
      { ':now': now }
    );
    await writeAudit(profile.tgId, 'reset_period', {
      closedPeriodId: Number(current.id),
      newPeriodId: inserted.lastInsertRowid,
    });
    await db.run('COMMIT');
    return {
      closedPeriodId: Number(current.id),
      newPeriodId: Number(inserted.lastInsertRowid),
      closedAt: now,
    };
  } catch (error) {
    try {
      await db.run('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw error;
  }
}
