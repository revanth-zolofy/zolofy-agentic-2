import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

const execFileAsync = promisify(execFile);
const LINK_TEST_LIMIT_MINOR = 50000;

type LineItem = {
  name?: unknown;
  unit_amount?: unknown;
  quantity?: unknown;
};

type CliLineItem = {
  name: string;
  unit_amount: number;
  quantity: number;
};

type RequestBody = {
  mandate_id?: unknown;
  merchant_name?: unknown;
  merchant_url?: unknown;
  amount_minor?: unknown;
  currency?: unknown;
  line_items?: unknown;
  expires_at?: unknown;
  context?: unknown;
};

function isEnabled(): boolean {
  return (
    process.env.NODE_ENV === 'development' ||
    process.env.ENABLE_LINK_CLI_RUNNER === 'true'
  );
}

function stringField(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${name} is required`);
  }
  return value.trim();
}

function numberField(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function parseLineItems(value: unknown): CliLineItem[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('line_items must contain at least one item');
  }

  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`line_items[${index}] must be an object`);
    }
    const row = item as LineItem;
    return {
      name: stringField(row.name, `line_items[${index}].name`),
      unit_amount: numberField(
        row.unit_amount,
        `line_items[${index}].unit_amount`
      ),
      quantity: numberField(row.quantity, `line_items[${index}].quantity`),
    };
  });
}

function linkCliCommand(): string {
  return process.platform === 'win32' ? 'npx.cmd' : 'npx';
}

function redactOutput(value: string): string {
  return value
    .replace(/("?(?:card|pan|cvc|cvv|number|secret|token)"?\s*[:=]\s*)"?[^",\s]+/gi, '$1"[redacted]"')
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, '[redacted-card-number]')
    .slice(0, 4000);
}

function parseCliJson(stdout: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(stdout);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function safeString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function findSpendRequestId(parsed: Record<string, unknown> | null): string | undefined {
  if (!parsed) return undefined;
  return (
    safeString(parsed.spend_request_id) ??
    safeString(parsed.id) ??
    safeString((parsed.spend_request as Record<string, unknown> | undefined)?.id)
  );
}

function findStatus(parsed: Record<string, unknown> | null): string | undefined {
  if (!parsed) return undefined;
  return (
    safeString(parsed.status) ??
    safeString((parsed.spend_request as Record<string, unknown> | undefined)?.status)
  );
}

export async function POST(request: Request) {
  if (!isEnabled()) {
    return NextResponse.json(
      {
        success: false,
        error:
          'Link CLI runner is disabled. Set ENABLE_LINK_CLI_RUNNER=true outside development.',
      },
      { status: 403 }
    );
  }

  let body: RequestBody;
  try {
    body = (await request.json()) as RequestBody;
  } catch {
    return NextResponse.json(
      { success: false, error: 'Request body must be JSON.' },
      { status: 400 }
    );
  }

  try {
    stringField(body.mandate_id, 'mandate_id');
    const merchantName = stringField(body.merchant_name, 'merchant_name');
    const merchantUrl = stringField(body.merchant_url, 'merchant_url');
    const amountMinor = numberField(body.amount_minor, 'amount_minor');
    stringField(body.currency, 'currency');
    stringField(body.expires_at, 'expires_at');
    const context = stringField(body.context, 'context');
    const lineItems = parseLineItems(body.line_items);

    if (amountMinor > LINK_TEST_LIMIT_MINOR) {
      return NextResponse.json(
        {
          success: false,
          error:
            'amount_minor exceeds the Link CLI test-mode spend-request limit of 50000.',
        },
        { status: 400 }
      );
    }
    if (context.length < 100) {
      return NextResponse.json(
        { success: false, error: 'context must be at least 100 characters.' },
        { status: 400 }
      );
    }

    const args = [
      '@stripe/link-cli',
      'spend-request',
      'create',
      '--test',
      '--request-approval',
      '--merchant-name',
      merchantName,
      '--merchant-url',
      merchantUrl,
      '--context',
      context,
      '--amount',
      String(amountMinor),
      ...lineItems.flatMap((item) => [
        '--line-item',
        `name:${item.name},unit_amount:${item.unit_amount},quantity:${item.quantity}`,
      ]),
      '--total',
      `type:total,display_text:Total,amount:${amountMinor}`,
      '--format',
      'json',
    ];

    const { stdout, stderr } = await execFileAsync(linkCliCommand(), args, {
      shell: false,
      cwd: process.cwd(),
      env: process.env,
      timeout: 30000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });

    const parsedOutput = parseCliJson(stdout);

    return NextResponse.json({
      success: true,
      spend_request_id: findSpendRequestId(parsedOutput),
      status: findStatus(parsedOutput),
      raw_redacted_output:
        parsedOutput === null ? redactOutput(stdout || stderr) : undefined,
    });
  } catch (err) {
    const error = err as NodeJS.ErrnoException & { stderr?: string; stdout?: string };
    const message = error.message || String(err);
    const cliMissing =
      error.code === 'ENOENT' || /not recognized|not found|ENOENT/i.test(message);
    const spawnInvalid =
      error.code === 'EINVAL' || /spawn EINVAL|EINVAL/i.test(message);
    const authLikely = /auth|login|unauthorized|not authenticated/i.test(
      `${message}\n${error.stderr ?? ''}\n${error.stdout ?? ''}`
    );

    return NextResponse.json(
      {
        success: false,
        error: cliMissing
          ? 'Link CLI is not available. Install with npm i -g @stripe/link-cli or use npx.'
          : spawnInvalid
            ? 'Local Link CLI runner failed to start. On Windows, the runner should use npx.cmd.'
            : authLikely
              ? 'Link CLI is not authenticated. Run link-cli auth login.'
              : message,
        raw_redacted_output: redactOutput(
          `${error.stdout ?? ''}\n${error.stderr ?? ''}`.trim()
        ),
      },
      { status: cliMissing || authLikely || spawnInvalid ? 424 : 500 }
    );
  }
}
