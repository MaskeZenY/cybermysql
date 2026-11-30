export interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  connectionLimit: number;
  queueLimit: number;
  charset: string;
  connectTimeout: number;
  enableKeepAlive: boolean;
  multipleStatements: boolean;
  timezone: string;
  dateStrings: boolean;
  supportBigNumbers: boolean;
  bigNumberStrings: boolean;
  decimalNumbers: boolean;
  slowQueryWarningMs: number;
  ssl: boolean | DatabaseSslConfig;
}

export interface DatabaseSslConfig {
  ca?: string;
  cert?: string;
  key?: string;
  rejectUnauthorized?: boolean;
  minVersion?: 'TLSv1.2' | 'TLSv1.3';
}

const defaults: DatabaseConfig = {
  host: '127.0.0.1',
  port: 3306,
  user: 'cybermysql',
  password: '',
  database: 'cybermysql',
  connectionLimit: 10,
  queueLimit: 1000,
  charset: 'utf8mb4',
  connectTimeout: 10000,
  enableKeepAlive: true,
  multipleStatements: false,
  timezone: 'local',
  dateStrings: false,
  supportBigNumbers: true,
  bigNumberStrings: false,
  decimalNumbers: false,
  slowQueryWarningMs: 200,
  ssl: false,
};

const allowedKeys = new Set([...Object.keys(defaults), 'connectionString']);

function parseBoolean(name: string, value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error(`config.json: ${name} must be a boolean.`);
  return value;
}

function parseInteger(name: string, value: unknown, minimum: number): number {
  if (!Number.isInteger(value) || (value as number) < minimum) {
    throw new Error(`config.json: ${name} must be an integer greater than or equal to ${minimum}.`);
  }
  return value as number;
}

function parseConnectionString(value: unknown): Partial<DatabaseConfig> {
  if (value === undefined) return {};
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error('config.json: connectionString must be a non-empty MySQL URL.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    throw new Error(`config.json: invalid connectionString (${(error as Error).message}).`);
  }
  if (url.protocol !== 'mysql:' && url.protocol !== 'mariadb:') {
    throw new Error('config.json: connectionString protocol must be mysql:// or mariadb://.');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!url.hostname || !url.username || !database) {
    throw new Error('config.json: connectionString must include a host, user, and database.');
  }

  const queryOptions: Record<string, unknown> = {};
  const booleanOptions = new Set([
    'enableKeepAlive', 'multipleStatements', 'dateStrings', 'supportBigNumbers', 'bigNumberStrings', 'decimalNumbers', 'ssl',
  ]);
  const integerOptions = new Set(['connectionLimit', 'queueLimit', 'connectTimeout', 'slowQueryWarningMs']);
  const stringOptions = new Set(['charset', 'timezone']);
  for (const [name, raw] of url.searchParams) {
    if (booleanOptions.has(name)) {
      if (raw !== 'true' && raw !== 'false') throw new Error(`config.json: ${name} must be true or false.`);
      queryOptions[name] = name === 'ssl' && raw === 'true' ? {} : raw === 'true';
    }
    else if (integerOptions.has(name)) queryOptions[name] = Number(raw);
    else if (stringOptions.has(name)) queryOptions[name] = raw;
    else throw new Error(`config.json: unsupported connectionString option '${name}'.`);
  }

  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    ...queryOptions,
  } as Partial<DatabaseConfig>;
}

export function readConfig(raw: string): DatabaseConfig {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid config.json: ${(error as Error).message}`);
  }

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('config.json must contain a JSON object.');
  }

  const source = input as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    if (!allowedKeys.has(key)) throw new Error(`config.json: unsupported option '${key}'.`);
  }

  const { connectionString: _connectionString, ...overrides } = source;
  const config = { ...defaults, ...parseConnectionString(_connectionString), ...overrides } as DatabaseConfig;
  for (const key of ['host', 'user', 'password', 'database', 'charset', 'timezone'] as const) {
    if (typeof config[key] !== 'string') throw new Error(`config.json: ${key} must be a string.`);
  }
  for (const key of ['port', 'connectionLimit', 'connectTimeout'] as const) {
    parseInteger(key, config[key], 1);
  }
  parseInteger('queueLimit', config.queueLimit, 0);
  parseInteger('slowQueryWarningMs', config.slowQueryWarningMs, 0);
  for (const key of [
    'enableKeepAlive', 'multipleStatements', 'dateStrings', 'supportBigNumbers', 'bigNumberStrings', 'decimalNumbers',
  ] as const) {
    parseBoolean(key, config[key]);
  }
  if (typeof config.ssl !== 'boolean') {
    if (!config.ssl || typeof config.ssl !== 'object' || Array.isArray(config.ssl)) {
      throw new Error('config.json: ssl must be a boolean or an object.');
    }
    const ssl = config.ssl as Record<string, unknown>;
    const sslKeys = new Set(['ca', 'cert', 'key', 'rejectUnauthorized', 'minVersion']);
    for (const key of Object.keys(ssl)) {
      if (!sslKeys.has(key)) throw new Error(`config.json: unsupported ssl option '${key}'.`);
    }
    for (const key of ['ca', 'cert', 'key'] as const) {
      if (ssl[key] !== undefined && typeof ssl[key] !== 'string') {
        throw new Error(`config.json: ssl.${key} must be a string.`);
      }
    }
    if (ssl.rejectUnauthorized !== undefined && typeof ssl.rejectUnauthorized !== 'boolean') {
      throw new Error('config.json: ssl.rejectUnauthorized must be a boolean.');
    }
    if (ssl.minVersion !== undefined && ssl.minVersion !== 'TLSv1.2' && ssl.minVersion !== 'TLSv1.3') {
      throw new Error('config.json: ssl.minVersion must be TLSv1.2 or TLSv1.3.');
    }
  }
  if (!config.host || !config.user || !config.database) {
    throw new Error('config.json: host, user, and database cannot be empty.');
  }

  return config;
}
