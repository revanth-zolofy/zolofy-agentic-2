'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';

/* ------------------------------------------------------------------ */
/*  Tokens                                                             */
/* ------------------------------------------------------------------ */

const ACCENT = '#5C4EFF';
const TEXT_PRIMARY = '#0A0A0A';
const TEXT_SECONDARY = '#6C6C70';
const SEPARATOR = '#E5E5EA';
const PILL_BG = '#EEF0FF';
const WARNING_BG = '#FFF7ED';
const WARNING_TEXT = '#9A3412';
const SUCCESS_BG = '#F0FDF4';
const SUCCESS_TEXT = '#166534';

/* ------------------------------------------------------------------ */
/*  Illustrative demo cart                                             */
/*                                                                     */
/*  These items, prices, and tool names are illustrative only. Zolofy  */
/*  has no Swiggy partnership. The cart is not fetched from Swiggy —   */
/*  Claude Desktop would supply this object from whatever Swiggy MCP   */
/*  the user has installed. Zolofy only signs what it is given.        */
/* ------------------------------------------------------------------ */

type DemoItem = {
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
};

const DEMO_USER_INTENT =
  'Order 2L milk, brown bread, and bananas for tomorrow morning delivery, under ₹500.';

const DEMO_CONSTRAINTS = {
  delivery_window: 'tomorrow 07:00–10:00 IST',
  max_total_inr: 500,
  diet: ['vegetarian'],
};

const DEMO_TOOL_PLAN = [
  { tool: 'swiggy.instamart.search_items', args: { query: 'milk 2L' } },
  { tool: 'swiggy.instamart.search_items', args: { query: 'brown bread' } },
  { tool: 'swiggy.instamart.search_items', args: { query: 'bananas' } },
  { tool: 'swiggy.instamart.build_cart', args: { skus: ['<sku1>', '<sku2>', '<sku3>'] } },
];

const DEMO_ITEMS: DemoItem[] = [
  { name: 'Amul Taaza Toned Milk 2L (illustrative)', quantity: 1, unit_price: 116, line_total: 116 },
  { name: 'Britannia Brown Bread 400g (illustrative)', quantity: 1, unit_price: 55, line_total: 55 },
  { name: 'Robusta Bananas 6 pcs (illustrative)', quantity: 1, unit_price: 49, line_total: 49 },
];

const DEMO_CART_TOTAL = DEMO_ITEMS.reduce((sum, i) => sum + i.line_total, 0);

/* ------------------------------------------------------------------ */
/*  Types from the MCP response                                        */
/* ------------------------------------------------------------------ */

type CommerceTrace = {
  trace_id: string;
  provider: string;
  vertical: string;
  user_intent: string;
  constraints: Record<string, unknown>;
  selected_items: unknown[];
  cart_total: number;
  currency: string;
  tool_plan: unknown[];
  requires_user_confirmation: boolean;
  expires_at: string;
  trace_sha256: string;
  merchant_authorization: string;
  status: string;
};

type ToolCallEnvelope = {
  jsonrpc: '2.0';
  id: number;
  result?: {
    content: { type: string; text: string }[];
    structuredContent?: CommerceTrace;
    isError?: boolean;
  };
  error?: { code: number; message: string };
};

/* ------------------------------------------------------------------ */
/*  Small UI helpers                                                   */
/* ------------------------------------------------------------------ */

function SectionCard({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        background: '#FFFFFF',
        borderRadius: 16,
        border: `1px solid ${SEPARATOR}`,
        padding: '24px 28px',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 700, color: TEXT_PRIMARY, letterSpacing: '-0.02em' }}>
      {children}
    </h2>
  );
}

function SectionSubtitle({ children }: { children: React.ReactNode }) {
  return (
    <p style={{ margin: '0 0 18px', fontSize: 14, color: TEXT_SECONDARY, lineHeight: 1.55 }}>
      {children}
    </p>
  );
}

function Pill({ children, tone = 'accent' }: { children: React.ReactNode; tone?: 'accent' | 'warning' | 'success' }) {
  const palette =
    tone === 'warning'
      ? { bg: WARNING_BG, fg: WARNING_TEXT }
      : tone === 'success'
        ? { bg: SUCCESS_BG, fg: SUCCESS_TEXT }
        : { bg: PILL_BG, fg: ACCENT };
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        background: palette.bg,
        color: palette.fg,
        fontSize: 11,
        fontWeight: 700,
        padding: '4px 10px',
        borderRadius: 20,
        letterSpacing: '0.04em',
        textTransform: 'uppercase',
      }}
    >
      {children}
    </span>
  );
}

function CodeBlock({ code, label }: { code: string; label?: string }) {
  return (
    <div style={{ background: '#0D0D14', borderRadius: 12, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.08)' }}>
      {label && (
        <div style={{ padding: '10px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)', fontSize: 11, fontWeight: 600, color: '#8B8B9E', letterSpacing: '0.06em', textTransform: 'uppercase', fontFamily: 'monospace' }}>
          {label}
        </div>
      )}
      <pre style={{ margin: 0, padding: '16px', overflowX: 'auto', fontSize: 12.5, lineHeight: 1.7, color: '#E2E8F0', fontFamily: "'SF Mono', 'Fira Code', 'Fira Mono', monospace" }}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function describeSignature(jwt: string | undefined): { tone: 'success' | 'warning'; text: string } {
  if (!jwt) return { tone: 'warning', text: 'missing' };
  if (jwt === 'demo-unsigned-mandate') {
    return {
      tone: 'warning',
      text: 'demo-unsigned (set MERCHANT_PRIVATE_KEY locally to produce a real RS256 JWT)',
    };
  }
  const parts = jwt.split('.');
  if (parts.length !== 3) return { tone: 'warning', text: `unrecognized (${parts.length} segments)` };
  try {
    const header = JSON.parse(
      typeof window === 'undefined'
        ? Buffer.from(parts[0], 'base64url').toString('utf8')
        : new TextDecoder().decode(Uint8Array.from(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))
    ) as { alg?: string; typ?: string };
    return {
      tone: 'success',
      text: `RS256 JWT (alg=${header.alg ?? '?'}, typ=${header.typ ?? '?'}, sig length=${parts[2].length})`,
    };
  } catch {
    return { tone: 'success', text: 'RS256 JWT (header not decodable)' };
  }
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function SwiggyZolofyDemoPage() {
  const [trace, setTrace] = useState<CommerceTrace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [approved, setApproved] = useState(false);

  const sig = useMemo(() => describeSignature(trace?.merchant_authorization), [trace]);

  async function mintTrace() {
    setLoading(true);
    setError(null);
    setApproved(false);
    try {
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: {
            name: 'create_commerce_trace',
            arguments: {
              provider: 'swiggy-instamart',
              vertical: 'grocery',
              user_intent: DEMO_USER_INTENT,
              constraints: DEMO_CONSTRAINTS,
              selected_items: DEMO_ITEMS,
              cart_total: DEMO_CART_TOTAL,
              currency: 'INR',
              tool_plan: DEMO_TOOL_PLAN,
              requires_user_confirmation: true,
            },
          },
        }),
      });
      const json = (await res.json()) as ToolCallEnvelope;
      if (json.error) {
        throw new Error(`RPC error ${json.error.code}: ${json.error.message}`);
      }
      if (!json.result) throw new Error('No result from /api/mcp');
      if (json.result.isError) {
        throw new Error(json.result.content?.[0]?.text ?? 'tools/call failed');
      }
      const body =
        json.result.structuredContent ??
        (JSON.parse(json.result.content?.[0]?.text ?? 'null') as CommerceTrace | null);
      if (!body) throw new Error('Empty trace returned');
      setTrace(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: '#F2F2F7', fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif' }}>
      <main style={{ flex: 1, overflowY: 'auto', padding: '40px 48px 80px' }}>
        <div style={{ maxWidth: 900, margin: '0 auto 32px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 28, fontWeight: 800, color: TEXT_PRIMARY, letterSpacing: '-0.03em', lineHeight: 1.1 }}>
                Swiggy MCP × Zolofy MCP
              </h1>
              <p style={{ margin: '8px 0 0', fontSize: 15, color: TEXT_SECONDARY, lineHeight: 1.5, maxWidth: 640 }}>
                Claude Desktop uses a Swiggy MCP to prepare a cart, then calls Zolofy to mint a signed commerce trace before any checkout step. Zolofy never processes payment.
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>
              <Pill tone="warning">Illustrative · no Swiggy partnership</Pill>
              <Pill tone="accent">Local demo · /api/mcp</Pill>
            </div>
          </div>
        </div>

        <div style={{ maxWidth: 900, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* User intent */}
          <SectionCard>
            <SectionTitle>1 · User intent</SectionTitle>
            <SectionSubtitle>Captured by Claude Desktop before any tool call. Verbatim text is preserved into the signed trace.</SectionSubtitle>
            <div style={{ background: '#F4F4F5', borderRadius: 10, padding: '14px 16px', fontSize: 14, color: TEXT_PRIMARY, lineHeight: 1.55 }}>
              {DEMO_USER_INTENT}
            </div>
            <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {Object.entries(DEMO_CONSTRAINTS).map(([k, v]) => (
                <span key={k} style={{ background: PILL_BG, color: ACCENT, fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 16 }}>
                  {k}: {Array.isArray(v) ? v.join(', ') : String(v)}
                </span>
              ))}
            </div>
          </SectionCard>

          {/* Swiggy tool plan */}
          <SectionCard>
            <SectionTitle>2 · Swiggy MCP tool plan</SectionTitle>
            <SectionSubtitle>
              The agent uses the Swiggy MCP — supplied by the user, not by Zolofy — to search and build the cart. Tool names below are illustrative.
            </SectionSubtitle>
            <CodeBlock code={JSON.stringify(DEMO_TOOL_PLAN, null, 2)} label="tool_plan" />
          </SectionCard>

          {/* Selected items + cart total */}
          <SectionCard>
            <SectionTitle>3 · Selected items</SectionTitle>
            <SectionSubtitle>Item names and prices come from the Swiggy MCP response. Zolofy does not validate or recompute them.</SectionSubtitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {DEMO_ITEMS.map((it) => (
                <div key={it.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', background: '#F9F9FB', borderRadius: 10, fontSize: 13 }}>
                  <div style={{ color: TEXT_PRIMARY, fontWeight: 500 }}>
                    {it.name}
                    <span style={{ marginLeft: 8, color: TEXT_SECONDARY }}>× {it.quantity}</span>
                  </div>
                  <div style={{ color: TEXT_PRIMARY, fontWeight: 600, fontFamily: 'monospace' }}>₹ {it.line_total.toFixed(2)}</div>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', background: PILL_BG, borderRadius: 10, fontSize: 14, marginTop: 4 }}>
                <div style={{ color: ACCENT, fontWeight: 700 }}>Cart total</div>
                <div style={{ color: ACCENT, fontWeight: 800, fontFamily: 'monospace' }}>₹ {DEMO_CART_TOTAL.toFixed(2)}</div>
              </div>
            </div>
          </SectionCard>

          {/* Zolofy signed trace */}
          <SectionCard>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <SectionTitle>4 · Zolofy signed commerce trace</SectionTitle>
                <SectionSubtitle>Mint an RS256-signed trace bound to the SHA-256 of the cart body. 15-minute validity window.</SectionSubtitle>
              </div>
              <button
                onClick={mintTrace}
                disabled={loading}
                style={{
                  background: loading ? '#A0A0A8' : ACCENT,
                  color: '#FFFFFF',
                  fontSize: 13,
                  fontWeight: 600,
                  padding: '9px 18px',
                  borderRadius: 10,
                  border: 'none',
                  cursor: loading ? 'wait' : 'pointer',
                  letterSpacing: '-0.01em',
                }}
              >
                {loading ? 'Signing…' : trace ? 'Re-mint trace' : 'Mint signed trace'}
              </button>
            </div>

            {error && (
              <div style={{ marginTop: 12, padding: '12px 14px', background: WARNING_BG, color: WARNING_TEXT, borderRadius: 10, fontSize: 13 }}>
                {error}
              </div>
            )}

            {trace && (
              <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <Pill tone="success">status: {trace.status}</Pill>
                  <Pill tone={sig.tone}>signature: {sig.text}</Pill>
                  <Pill tone="accent">expires: {new Date(trace.expires_at).toLocaleTimeString()}</Pill>
                </div>
                <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>
                  <span style={{ fontFamily: 'monospace' }}>trace_id:</span>{' '}
                  <code style={{ fontSize: 12, background: '#F4F4F5', padding: '2px 6px', borderRadius: 4 }}>{trace.trace_id}</code>
                </div>
                <div style={{ fontSize: 12, color: TEXT_SECONDARY, wordBreak: 'break-all' }}>
                  <span style={{ fontFamily: 'monospace' }}>trace_sha256:</span>{' '}
                  <code style={{ fontSize: 11, background: '#F4F4F5', padding: '2px 6px', borderRadius: 4 }}>{trace.trace_sha256}</code>
                </div>
                <CodeBlock code={JSON.stringify(trace, null, 2)} label="signed commerce trace" />
              </div>
            )}
          </SectionCard>

          {/* Approval boundary */}
          <SectionCard style={{ background: approved ? SUCCESS_BG : WARNING_BG, border: `1px solid ${approved ? '#86EFAC' : '#FED7AA'}` }}>
            <SectionTitle>5 · Approval boundary</SectionTitle>
            <SectionSubtitle>
              Zolofy stops at the signed trace. Checkout requires the user to explicitly approve this trace, and is then executed by the Swiggy MCP — not by Zolofy.
            </SectionSubtitle>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                onClick={() => setApproved(true)}
                disabled={!trace || approved}
                style={{
                  background: !trace || approved ? '#D1D5DB' : TEXT_PRIMARY,
                  color: '#FFFFFF',
                  fontSize: 13,
                  fontWeight: 600,
                  padding: '9px 18px',
                  borderRadius: 10,
                  border: 'none',
                  cursor: !trace || approved ? 'default' : 'pointer',
                }}
              >
                {approved ? 'Approved (no checkout executed)' : 'User approves trace'}
              </button>
              <span style={{ fontSize: 12, color: approved ? SUCCESS_TEXT : WARNING_TEXT, fontWeight: 600 }}>
                {approved
                  ? 'Trace approved. The agent could now hand off to the Swiggy MCP checkout tool. This demo does not call checkout.'
                  : 'Awaiting explicit user approval. No provider call is made until this gate is cleared.'}
              </span>
            </div>
          </SectionCard>

          {/* Safety footer */}
          <SectionCard>
            <SectionTitle>Safety boundary</SectionTitle>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: TEXT_SECONDARY, lineHeight: 1.7 }}>
              <li>Zolofy does not call Swiggy checkout, place orders, or move money.</li>
              <li>Zolofy does not store Swiggy credentials or session tokens.</li>
              <li>Zolofy does not invent or validate prices — it signs what the agent supplies.</li>
              <li>This demo is illustrative. Zolofy does not claim a Swiggy partnership.</li>
              <li>
                See{' '}
                <Link href="/api/mcp/tools" style={{ color: ACCENT, textDecoration: 'none' }}>
                  /api/mcp/tools
                </Link>{' '}
                for the live tool catalog including <code style={{ fontSize: 12, background: '#F4F4F5', padding: '1px 6px', borderRadius: 4 }}>create_commerce_trace</code>.
              </li>
            </ul>
          </SectionCard>
        </div>
      </main>
    </div>
  );
}
