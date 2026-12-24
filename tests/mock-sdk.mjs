// Тестовый двойник SDK Telegram Serverless.
// Реализует только то, что использует приложение: схему таблиц,
// параметризованные SQL-запросы и api.sendMessage. Хранилище — настоящий
// SQLite из node:sqlite, поэтому можно проверить сохранение на диск.
import { DatabaseSync } from 'node:sqlite';

function quoteIdentifier(name) {
  return `"${String(name).replaceAll('"', '""')}"`;
}

function sqlLiteral(value) {
  if (value === null) return 'NULL';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return `'${String(value).replaceAll("'", "''")}'`;
}

function makeColumn(sqlType, name, options = {}) {
  const column = {
    __column: true,
    sqlType,
    sqlName: name,
    mode: options.mode,
    isPk: false,
    autoIncrement: false,
    isNotNull: false,
    isUnique: false,
    defaultSql: null,
  };

  const builder = {
    __column: true,
    column,
    primaryKey(pkOptions = {}) {
      column.isPk = true;
      column.autoIncrement = Boolean(pkOptions.autoIncrement);
      return builder;
    },
    notNull() {
      column.isNotNull = true;
      return builder;
    },
    unique() {
      column.isUnique = true;
      return builder;
    },
    default(value) {
      column.defaultSql = value && value.__sqlTemplate ? value.text : sqlLiteral(value);
      return builder;
    },
    generatedAlwaysAs() {
      return builder;
    },
    deprecated() {
      return builder;
    },
    constraint() {
      return builder;
    },
  };

  return builder;
}

export function integer(name, options) {
  return makeColumn('INTEGER', name, options);
}

export function text(name, options) {
  return makeColumn('TEXT', name, options);
}

export function real(name, options) {
  return makeColumn('REAL', name, options);
}

export function boolean(name, options) {
  return makeColumn('INTEGER', name, { ...options, mode: 'boolean' });
}

export function json(name, options) {
  return makeColumn('TEXT', name, { ...options, mode: 'json' });
}

export function blob(name, options) {
  return makeColumn('BLOB', name, options);
}

export function sql(strings, ...values) {
  let text = strings[0] ?? '';
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (value && value.__sqlTemplate) text += value.text;
    else if (value && value.__columnRef) text += quoteIdentifier(value.sqlName);
    else text += `:p${i + 1}`;
    text += strings[i + 1] ?? '';
  }
  return { __sqlTemplate: true, text };
}

sql.raw = (text) => ({ __sqlTemplate: true, text });

function makeIndex(name, kind) {
  const index = {
    __index: true,
    sqlName: name,
    kind,
    columns: [],
  };

  const builder = {
    __index: true,
    index,
    on(...columns) {
      index.columns = columns;
      return builder;
    },
    where() {
      return builder;
    },
  };

  return builder;
}

export function index(name) {
  return makeIndex(name, 'index');
}

export function unique(name) {
  return makeIndex(name, 'unique');
}

export function table(name, columns, declareIndexes) {
  const descriptor = {
    __table: true,
    sqlName: name,
    columns: {},
    indexes: [],
  };

  for (const [key, columnBuilder] of Object.entries(columns)) {
    if (!columnBuilder || !columnBuilder.__column) {
      throw new TypeError(`Колонка "${key}" таблицы "${name}" должна быть создана через sdk/db`);
    }
    const column = columnBuilder.column;
    descriptor.columns[key] = column;
    descriptor[key] = { __columnRef: true, sqlName: column.sqlName ?? key };
  }

  if (typeof declareIndexes === 'function') {
    const declared = declareIndexes(descriptor) ?? {};
    for (const entry of Object.values(declared)) {
      if (entry && entry.__index) descriptor.indexes.push(entry.index);
    }
  }

  return descriptor;
}

export class EndpointError extends Error {
  constructor(description, parameters) {
    if (typeof description !== 'string') {
      throw new TypeError('EndpointError: description должен быть строкой');
    }
    if (
      parameters !== undefined &&
      (parameters === null || typeof parameters !== 'object' || Array.isArray(parameters))
    ) {
      throw new TypeError('EndpointError: parameters должен быть объектом');
    }
    super(description);
    this.name = 'EndpointError';
    this.description = description;
    this.parameters = parameters ?? {};
  }
}

let nativeDb = null;

function requireDb() {
  if (!nativeDb) throw new Error('Тестовая база данных не открыта');
  return nativeDb;
}

export function __openDb(file) {
  if (nativeDb) nativeDb.close();
  nativeDb = new DatabaseSync(file);
}

export function __closeDb() {
  if (nativeDb) nativeDb.close();
  nativeDb = null;
}

export function __getDb() {
  return requireDb();
}

function columnSql(column) {
  let ddl = `${quoteIdentifier(column.sqlName)} ${column.sqlType}`;
  if (column.isPk) {
    ddl += ' PRIMARY KEY';
    if (column.autoIncrement) ddl += ' AUTOINCREMENT';
  } else if (column.isNotNull) {
    ddl += ' NOT NULL';
  }
  if (column.isUnique) ddl += ' UNIQUE';
  if (column.defaultSql !== null) ddl += ` DEFAULT ${column.defaultSql}`;
  return ddl;
}

// Создаёт таблицы и индексы по тем же описаниям, что экспортирует schema.js.
export function __applySchema(schemaModule) {
  const db = requireDb();
  const tables = Object.values(schemaModule).filter((value) => value?.__table);

  for (const descriptor of [...tables].reverse()) {
    db.exec(`DROP TABLE IF EXISTS ${quoteIdentifier(descriptor.sqlName)}`);
  }

  for (const descriptor of tables) {
    const columns = Object.values(descriptor.columns).map(columnSql).join(', ');
    db.exec(`CREATE TABLE ${quoteIdentifier(descriptor.sqlName)} (${columns})`);
  }

  for (const descriptor of tables) {
    for (const index of descriptor.indexes) {
      if (!index.columns.length) continue;
      const columns = index.columns
        .map((column) => quoteIdentifier(column.sqlName ?? column))
        .join(', ');
      const uniqueSql = index.kind === 'unique' ? 'UNIQUE ' : '';
      db.exec(
        `CREATE ${uniqueSql}INDEX ${quoteIdentifier(index.sqlName)} ON ${quoteIdentifier(
          descriptor.sqlName
        )} (${columns})`
      );
    }
  }
}

function normalizeParams(params) {
  if (params === undefined) return {};
  if (params === null || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('Параметры SQL-запроса должны быть объектом');
  }
  return params;
}

function requireSqlString(query) {
  if (typeof query !== 'string') {
    throw new TypeError('Тестовый SDK принимает SQL-строку и объект параметров');
  }
}

export const db = {
  async run(query, params) {
    requireSqlString(query);
    const info = requireDb().prepare(query).run(normalizeParams(params));
    return {
      rowsAffected: Number(info.changes),
      lastInsertRowid: Number(info.lastInsertRowid),
      rows: [],
    };
  },
  async all(query, params) {
    requireSqlString(query);
    return requireDb().prepare(query).all(normalizeParams(params));
  },
  async get(query, params) {
    requireSqlString(query);
    return requireDb().prepare(query).get(normalizeParams(params)) ?? null;
  },
  async values(query, params) {
    requireSqlString(query);
    return requireDb()
      .prepare(query)
      .all(normalizeParams(params))
      .map((row) => Object.values(row));
  },
};

const apiCalls = [];

export const api = {
  async sendMessage(params) {
    apiCalls.push({ method: 'sendMessage', params });
    return {
      message_id: apiCalls.length,
      date: Math.floor(Date.now() / 1000),
      chat: { id: params.chat_id, type: 'private' },
      text: params.text,
    };
  },
};

export function __apiCalls() {
  return apiCalls;
}

export function __resetApiCalls() {
  apiCalls.length = 0;
}
