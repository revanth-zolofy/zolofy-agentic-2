import postgres from 'postgres';

export type OpenCommerceSql = postgres.Sql;
export type OpenCommerceTransactionSql = postgres.TransactionSql;
export type OpenCommerceQueryable = OpenCommerceSql | OpenCommerceTransactionSql;

export type OpenCommerceDatabaseOptions = {
  readonly max?: number;
  readonly idleTimeoutSeconds?: number;
};

function requireServer(): void {
  if (typeof window !== 'undefined') {
    throw new Error('OpenCommerce database access is server-only');
  }
}

function positiveInteger(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export function requiredServerEnvironment(name: string): string {
  requireServer();
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    throw new Error(`${name} is required for durable OpenCommerce persistence`);
  }
  return value;
}

export function createOpenCommerceDatabase(
  url: string,
  options: OpenCommerceDatabaseOptions = {},
): OpenCommerceSql {
  requireServer();
  if (url.trim() === '') throw new Error('OpenCommerce database URL must not be empty');
  return postgres(url, {
    max: options.max ?? 2,
    idle_timeout: options.idleTimeoutSeconds ?? 20,
    connect_timeout: 10,
    prepare: false,
    onnotice: () => undefined,
  });
}

declare global {
  var __openCommerceDatabase: OpenCommerceSql | undefined;
}

export function openCommerceDatabase(): OpenCommerceSql {
  requireServer();
  if (globalThis.__openCommerceDatabase === undefined) {
    globalThis.__openCommerceDatabase = createOpenCommerceDatabase(
      requiredServerEnvironment('DATABASE_URL'),
      {
        max: positiveInteger(process.env.OC_DATABASE_MAX_CONNECTIONS, 2, 'OC_DATABASE_MAX_CONNECTIONS'),
        idleTimeoutSeconds: positiveInteger(
          process.env.OC_DATABASE_IDLE_TIMEOUT_SECONDS,
          20,
          'OC_DATABASE_IDLE_TIMEOUT_SECONDS',
        ),
      },
    );
  }
  return globalThis.__openCommerceDatabase;
}
