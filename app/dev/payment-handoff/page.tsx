'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';

const ACCENT = '#5C4EFF';
const TEXT_PRIMARY = '#0A0A0A';
const TEXT_SECONDARY = '#6C6C70';
const SEPARATOR = '#E5E5EA';
const WARNING_BG = '#FFF7ED';
const WARNING_TEXT = '#9A3412';
const SUCCESS_BG = '#F0FDF4';
const SUCCESS_TEXT = '#166534';
const LINK_TEST_LIMIT_MINOR = 50000;

type JsonRecord = Record<string, unknown>;

type ParsedLineItem = {
  name: string;
  unitAmount: number;
  quantity: number;
  hasName: boolean;
  hasUnitAmount: boolean;
  hasQuantity: boolean;
};

type ParsedMandate = {
  mandateId: string;
  merchantName: string;
  merchantUrl: string;
  amountMinor: number;
  currency: string;
  expiresAt: string;
  lineItems: ParsedLineItem[];
};

type LinkRunnerResult = {
  success?: boolean;
  spend_request_id?: string;
  status?: string;
  raw_redacted_output?: string;
  error?: string;
};

const SAMPLE_MANDATE = `{
  "mandate_id": "cart_eph_example",
  "merchant": {
    "name": "Zolofy Demo Merchant",
    "url": "https://zolofy.co"
  },
  "line_items": [
    {
      "name": "Airport transfer",
      "unit_amount": 4500,
      "quantity": 1
    }
  ],
  "total": {
    "currency": "USD",
    "signed_cpq_total_minor": 4500
  },
  "validity_window": {
    "expires_at": "2026-05-05T12:15:00.000Z"
  }
}`;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function shellQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function truncateMiddle(value: string, head = 12, tail = 6): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

function lineItemAmount(row: JsonRecord): number | null {
  return (
    asFiniteNumber(row.unit_amount) ??
    asFiniteNumber(row.cpq_line_total_minor) ??
    asFiniteNumber(row.total_minor) ??
    asFiniteNumber(row.unit_price_minor)
  );
}

function parseMandate(raw: string): { parsed: ParsedMandate | null; error: string | null } {
  if (!raw.trim()) return { parsed: null, error: 'Paste a mandate JSON to generate a handoff.' };

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { parsed: null, error: `Invalid JSON: ${message}` };
  }

  const root = asRecord(data);
  if (!root) return { parsed: null, error: 'Mandate must be a JSON object.' };

  const merchant = asRecord(root.merchant) ?? {};
  const total = asRecord(root.total) ?? {};
  const validityWindow = asRecord(root.validity_window) ?? {};

  const mandateId = asString(root.mandate_id);
  const merchantName = asString(merchant.name);
  const merchantUrl = asString(merchant.url) ?? 'https://zolofy.co';
  const amount =
    asFiniteNumber(total.signed_cpq_total_minor) ?? asFiniteNumber(total.amount_minor);
  const currency = asString(total.currency);
  const expiresAt = asString(validityWindow.expires_at);

  if (!mandateId) return { parsed: null, error: 'Missing mandate_id.' };
  if (!merchantName) return { parsed: null, error: 'Missing merchant.name.' };
  if (amount === null) {
    return {
      parsed: null,
      error: 'Missing total.signed_cpq_total_minor or total.amount_minor.',
    };
  }
  if (!currency) return { parsed: null, error: 'Missing total.currency.' };
  if (!expiresAt) return { parsed: null, error: 'Missing validity_window.expires_at.' };

  const lineItemsRaw = Array.isArray(root.line_items) ? root.line_items : [];
  const lineItems = lineItemsRaw.map((item, index) => {
    const row = asRecord(item) ?? {};
    const sourceName = asString(row.name);
    const sourceQuantity = asFiniteNumber(row.quantity);
    const sourceUnitAmount = lineItemAmount(row);

    return {
      name: sourceName ?? `Line item ${index + 1}`,
      unitAmount: sourceUnitAmount ?? 0,
      quantity: sourceQuantity ?? 0,
      hasName: sourceName !== null,
      hasUnitAmount: sourceUnitAmount !== null,
      hasQuantity: sourceQuantity !== null,
    };
  });

  return {
    parsed: {
      mandateId,
      merchantName,
      merchantUrl,
      amountMinor: amount,
      currency: currency.toUpperCase(),
      expiresAt,
      lineItems,
    },
    error: null,
  };
}

function buildContext(parsed: ParsedMandate): string {
  return [
    `Zolofy mandate ${parsed.mandateId} is valid until ${parsed.expiresAt}.`,
    'The user initiated this purchase through an agentic commerce flow.',
    'Zolofy resolved the offer using merchant pricing logic before payment handoff.',
    `Currency ${parsed.currency}; signed amount in minor units ${parsed.amountMinor}.`,
  ].join(' ');
}

function buildCliCommand(parsed: ParsedMandate): string {
  const context = buildContext(parsed);
  const lineItems =
    parsed.lineItems.length > 0
      ? parsed.lineItems
      : [
          {
            name: 'Zolofy resolved offer',
            unitAmount: parsed.amountMinor,
            quantity: 1,
            hasName: true,
            hasUnitAmount: true,
            hasQuantity: true,
          },
        ];

  const lines = [
    'link-cli spend-request create \\',
    '  --test \\',
    '  --request-approval \\',
    `  --merchant-name ${shellQuote(parsed.merchantName)} \\`,
    `  --merchant-url ${shellQuote(parsed.merchantUrl)} \\`,
    `  --context ${shellQuote(context)} \\`,
    `  --amount ${parsed.amountMinor} \\`,
    ...lineItems.map(
      (item) =>
        `  --line-item ${shellQuote(
          `name:${item.name},unit_amount:${item.unitAmount},quantity:${item.quantity}`
        )} \\`
    ),
    `  --total ${shellQuote(`type:total,display_text:Total,amount:${parsed.amountMinor}`)} \\`,
    '  --format json',
  ];

  return lines.join('\n');
}

function buildRunnerPayload(parsed: ParsedMandate, context: string) {
  return {
    mandate_id: parsed.mandateId,
    merchant_name: parsed.merchantName,
    merchant_url: parsed.merchantUrl,
    amount_minor: parsed.amountMinor,
    currency: parsed.currency,
    expires_at: parsed.expiresAt,
    context,
    line_items: parsed.lineItems.map((item) => ({
      name: item.name,
      unit_amount: item.unitAmount,
      quantity: item.quantity,
    })),
  };
}

function buildSummary(parsed: ParsedMandate): string {
  return JSON.stringify(
    {
      merchant_name: parsed.merchantName,
      merchant_url: parsed.merchantUrl,
      mandate_id: parsed.mandateId,
      amount_minor: parsed.amountMinor,
      currency: parsed.currency,
      expires_at: parsed.expiresAt,
      line_items: parsed.lineItems.map((item) => ({
        name: item.name,
        unit_amount: item.unitAmount,
        quantity: item.quantity,
      })),
    },
    null,
    2
  );
}

function validateHandoff(parsed: ParsedMandate | null, context: string): string[] {
  if (!parsed) return [];
  const issues: string[] = [];

  if (!Number.isFinite(parsed.amountMinor)) {
    issues.push('Amount must exist.');
  }
  if (parsed.amountMinor > LINK_TEST_LIMIT_MINOR) {
    issues.push('amount_minor must be <= 50000 for Link CLI test mode.');
  }
  if (context.length < 100) {
    issues.push('Context must be at least 100 characters.');
  }
  if (parsed.lineItems.length === 0) {
    issues.push('At least one line item is required.');
  }
  parsed.lineItems.forEach((item, index) => {
    if (!item.hasName || !item.name.trim()) {
      issues.push(`Line item ${index + 1} must have name.`);
    }
    if (!item.hasUnitAmount || !Number.isFinite(item.unitAmount) || item.unitAmount <= 0) {
      issues.push(`Line item ${index + 1} must have unit_amount.`);
    }
    if (!item.hasQuantity || !Number.isFinite(item.quantity) || item.quantity <= 0) {
      issues.push(`Line item ${index + 1} must have quantity.`);
    }
  });

  return issues;
}

function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className="min-w-0 overflow-hidden"
      style={{
        background: '#FFFFFF',
        border: `1px solid ${SEPARATOR}`,
        borderRadius: 16,
        padding: '24px 26px',
      }}
    >
      <h2
        style={{
          margin: '0 0 6px',
          color: TEXT_PRIMARY,
          fontSize: 17,
          fontWeight: 700,
          letterSpacing: '-0.02em',
        }}
      >
        {title}
      </h2>
      {subtitle ? (
        <p
          style={{
            margin: '0 0 18px',
            color: TEXT_SECONDARY,
            fontSize: 14,
            lineHeight: 1.5,
          }}
        >
          {subtitle}
        </p>
      ) : null}
      {children}
    </section>
  );
}

function SummaryCard({
  label,
  value,
  title,
  action,
}: {
  label: string;
  value: React.ReactNode;
  title?: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      style={{
        minWidth: 0,
        background: '#F9F9FB',
        border: `1px solid ${SEPARATOR}`,
        borderRadius: 12,
        padding: '12px 14px',
        fontSize: 14,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 6,
        }}
      >
        <span style={{ color: TEXT_SECONDARY, fontSize: 12, fontWeight: 700 }}>
          {label}
        </span>
        {action}
      </div>
      <div
        title={title}
        style={{
          minWidth: 0,
          color: TEXT_PRIMARY,
          fontWeight: 700,
          overflowWrap: 'anywhere',
          wordBreak: 'break-word',
          lineHeight: 1.4,
        }}
      >
        {value}
      </div>
    </div>
  );
}

function TimelineStep({
  label,
  state,
}: {
  label: string;
  state: 'verified' | 'success' | 'active' | 'pending' | 'failed';
}) {
  const palette =
    state === 'success'
      ? { bg: SUCCESS_BG, text: SUCCESS_TEXT, dot: '#16A34A' }
      : state === 'verified'
        ? { bg: '#EEF0FF', text: ACCENT, dot: ACCENT }
      : state === 'active'
        ? { bg: WARNING_BG, text: WARNING_TEXT, dot: '#F59E0B' }
        : state === 'failed'
          ? { bg: '#FFF1F2', text: '#B42318', dot: '#D92D20' }
          : { bg: '#F4F4F5', text: TEXT_SECONDARY, dot: '#A1A1AA' };

  return (
    <div
      style={{
        minWidth: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 9,
        padding: '10px 12px',
        borderRadius: 10,
        background: palette.bg,
        color: palette.text,
        fontSize: 13,
        fontWeight: 700,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: palette.dot,
          flexShrink: 0,
        }}
      />
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{label}</span>
    </div>
  );
}

export default function PaymentHandoffPage() {
  const [rawMandate, setRawMandate] = useState('');
  const [latestMandate, setLatestMandate] = useState<string | null>(null);
  const [copiedCommand, setCopiedCommand] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [runnerStatus, setRunnerStatus] = useState<
    'idle' | 'running' | 'created' | 'failed'
  >('idle');
  const [runnerResult, setRunnerResult] = useState<LinkRunnerResult | null>(null);

  useEffect(() => {
    try {
      const stored = localStorage.getItem('zolofy_latest_mandate');
      if (stored) setLatestMandate(stored);
    } catch {
      setLatestMandate(null);
    }
  }, []);

  const { parsed, error } = useMemo(() => parseMandate(rawMandate), [rawMandate]);
  const context = useMemo(() => (parsed ? buildContext(parsed) : ''), [parsed]);
  const command = useMemo(() => (parsed ? buildCliCommand(parsed) : ''), [parsed]);
  const summary = useMemo(() => (parsed ? buildSummary(parsed) : ''), [parsed]);
  const validationIssues = useMemo(
    () => validateHandoff(parsed, context),
    [parsed, context]
  );
  const exceedsLinkTestLimit = parsed ? parsed.amountMinor > LINK_TEST_LIMIT_MINOR : false;
  const isValidForLinkTest = parsed !== null && validationIssues.length === 0;

  async function copyCommand() {
    if (!command) return;
    await navigator.clipboard.writeText(command);
    setCopiedCommand(true);
    window.setTimeout(() => setCopiedCommand(false), 1600);
  }

  async function copySummary() {
    if (!summary) return;
    await navigator.clipboard.writeText(summary);
    setCopiedSummary(true);
    window.setTimeout(() => setCopiedSummary(false), 1600);
  }

  async function copyMandateId() {
    if (!parsed) return;
    await navigator.clipboard.writeText(parsed.mandateId);
  }

  async function createLinkSpendRequest() {
    if (!parsed || !isValidForLinkTest) return;
    setRunnerStatus('running');
    setRunnerResult(null);

    try {
      const response = await fetch('/api/dev/link-spend-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRunnerPayload(parsed, context)),
      });
      const data = (await response.json().catch(() => ({}))) as LinkRunnerResult;
      setRunnerResult(data);
      setRunnerStatus(response.ok && data.success ? 'created' : 'failed');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setRunnerResult({ success: false, error: message });
      setRunnerStatus('failed');
    }
  }

  const setupHelpNeeded =
    runnerStatus === 'failed' &&
    /not installed|not available|not authenticated/i.test(runnerResult?.error ?? '');

  return (
    <main
      className="overflow-x-hidden"
      style={{
        minHeight: '100vh',
        background: '#F2F2F7',
        padding: '40px 24px 80px',
        color: TEXT_PRIMARY,
      }}
    >
      <div className="max-w-[1100px] mx-auto w-full overflow-hidden">
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 20,
            marginBottom: 28,
          }}
        >
          <div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                height: 24,
                padding: '0 10px',
                borderRadius: 999,
                background: '#EEF0FF',
                color: ACCENT,
                fontSize: 12,
                fontWeight: 700,
                marginBottom: 12,
              }}
            >
              Dev-only prototype
            </div>
            <h1
              style={{
                margin: 0,
                fontSize: 30,
                lineHeight: 1.1,
                fontWeight: 800,
                letterSpacing: '-0.03em',
              }}
            >
              Stripe Link Agent Wallet Handoff
            </h1>
            <div
              style={{
                marginTop: 12,
                color: TEXT_PRIMARY,
                fontSize: 14,
                fontWeight: 700,
                overflowWrap: 'anywhere',
              }}
            >
              Signed mandate &rarr; Link spend request &rarr; User approval &rarr; One-time
              payment credential
            </div>
            <p
              style={{
                margin: '8px 0 0',
                maxWidth: 650,
                color: TEXT_SECONDARY,
                fontSize: 15,
                lineHeight: 1.55,
              }}
            >
              Zolofy stops at the signed offer. Agent wallets can provision the
              payment credential.
            </p>
          </div>
          <Link
            href="/dev"
            style={{
              color: ACCENT,
              fontSize: 14,
              fontWeight: 700,
              textDecoration: 'none',
              paddingTop: 8,
              flexShrink: 0,
            }}
          >
            Back to Dev
          </Link>
        </div>

        <div
          style={{
            minWidth: 0,
            marginBottom: 18,
            padding: '13px 16px',
            borderRadius: 12,
            background: WARNING_BG,
            border: '1px solid #FED7AA',
            color: WARNING_TEXT,
            fontSize: 14,
            fontWeight: 600,
          }}
        >
          Experimental handoff. Zolofy does not process payment or store card credentials.
        </div>

        <div style={{ display: 'grid', gap: 18, minWidth: 0 }}>
          <Card
            title="Mandate Input"
            subtitle="Paste a signed Zolofy AP2-style mandate JSON, or load the latest saved testbench mandate if one exists in this browser."
          >
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <button
                type="button"
                onClick={() => setRawMandate(SAMPLE_MANDATE)}
                style={{
                  height: 36,
                  padding: '0 13px',
                  borderRadius: 9,
                  border: `1px solid ${SEPARATOR}`,
                  background: '#F9F9FB',
                  color: TEXT_PRIMARY,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Use sample
              </button>
              <button
                type="button"
                disabled={!latestMandate}
                onClick={() => latestMandate && setRawMandate(latestMandate)}
                style={{
                  height: 36,
                  padding: '0 13px',
                  borderRadius: 9,
                  border: `1px solid ${SEPARATOR}`,
                  background: latestMandate ? '#EEF0FF' : '#F4F4F5',
                  color: latestMandate ? ACCENT : TEXT_SECONDARY,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: latestMandate ? 'pointer' : 'default',
                }}
              >
                Load latest testbench mandate
              </button>
              <button
                type="button"
                onClick={() => setRawMandate('')}
                style={{
                  height: 36,
                  padding: '0 13px',
                  borderRadius: 9,
                  border: 'none',
                  background: 'transparent',
                  color: TEXT_SECONDARY,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Clear
              </button>
            </div>
            <textarea
              className="w-full max-w-full overflow-auto resize-y"
              value={rawMandate}
              onChange={(event) => setRawMandate(event.target.value)}
              spellCheck={false}
              wrap="off"
              placeholder="Paste mandate JSON here..."
              style={{
                width: '100%',
                maxWidth: '100%',
                minHeight: 260,
                boxSizing: 'border-box',
                border: `1px solid ${SEPARATOR}`,
                borderRadius: 12,
                background: '#F9F9FB',
                color: TEXT_PRIMARY,
                padding: 14,
                fontFamily: "'SF Mono', 'Fira Code', 'Roboto Mono', monospace",
                fontSize: 12.5,
                lineHeight: 1.65,
                outline: 'none',
              }}
            />
            {error ? (
              <p style={{ margin: '10px 0 0', color: '#D92D20', fontSize: 13 }}>
                {error}
              </p>
            ) : null}
          </Card>

          <Card
            title="Parsed Payment Handoff Summary"
            subtitle="This is the wallet-facing spend request shape derived from the mandate. No payment is executed here."
          >
            {parsed ? (
              <>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'flex-end',
                    marginBottom: 12,
                  }}
                >
                  <button
                    type="button"
                    onClick={copySummary}
                    style={{
                      height: 34,
                      padding: '0 12px',
                      borderRadius: 9,
                      border: `1px solid ${SEPARATOR}`,
                      background: copiedSummary ? '#EEF0FF' : '#F9F9FB',
                      color: copiedSummary ? ACCENT : TEXT_PRIMARY,
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {copiedSummary ? 'Copied summary' : 'Copy summary'}
                  </button>
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                    gap: 10,
                    minWidth: 0,
                  }}
                >
                  <SummaryCard
                    label="Mandate"
                    value={truncateMiddle(parsed.mandateId)}
                    title={parsed.mandateId}
                    action={
                      <button
                        type="button"
                        onClick={copyMandateId}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: ACCENT,
                          cursor: 'pointer',
                          fontSize: 12,
                          fontWeight: 700,
                          padding: 0,
                        }}
                      >
                        Copy
                      </button>
                    }
                  />
                  <SummaryCard label="Merchant" value={parsed.merchantName} />
                  <SummaryCard label="Merchant URL" value={parsed.merchantUrl} />
                  <SummaryCard
                    label="Amount minor"
                    value={`${parsed.currency} ${parsed.amountMinor}`}
                  />
                  <SummaryCard label="Expires" value={parsed.expiresAt} />
                </div>
                <div style={{ paddingTop: 13 }}>
                  <div
                    style={{
                      color: TEXT_SECONDARY,
                      fontSize: 13,
                      fontWeight: 700,
                      marginBottom: 8,
                    }}
                  >
                    Line items
                  </div>
                  {parsed.lineItems.length > 0 ? (
                    <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
                      {parsed.lineItems.map((item, index) => (
                        <div
                          key={`${item.name}-${index}`}
                          style={{
                            minWidth: 0,
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 12,
                            flexWrap: 'wrap',
                            background: '#F9F9FB',
                            borderRadius: 10,
                            padding: '10px 12px',
                            fontSize: 13,
                          }}
                        >
                          <span
                            style={{
                              minWidth: 0,
                              color: TEXT_PRIMARY,
                              fontWeight: 700,
                              overflowWrap: 'anywhere',
                            }}
                          >
                            {item.name}
                          </span>
                          <span style={{ color: TEXT_SECONDARY, overflowWrap: 'anywhere' }}>
                            unit_amount:{item.unitAmount}, quantity:{item.quantity}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, color: TEXT_SECONDARY, fontSize: 13 }}>
                      No line_items array found. The CLI command will include one fallback line item.
                    </p>
                  )}
                </div>
                <div
                  style={{
                    marginTop: 14,
                    padding: '12px 14px',
                    borderRadius: 10,
                    background: '#F4F4F5',
                    color: TEXT_SECONDARY,
                    fontSize: 13,
                    lineHeight: 1.55,
                  }}
                >
                  <strong style={{ color: TEXT_PRIMARY }}>Context length:</strong>{' '}
                  {context.length} characters
                </div>
                <div
                  style={{
                    marginTop: 10,
                    padding: '12px 14px',
                    borderRadius: 10,
                    background: exceedsLinkTestLimit ? WARNING_BG : '#F4F4F5',
                    color: exceedsLinkTestLimit ? WARNING_TEXT : TEXT_SECONDARY,
                    fontSize: 13,
                    fontWeight: 700,
                    lineHeight: 1.5,
                  }}
                >
                  {exceedsLinkTestLimit
                    ? 'This exceeds Link CLI test-mode spend-request limit. Use a smaller mandate for demo.'
                    : 'Amount is within Link CLI test-mode limit.'}
                </div>
                <div
                  style={{
                    marginTop: 10,
                    padding: '12px 14px',
                    borderRadius: 10,
                    background: isValidForLinkTest ? '#EEF0FF' : '#FFF1F2',
                    color: isValidForLinkTest ? ACCENT : '#B42318',
                    fontSize: 13,
                    lineHeight: 1.55,
                  }}
                >
                  <strong>
                    {isValidForLinkTest
                      ? 'Validation passed.'
                      : 'Validation needs attention.'}
                  </strong>
                  {validationIssues.length > 0 ? (
                    <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                      {validationIssues.map((issue) => (
                        <li key={issue}>{issue}</li>
                      ))}
                    </ul>
                  ) : (
                    <span> The parsed mandate is ready for a Link CLI test-mode handoff.</span>
                  )}
                </div>
              </>
            ) : (
              <p style={{ margin: 0, color: TEXT_SECONDARY, fontSize: 14 }}>
                A valid mandate summary will appear after parsing.
              </p>
            )}
          </Card>

          <Card
            title="Generated Link CLI Command"
            subtitle="Copy this command for auditability, or use the dev-only runner below to create a Link test spend request through the local CLI."
          >
            <div
              style={{
                maxWidth: '100%',
                minWidth: 0,
                background: '#0D0D14',
                borderRadius: 12,
                overflow: 'hidden',
                border: '1px solid rgba(255,255,255,0.08)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 14px',
                  borderBottom: '1px solid rgba(255,255,255,0.08)',
                }}
              >
                <span
                  style={{
                    color: '#8B8B9E',
                    fontSize: 11,
                    fontWeight: 700,
                    fontFamily: 'monospace',
                    textTransform: 'uppercase',
                  }}
                >
                  link-cli
                </span>
                <button
                  type="button"
                  disabled={!command}
                  onClick={copyCommand}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: copiedCommand ? '#A5B4FC' : command ? '#E2E8F0' : '#6B7280',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: command ? 'pointer' : 'default',
                  }}
                >
                  {copiedCommand ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre
                className="max-w-full overflow-x-auto whitespace-pre"
                style={{
                  margin: 0,
                  maxWidth: '100%',
                  minWidth: 0,
                  minHeight: 170,
                  padding: 16,
                  overflowX: 'auto',
                  color: command ? '#E2E8F0' : '#6B7280',
                  fontFamily: "'SF Mono', 'Fira Code', 'Roboto Mono', monospace",
                  fontSize: 12.5,
                  lineHeight: 1.7,
                  whiteSpace: 'pre',
                }}
              >
                <code>{command || '# Generated command appears here after parsing.'}</code>
              </pre>
            </div>
            {parsed ? (
              <div
                style={{
                  marginTop: 12,
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: exceedsLinkTestLimit ? WARNING_BG : '#F4F4F5',
                  color: exceedsLinkTestLimit ? WARNING_TEXT : TEXT_SECONDARY,
                  fontSize: 13,
                  fontWeight: 700,
                  lineHeight: 1.5,
                }}
              >
                {exceedsLinkTestLimit
                  ? 'Likely invalid for Link CLI test mode because the amount exceeds 50000 minor units.'
                  : isValidForLinkTest
                    ? 'Ready for Link CLI test mode amount validation.'
                    : 'Command generated, but validation issues above should be fixed before demo.'}
              </div>
            ) : null}
            <p style={{ margin: '12px 0 0', color: TEXT_SECONDARY, fontSize: 13 }}>
              Safety boundary: this prototype does not call Stripe APIs directly, request card
              data, store credentials, retrieve card credentials, or claim production Stripe
              integration.
            </p>
          </Card>

          <Card
            title="Dev Link Spend Request Runner"
            subtitle="Creates a Link CLI test-mode spend request from the parsed signed mandate. Zolofy stops at the offer; Link handles user approval and payment credential provisioning."
          >
            <button
              type="button"
              disabled={!isValidForLinkTest || runnerStatus === 'running'}
              onClick={createLinkSpendRequest}
              style={{
                width: '100%',
                minHeight: 46,
                border: 'none',
                borderRadius: 12,
                background:
                  isValidForLinkTest && runnerStatus !== 'running'
                    ? ACCENT
                    : '#D1D1D6',
                color: '#FFFFFF',
                fontSize: 15,
                fontWeight: 800,
                cursor:
                  isValidForLinkTest && runnerStatus !== 'running'
                    ? 'pointer'
                    : 'default',
              }}
            >
              {runnerStatus === 'running'
                ? 'Creating Link test spend request...'
                : 'Create Link test spend request'}
            </button>

            {!isValidForLinkTest ? (
              <div
                style={{
                  marginTop: 12,
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: WARNING_BG,
                  color: WARNING_TEXT,
                  fontSize: 13,
                  fontWeight: 700,
                  lineHeight: 1.5,
                }}
              >
                Fix validation issues above before running the Link CLI handoff.
              </div>
            ) : null}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                gap: 10,
                minWidth: 0,
                marginTop: 16,
              }}
            >
              <TimelineStep
                label="Signed mandate"
                state={parsed ? 'verified' : 'pending'}
              />
              <TimelineStep
                label="Link spend request created"
                state={
                  runnerStatus === 'created'
                    ? 'success'
                    : runnerStatus === 'failed'
                      ? 'failed'
                      : runnerStatus === 'running'
                        ? 'active'
                        : 'pending'
                }
              />
              <TimelineStep
                label="Awaiting user approval"
                state={runnerStatus === 'created' ? 'active' : 'pending'}
              />
              <TimelineStep
                label="Approved / denied / expired"
                state="pending"
              />
            </div>

            {runnerStatus === 'created' && runnerResult ? (
              <div
                style={{
                  marginTop: 14,
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: SUCCESS_BG,
                  color: SUCCESS_TEXT,
                  fontSize: 13,
                  lineHeight: 1.55,
                }}
              >
                <strong>Spend request created.</strong>{' '}
                {runnerResult.spend_request_id ? (
                  <span> ID: {runnerResult.spend_request_id}.</span>
                ) : null}
                {runnerResult.status ? <span> Status: {runnerResult.status}.</span> : null}
                <span> Awaiting Link approval.</span>
              </div>
            ) : null}

            {runnerStatus === 'failed' && runnerResult ? (
              <div
                style={{
                  marginTop: 14,
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: '#FFF1F2',
                  color: '#B42318',
                  fontSize: 13,
                  lineHeight: 1.55,
                  overflowWrap: 'anywhere',
                }}
              >
                <strong>Link spend request was not created.</strong>{' '}
                {runnerResult.error ?? 'Unknown runner error.'}
                {setupHelpNeeded ? (
                  <ol style={{ margin: '10px 0 0', paddingLeft: 18 }}>
                    <li>
                      <code>npm i -g @stripe/link-cli</code>
                    </li>
                    <li>
                      <code>link-cli auth login</code>
                    </li>
                    <li>Retry</li>
                  </ol>
                ) : null}
                {runnerResult.raw_redacted_output ? (
                  <pre
                    className="max-w-full overflow-x-auto whitespace-pre"
                    style={{
                      margin: '10px 0 0',
                      padding: 12,
                      borderRadius: 8,
                      background: '#0D0D14',
                      color: '#E2E8F0',
                      fontSize: 12,
                      lineHeight: 1.6,
                    }}
                  >
                    <code>{runnerResult.raw_redacted_output}</code>
                  </pre>
                ) : null}
              </div>
            ) : null}
          </Card>
        </div>
      </div>
    </main>
  );
}
