export type SqlParameters = unknown[] | Record<string, unknown>;
export type QueryInput = string | number;

export interface TransactionStatement {
  query: QueryInput;
  values?: SqlParameters;
  parameters?: SqlParameters;
}

export type TransactionInput =
  Array<string | number | [string | number, SqlParameters] | TransactionStatement>;

export interface NormalizedStatement {
  query: string;
  values: SqlParameters;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function placeholderCount(query: string): number {
  return query.match(/\?(?!\?)/g)?.length ?? 0;
}

function normalizeRecord(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, value === undefined ? null : value]));
}

export function normalizeParameters(query: string, input?: unknown): SqlParameters {
  const count = placeholderCount(query);
  if (input === undefined || input === null) input = [];
  if (Array.isArray(input)) {
    if (input.length > count) {
      throw new TypeError(`Expected ${count} parameters, but received ${input.length}.`);
    }
    const values = input.map((value) => value === undefined ? null : value);
    while (values.length < count) values.push(null);
    return values;
  }
  if (!isPlainRecord(input)) {
    throw new TypeError(`SQL parameters must be an array or a plain object, received ${typeof input}.`);
  }

  const keys = Object.keys(input);
  if (keys.length > 0 && keys.every((key) => /^\d+$/.test(key)) && /\?(?!\?)/.test(query)) {
    const values = Array.from({ length: placeholderCount(query) }, (_, index) => input[String(index + 1)] ?? null);
    return values;
  }

  return normalizeRecord(input);
}

export function resolveQuery(query: unknown, store: ReadonlyMap<number, string>): string {
  if (typeof query === 'number') {
    if (!Number.isSafeInteger(query) || query < 0 || !store.has(query)) {
      throw new TypeError('First argument received invalid query store reference.');
    }
    return store.get(query)!;
  }
  if (typeof query !== 'string' || query.trim() === '') {
    throw new TypeError(`First argument expected a non-empty SQL string, received ${typeof query}.`);
  }
  return query;
}

export function normalizeStatement(
  query: unknown,
  values: unknown,
  store: ReadonlyMap<number, string>,
): NormalizedStatement {
  const sql = resolveQuery(query, store);
  return { query: sql, values: normalizeParameters(sql, values) };
}

export function normalizeBatch(query: string, input: unknown): SqlParameters[] {
  if (!Array.isArray(input)) return [normalizeParameters(query, input)];
  if (input.length > 0 && (Array.isArray(input[0]) || isPlainRecord(input[0]))) {
    return input.map((values) => normalizeParameters(query, values));
  }
  return [normalizeParameters(query, input)];
}

export function normalizeTransaction(
  input: unknown,
  sharedValues: unknown,
  store: ReadonlyMap<number, string>,
): NormalizedStatement[] {
  if (!Array.isArray(input)) throw new TypeError('Transaction queries must be an array.');

  return input.map((item, index) => {
    let query: unknown;
    let values = sharedValues;
    if (typeof item === 'string' || typeof item === 'number') {
      query = item;
    } else if (Array.isArray(item)) {
      if (item.length !== 2) throw new TypeError(`Transaction item ${index + 1} must be [query, parameters].`);
      [query, values] = item;
    } else if (isPlainRecord(item)) {
      query = item.query;
      values = item.values ?? item.parameters ?? sharedValues;
    } else {
      throw new TypeError(`Transaction item ${index + 1} must be a SQL string, tuple, or query object.`);
    }
    return normalizeStatement(query, values, store);
  });
}
