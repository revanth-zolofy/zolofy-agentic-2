/* ------------------------------------------------------------------ */
/*  Deployment environment gate for the production bootstrap.          */
/*                                                                     */
/*  WHY THIS EXISTS                                                    */
/*                                                                     */
/*  `scripts/production-bootstrap.ts` runs at build time and applies    */
/*  OpenCommerce migrations plus the showcase import. Its ONLY trigger   */
/*  used to be "is DATABASE_URL present". Vercel makes Sensitive        */
/*  variables available to BOTH production and preview builds, so a     */
/*  preview deployment carrying a production-looking DATABASE_URL would */
/*  migrate and seed the production database. That must never happen.   */
/*                                                                     */
/*  This module reduces "may the bootstrap touch a database?" to a      */
/*  pure function of the environment. It performs no I/O, reads no      */
/*  database URL, and never returns or logs a secret value.             */
/*                                                                     */
/*  FAIL-CLOSED AUTHORIZATION MODEL                                     */
/*                                                                     */
/*  On Vercel, only a positively identified VERCEL_ENV is trusted.      */
/*  NODE_ENV is NEVER used as a fallback there, because Vercel runs     */
/*  both preview and production builds with NODE_ENV=production.        */
/*                                                                     */
/*    VERCEL_ENV=production   -> run                                   */
/*    VERCEL_ENV=preview      -> skip                                  */
/*    VERCEL_ENV=development  -> refuse (no production bootstrap)      */
/*    VERCEL_ENV missing      -> refuse                                */
/*    VERCEL_ENV unknown      -> refuse                                */
/*                                                                     */
/*  Outside Vercel, local NODE_ENV-based behaviour is preserved:         */
/*    NODE_ENV=production / development / absent -> run                */
/*    NODE_ENV=test -> refuse                                         */
/*    anything else -> refuse                                          */
/* ------------------------------------------------------------------ */

export type BootstrapEnvironment = 'production' | 'preview' | 'development' | 'test';

export type BootstrapDecision =
  | { readonly action: 'run' }
  | { readonly action: 'skip'; readonly reason: string }
  | { readonly action: 'refuse'; readonly reason: string };

export interface BootstrapProcessEnvironment {
  readonly VERCEL_ENV?: string | undefined;
  readonly NODE_ENV?: string | undefined;
  /** Vercel sets VERCEL=1 when execution occurs on Vercel. */
  readonly VERCEL?: string | undefined;
}

/** Positive signals that execution is on Vercel. */
const VERCEL_TRUE_VALUES: ReadonlySet<string> = new Set(['1', 'true']);

/** The three values Vercel sets for VERCEL_ENV. */
const VERCEL_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'production',
  'preview',
  'development',
]);

function normalized(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function isVercelExecution(env: BootstrapProcessEnvironment): boolean {
  return VERCEL_TRUE_VALUES.has(normalized(env.VERCEL) ?? '');
}

/**
 * Resolve the deployment environment from the process environment.
 *
 * If VERCEL signals execution on Vercel, VERCEL_ENV is the ONLY accepted
 * discriminator: missing or unknown means fail closed. NODE_ENV is
 * ignored in that context. Outside Vercel, NODE_ENV is used as before.
 */
export function resolveBootstrapEnvironment(
  env: BootstrapProcessEnvironment,
): BootstrapEnvironment | 'ambiguous' {
  const vercel = normalized(env.VERCEL_ENV);
  const node = normalized(env.NODE_ENV);

  if (isVercelExecution(env)) {
    if (vercel === undefined) return 'ambiguous';
    return VERCEL_ENVIRONMENTS.has(vercel)
      ? (vercel as BootstrapEnvironment)
      : 'ambiguous';
  }

  if (node === undefined) return 'development';
  if (node === 'test') return 'test';
  if (node === 'production') return 'production';
  if (node === 'development') return 'development';
  return 'ambiguous';
}

/**
 * Decide whether the bootstrap may run migrations and the showcase import.
 *
 * On Vercel:
 *   production  -> run
 *   preview     -> skip
 *   development -> refuse
 *   missing or unknown VERCEL_ENV -> refuse
 *
 * Outside Vercel:
 *   production / development / absent -> run
 *   test / unknown -> refuse
 */
export function decideBootstrap(env: BootstrapProcessEnvironment): BootstrapDecision {
  const environment = resolveBootstrapEnvironment(env);

  if (environment === 'ambiguous') {
    return {
      action: 'refuse',
      reason: isVercelExecution(env)
        ? 'Vercel deployment environment is missing or unknown; refusing production bootstrap. '
          + 'Set VERCEL_ENV to production to allow it.'
        : 'Deployment environment is ambiguous; refusing production bootstrap. '
          + 'Set NODE_ENV to production, development, or test.',
    };
  }

  if (environment === 'preview') {
    return {
      action: 'skip',
      reason: 'Preview deployment: skipping migrations and showcase import.',
    };
  }

  if (environment === 'development' && isVercelExecution(env)) {
    return {
      action: 'refuse',
      reason: 'Vercel development deployment: refusing production bootstrap.',
    };
  }

  if (environment === 'test') {
    return {
      action: 'refuse',
      reason: 'Test environment: production bootstrap and migrations are refused.',
    };
  }

  return { action: 'run' };
}