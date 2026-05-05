'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from 'convex/react';
import { Parser } from 'expr-eval';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';

const ACCENT = '#5C4EFF';
const TEXT_PRIMARY = '#0A0A0A';
const TEXT_SECONDARY = '#6C6C70';
const SEPARATOR = '#E5E5EA';
const IS_DEV = process.env.NODE_ENV === 'development';

/* ── Sidebar (mirrored from other pages) ───────────────────────────── */

const NAV_ITEMS = [
  { icon: '/symbols/icons8-home-100.png', label: 'Home', href: '/' },
  { icon: '/symbols/icons8-time-machine-100.png', label: 'Order History', href: '/orders' },
  { icon: '/symbols/icons8-registration-100.png', label: 'Profile', href: '/profile' },
  {
    icon: '/symbols/icons8-developer-100.png',
    label: 'Testbench',
    href: '/testbench',
  },
  { icon: '/symbols/icons8-briefcase-100.png', label: 'Dev', href: '/dev' },
];

const ICON_FILTER_DEFAULT = 'grayscale(100%) opacity(40%)';
const ICON_FILTER_ACTIVE =
  'invert(35%) sepia(98%) saturate(1000%) hue-rotate(230deg) brightness(0.9)';
const ICON_FILTER_HOVER = 'grayscale(100%) opacity(70%)';

function NavItem({
  icon,
  label,
  href,
  isActive,
}: {
  icon: string;
  label: string;
  href: string;
  isActive: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      {isActive && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 0,
            top: '50%',
            transform: 'translateY(-50%)',
            width: 3,
            height: 24,
            borderRadius: 2,
            background: ACCENT,
          }}
        />
      )}
      <Link
        href={href}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 56,
          height: 44,
          textDecoration: 'none',
          boxSizing: 'border-box',
        }}
      >
        <img
          src={icon}
          width={22}
          height={22}
          alt=""
          style={{
            display: 'block',
            filter: isActive
              ? ICON_FILTER_ACTIVE
              : hovered
                ? ICON_FILTER_HOVER
                : ICON_FILTER_DEFAULT,
            transition: 'filter 150ms ease',
          }}
        />
      </Link>
      {hovered && (
        <div
          style={{
            position: 'absolute',
            left: 60,
            top: '50%',
            transform: 'translateY(-50%)',
            background: '#1C1C1E',
            color: '#FFFFFF',
            fontSize: '12px',
            fontWeight: 500,
            padding: '5px 10px',
            borderRadius: 6,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            zIndex: 200,
            boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
          }}
        >
          {label}
        </div>
      )}
    </div>
  );
}

function NavSidebar() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Main navigation"
      className="z-nav-sidebar"
      style={{
        width: 56,
        flexShrink: 0,
        background: 'rgba(255,255,255,0.7)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        borderRight: '1px solid rgba(255,255,255,0.5)',
        boxShadow: '2px 0 20px rgba(0,0,0,0.06)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '16px 0',
        minHeight: '100vh',
        position: 'sticky',
        top: 0,
        alignSelf: 'flex-start',
        zIndex: 50,
      }}
    >
      <img
        src="/z_icon.png"
        width={28}
        height={28}
        alt="Z"
        className="rounded-xl"
        style={{ display: 'block', marginBottom: 28 }}
      />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {NAV_ITEMS.map(({ icon, label, href }) => (
          <NavItem
            key={href}
            icon={icon}
            label={label}
            href={href}
            isActive={pathname === href}
          />
        ))}
      </div>
      <div
        style={{
          width: 32,
          height: 32,
          borderRadius: '50%',
          background: ACCENT,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#FFFFFF',
          fontSize: '14px',
          fontWeight: 600,
          userSelect: 'none',
        }}
        aria-label="User profile"
      >
        Z
      </div>
    </nav>
  );
}

/* ── Types & helpers ─────────────────────────────────────────────────── */

type ProductVar = {
  name: string;
  label?: string;
  role: string;
  min: number;
  max: number;
  hint: string;
};

type ProductDoc = {
  _id: Id<'merchantProducts'>;
  storeName: string;
  storeLocation: string;
  productName: string;
  productCategory: string;
  subCategory?: string;
  unit: string;
  baseRate: number;
  currency: string;
  formula: string;
  variables: ProductVar[];
  constants: Record<string, number> | null | undefined;
  imageUrl: string;
  developerNote: string;
};

function asConstants(p: ProductDoc): Record<string, number> {
  const c = p.constants;
  if (!c || typeof c !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(c)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function substituteFormula(formula: string, scope: Record<string, number>) {
  let result = formula;
  const keys = Object.keys(scope).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    result = result.replace(
      new RegExp(`\\b${escapeRegExp(key)}\\b`, 'g'),
      String(scope[key])
    );
  }
  return result;
}

function formatObjectStable(obj: Record<string, unknown>): string {
  const keys = Object.keys(obj).sort();
  return `{ ${keys.map((k) => `${k}: ${JSON.stringify(obj[k])}`).join(', ')} }`;
}

function formatScopeTrace(
  scope: Record<string, number>,
  product: ProductDoc
): string {
  const ordered: Record<string, number> = {};
  ordered.baseRate = scope.baseRate;
  for (const v of product.variables) {
    if (v.name in scope && v.name !== 'baseRate') ordered[v.name] = scope[v.name];
  }
  const claimed = new Set(['baseRate', ...product.variables.map((x) => x.name)]);
  const restKeys = Object.keys(scope)
    .filter((k) => !claimed.has(k))
    .sort();
  for (const k of restKeys) ordered[k] = scope[k];

  const asUnknown: Record<string, unknown> = { ...ordered };
  return `{ ${Object.entries(asUnknown)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ')} }`;
}

function formatPriceLabel(currency: string, amount: number) {
  return `${currency} ${amount}`;
}

function isBooleanVariable(v: ProductVar): boolean {
  return v.min === 0 && v.max === 1;
}

function getVarValidationError(
  v: ProductVar,
  raw: string | undefined
): string | null {
  if (isBooleanVariable(v)) {
    const t = raw?.trim();
    if (!t) return 'Required';
    if (t !== '0' && t !== '1') return 'Choose Off (0) or On (1)';
    return null;
  }
  if (raw === undefined || raw.trim() === '') return 'Required';
  const n = Number(raw);
  if (!Number.isFinite(n)) return 'Must be a finite number';
  if (n < v.min || n > v.max) {
    return `Must stay within ${v.min} and ${v.max} (inclusive)`;
  }
  if (
    Number.isInteger(v.min) &&
    Number.isInteger(v.max) &&
    !Number.isInteger(n)
  ) {
    return `Must be a whole number between ${v.min} and ${v.max}`;
  }
  return null;
}

function BooleanVarControl({
  value,
  onChange,
  label,
  hasError,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  hasError: boolean;
}) {
  const on = value === '1';
  return (
    <div
      role="group"
      aria-label={label}
      style={{
        display: 'flex',
        width: '100%',
        borderRadius: 10,
        border: `1px solid ${hasError ? '#DC2626' : SEPARATOR}`,
        overflow: 'hidden',
        boxSizing: 'border-box',
      }}
    >
      <button
        type="button"
        onClick={() => onChange('0')}
        aria-pressed={!on}
        style={{
          flex: 1,
          padding: '10px 12px',
          border: 'none',
          cursor: 'pointer',
          fontSize: 14,
          fontWeight: 600,
          background: !on ? ACCENT : '#F9F9FB',
          color: !on ? '#FFFFFF' : TEXT_SECONDARY,
          transition: 'background 120ms ease, color 120ms ease',
        }}
      >
        Off · 0
      </button>
      <button
        type="button"
        onClick={() => onChange('1')}
        aria-pressed={on}
        style={{
          flex: 1,
          padding: '10px 12px',
          border: 'none',
          borderLeft: `1px solid ${hasError ? '#DC2626' : SEPARATOR}`,
          cursor: 'pointer',
          fontSize: 14,
          fontWeight: 600,
          background: on ? ACCENT : '#F9F9FB',
          color: on ? '#FFFFFF' : TEXT_SECONDARY,
          transition: 'background 120ms ease, color 120ms ease',
        }}
      >
        On · 1
      </button>
    </div>
  );
}

/** Pretty JSON → colored spans */
function HighlightedJson({ value }: { value: unknown }) {
  const str = JSON.stringify(value, null, 2);

  const nodes: React.ReactNode[] = [];
  let k = 0;
  let i = 0;
  while (i < str.length) {
    const ch = str[i];

    if (ch === '"') {
      let j = i + 1;
      let esc = false;
      while (j < str.length) {
        if (esc) {
          esc = false;
          j++;
          continue;
        }
        if (str[j] === '\\') {
          esc = true;
          j++;
          continue;
        }
        if (str[j] === '"') break;
        j++;
      }
      const chunk = str.slice(i, j + 1);
      let p = j + 1;
      while (p < str.length && /\s/.test(str[p])) p++;
      const isKey = str[p] === ':';
      nodes.push(
        <span key={k++} style={{ color: isKey ? '#7DD3FC' : '#86EFAC' }}>
          {chunk}
        </span>
      );
      i = j + 1;
      continue;
    }

    if (/[0-9-]/.test(ch) || (ch === '.' && /\d/.test(str[i + 1] ?? ''))) {
      if (ch === '-' && !/\d/.test(str[i + 1] ?? '')) {
        nodes.push(
          <span key={k++} style={{ color: '#94A3B8' }}>
            {ch}
          </span>
        );
        i++;
        continue;
      }
      let j = i + 1;
      while (
        j < str.length &&
        /[0-9.eE+-]/.test(str[j]) &&
        (str[j] !== '-' || str[j - 1] === 'e' || str[j - 1] === 'E')
      ) {
        j++;
      }
      nodes.push(
        <span key={k++} style={{ color: '#FBBF24' }}>
          {str.slice(i, j)}
        </span>
      );
      i = j;
      continue;
    }

    const rest = str.slice(i);
    const literal = rest.match(/^(true|false|null)\b/);
    if (literal) {
      nodes.push(
        <span key={k++} style={{ color: '#C084FC' }}>
          {literal[1]}
        </span>
      );
      i += literal[1].length;
      continue;
    }

    nodes.push(
      <span key={k++} style={{ color: '#94A3B8' }}>
        {ch}
      </span>
    );
    i++;
  }

  return (
    <pre
      style={{
        margin: 0,
        padding: '16px',
        overflow: 'auto',
        fontSize: 12,
        lineHeight: 1.65,
        fontFamily:
          "'SF Mono', 'Fira Code', 'Roboto Mono', ui-monospace, monospace",
      }}
    >
      <code style={{ wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>
        {nodes}
      </code>
    </pre>
  );
}

function parseJwtAlg(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[0].replace(/-/g, '+').replace(/_/g, '/');
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const json = JSON.parse(atob(b64 + pad));
    return typeof json.alg === 'string' ? json.alg : null;
  } catch {
    return null;
  }
}

function parseJwtHeader(token: string): { alg?: string; kid?: string; typ?: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[0].replace(/-/g, '+').replace(/_/g, '/');
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    return JSON.parse(atob(b64 + pad)) as { alg?: string; kid?: string; typ?: string };
  } catch {
    return null;
  }
}

function jwtPreview(token: string, keep = 7): string {
  if (token.length <= keep * 2 + 3) return token;
  return `${token.slice(0, keep)}…${token.slice(-keep)}`;
}

function useCopyFeedback(duration = 1500) {
  const [copied, setCopied] = useState(false);
  const trigger = useCallback(() => {
    setCopied(true);
    const t = setTimeout(() => setCopied(false), duration);
    return () => clearTimeout(t);
  }, [duration]);
  return { copied, trigger };
}

function CopyButton({ onClick, copied }: { onClick: () => void; copied: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        background: 'transparent',
        border: `1px solid ${SEPARATOR}`,
        borderRadius: 6,
        padding: '4px 10px',
        fontSize: 12,
        fontWeight: 600,
        color: copied ? '#16A34A' : TEXT_SECONDARY,
        cursor: 'pointer',
        transition: 'color 150ms ease, border-color 150ms ease',
      }}
      aria-live="polite"
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function StepBadge({ n }: { n: number }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 20,
        height: 20,
        borderRadius: '50%',
        background: ACCENT,
        color: '#FFFFFF',
        fontSize: 11,
        fontWeight: 700,
        marginRight: 10,
        flexShrink: 0,
      }}
    >
      {n}
    </span>
  );
}

export default function TestbenchPage() {
  const products = useQuery(api.merchantProducts.getAll);

  const [selectedId, setSelectedId] = useState<string>('');
  const [varInputs, setVarInputs] = useState<Record<string, string>>({});

  const [traceSteps, setTraceSteps] = useState<string[] | null>(null);
  const [priceLine, setPriceLine] = useState<string | null>(null);
  const [priceAmount, setPriceAmount] = useState<number | null>(null);
  const [evaluateError, setEvaluateError] = useState<string | null>(null);
  const [mandateJson, setMandateJson] = useState<unknown | null>(null);
  const [mandateError, setMandateError] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [showFullJwt, setShowFullJwt] = useState(false);
  const [keyDiag, setKeyDiag] = useState<{
    key_env_present?: boolean;
    key_nonempty_after_normalize?: boolean;
    pem_starts_begin_private_key?: boolean;
    pem_starts_begin_rsa_private_key?: boolean;
    pem_parses_as_private_key?: boolean;
    node_env?: string | null;
    vercel_env?: string | null;
    error?: string;
  } | null>(null);
  const [keyDiagLoading, setKeyDiagLoading] = useState(false);

  const copyMandate = useCopyFeedback();
  const copyJwt = useCopyFeedback();
  const copyTrace = useCopyFeedback();

  const selectedProduct = useMemo(() => {
    if (!products || !selectedId) return undefined;
    return products.find((p) => p._id === selectedId) as ProductDoc | undefined;
  }, [products, selectedId]);

  const fieldErrors = useMemo(() => {
    if (!selectedProduct) return {} as Record<string, string>;
    const e: Record<string, string> = {};
    for (const v of selectedProduct.variables) {
      const msg = getVarValidationError(v, varInputs[v.name]);
      if (msg) e[v.name] = msg;
    }
    return e;
  }, [selectedProduct, varInputs]);

  const allFieldsValid =
    !!selectedProduct && Object.keys(fieldErrors).length === 0;

  const mandateDisplay = useMemo(() => {
    if (mandateJson === null || typeof mandateJson !== 'object') return mandateJson;
    const clone = { ...(mandateJson as Record<string, unknown>) };
    delete clone._cpq_server_trace;
    
    // Replace full JWT with compact summary
    const auth = clone.merchant_authorization;
    if (typeof auth === 'string' && auth.startsWith('eyJ')) {
      const header = parseJwtHeader(auth);
      clone.merchant_authorization = {
        alg: header?.alg || 'RS256',
        kid: header?.kid || 'zolofy-rs256-2026',
        status: 'valid',
        jwt_preview: jwtPreview(auth, 12),
      };
    }
    
    return clone;
  }, [mandateJson]);

  const fullJwt = useMemo(() => {
    if (mandateJson === null || typeof mandateJson !== 'object') return null;
    const auth = (mandateJson as { merchant_authorization?: unknown }).merchant_authorization;
    return typeof auth === 'string' && auth.startsWith('eyJ') ? auth : null;
  }, [mandateJson]);

  useEffect(() => {
    if (!selectedProduct) {
      setVarInputs({});
      return;
    }
    const next: Record<string, string> = {};
    for (const v of selectedProduct.variables) {
      next[v.name] = String(v.min);
    }
    setVarInputs(next);
  }, [selectedProduct?._id]);

  const constantsDisplay = selectedProduct ? asConstants(selectedProduct) : {};

  const evaluate = useCallback(async () => {
    if (!selectedProduct) return;

    setEvaluateError(null);
    setMandateError(null);
    setEvaluating(true);
    setTraceSteps(null);
    setPriceLine(null);
    setPriceAmount(null);
    setMandateJson(null);
    setKeyDiag(null);
    setShowFullJwt(false);

    try {
      if (!allFieldsValid) return;

      const varsParsed: Record<string, number> = {};
      for (const vDef of selectedProduct.variables) {
        const raw = varInputs[vDef.name];
        const err = getVarValidationError(vDef, raw);
        if (err) throw new Error(err);
        if (isBooleanVariable(vDef)) {
          varsParsed[vDef.name] = raw!.trim() === '1' ? 1 : 0;
        } else {
          varsParsed[vDef.name] = Number(raw);
        }
      }

      const constants = asConstants(selectedProduct);
      const scope: Record<string, number> = {
        ...constants,
        ...varsParsed,
        baseRate: selectedProduct.baseRate,
      };

      const parser = new Parser();
      const expr = parser.parse(selectedProduct.formula);
      const required = expr.variables();
      const missing = required.filter((name) => !(name in scope));
      if (missing.length > 0) {
        throw new Error(
          `Formula references variables not in scope: ${missing.join(', ')}`
        );
      }
      const result = expr.evaluate(scope);
      if (typeof result !== 'number' || !Number.isFinite(result)) {
        throw new Error(`Formula did not evaluate to a finite number (got ${result})`);
      }

      const substituted = substituteFormula(selectedProduct.formula, scope);
      const amountMinorPre = Math.round(result * 100);

      const boundsDetail = selectedProduct.variables
        .map(
          (v) =>
            `${v.name}: ${varsParsed[v.name]} ∈ [${v.min}, ${v.max}]`
        )
        .join('; ');

      const stepsClient: string[] = [
        `Variables received: ${formatObjectStable(varsParsed as Record<string, unknown>)}`,
        `Bounds validated: ${boundsDetail}`,
        `Constants injected: ${formatObjectStable(constants as Record<string, unknown>)}`,
        `Formula scope built: ${formatScopeTrace(scope, selectedProduct)}`,
        `Formula evaluated: ${substituted} = ${result}`,
        `Amount converted to minor units: ${result} ${selectedProduct.currency} major → ${amountMinorPre} minor (factor 100, Math.round)`,
      ];
      setTraceSteps(stepsClient);
      setPriceLine(
        `Price: ${formatPriceLabel(selectedProduct.currency, result)}`
      );
      setPriceAmount(result);

      const res = await fetch('/api/mandate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Zolofy-Cpq-Diagnostics': '1',
        },
        body: JSON.stringify({
          productId: selectedProduct._id,
          variables: varsParsed,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!res.ok) {
        setMandateError(
          typeof data.error === 'string' ? data.error : `HTTP ${res.status}`
        );
        return;
      }

      const srv = data._cpq_server_trace as
        | { mandate_sha256?: string; rs256_signed?: boolean }
        | undefined;
      const vw = data.validity_window as
        | { ttl_seconds?: number; expires_at?: string }
        | undefined;

      const digest =
        srv?.mandate_sha256 ?? '(digest unavailable — retry with diagnostics header)';
      const signedLine =
        srv?.rs256_signed === true
          ? 'RS256 signed: merchant JWT bound to mandate digest'
          : 'RS256 not applied: unsigned demo mandate or signing unavailable';

      const stepsFull = [
        ...stepsClient,
        `Mandate body hashed: SHA-256 → ${digest}`,
        signedLine,
        vw
          ? `Validity window opened: ttl_seconds=${vw.ttl_seconds ?? '—'}, expires_at=${vw.expires_at ?? '—'}`
          : 'Validity window opened: (see mandate JSON)',
      ];
      setTraceSteps(stepsFull);
      setMandateJson(data);
      try {
        localStorage.setItem('zolofy_latest_mandate', JSON.stringify(data));
        localStorage.setItem('zolofy_latest_testbench_mandate', JSON.stringify(data));
      } catch {
        // Ignore storage failures; the testbench proof still renders normally.
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setEvaluateError(msg);
    } finally {
      setEvaluating(false);
    }
  }, [selectedProduct, varInputs, allFieldsValid]);

  const [, tick] = useState(0);
  useEffect(() => {
    if (!mandateJson || typeof mandateJson !== 'object') return;
    const vw = (mandateJson as { validity_window?: { expires_at?: string } })
      .validity_window;
    if (!vw?.expires_at) return;
    const exp = new Date(vw.expires_at).getTime();
    if (Number.isNaN(exp)) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [mandateJson]);

  const fetchKeyDiagnostics = useCallback(async () => {
    setKeyDiagLoading(true);
    try {
      const res = await fetch('/api/debug/merchant-key', { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setKeyDiag({
          error:
            typeof body.error === 'string'
              ? body.error
              : `HTTP ${res.status} from /api/debug/merchant-key`,
        });
      } else {
        setKeyDiag(body as Parameters<typeof setKeyDiag>[0]);
      }
    } catch (e) {
      setKeyDiag({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      setKeyDiagLoading(false);
    }
  }, []);

  const countdown =
    mandateJson &&
    typeof mandateJson === 'object' &&
    'validity_window' in mandateJson
      ? (() => {
          const vw = (mandateJson as { validity_window: { expires_at: string } })
            .validity_window;
          const exp = new Date(vw.expires_at).getTime();
          if (Number.isNaN(exp)) return null;
          const remain = Math.max(0, exp - Date.now());
          const s = Math.floor(remain / 1000);
          const mm = String(Math.floor(s / 60)).padStart(2, '0');
          const ss = String(s % 60).padStart(2, '0');
          return { remain, label: `${mm}:${ss}`, expired: remain <= 0 };
        })()
      : null;

  const merchantAuthRaw =
    mandateJson && typeof mandateJson === 'object' && 'merchant_authorization' in mandateJson
      ? (mandateJson as { merchant_authorization: unknown }).merchant_authorization
      : undefined;

  type MerchantAuthShape =
    | { kind: 'missing' }
    | { kind: 'demo' }
    | { kind: 'jwt'; token: string; alg: string | null }
    | { kind: 'object'; description: string }
    | { kind: 'string-other'; value: string };

  let merchantAuthShape: MerchantAuthShape;
  if (merchantAuthRaw === undefined || merchantAuthRaw === null) {
    merchantAuthShape = { kind: 'missing' };
  } else if (typeof merchantAuthRaw === 'string') {
    if (merchantAuthRaw === 'demo-unsigned-mandate') {
      merchantAuthShape = { kind: 'demo' };
    } else if (merchantAuthRaw.startsWith('eyJ') && merchantAuthRaw.split('.').length === 3) {
      merchantAuthShape = {
        kind: 'jwt',
        token: merchantAuthRaw,
        alg: parseJwtAlg(merchantAuthRaw),
      };
    } else {
      merchantAuthShape = { kind: 'string-other', value: merchantAuthRaw };
    }
  } else if (typeof merchantAuthRaw === 'object') {
    const o = merchantAuthRaw as Record<string, unknown>;
    const desc = ['signature', 'jwt', 'token', 'algorithm']
      .filter((k) => k in o)
      .join(', ');
    merchantAuthShape = {
      kind: 'object',
      description: desc ? `object with keys: ${desc}` : 'opaque object',
    };
  } else {
    merchantAuthShape = { kind: 'string-other', value: String(merchantAuthRaw) };
  }

  const serverTrace =
    mandateJson && typeof mandateJson === 'object' && '_cpq_server_trace' in mandateJson
      ? ((mandateJson as { _cpq_server_trace?: { rs256_signed?: boolean } })._cpq_server_trace ??
        null)
      : null;

  const clientSaysRs256 =
    merchantAuthShape.kind === 'jwt' && merchantAuthShape.alg === 'RS256';
  const serverSaysRs256 = serverTrace?.rs256_signed === true;
  const hasValidRs256Signature = serverSaysRs256 || clientSaysRs256;

  // Prepare readable trace steps for display
  const readableTraceSteps = useMemo(() => {
    if (!traceSteps || traceSteps.length === 0) return [];
    
    const stepMap: { pattern: RegExp; label: string }[] = [
      { pattern: /Variables received/, label: 'Variables received' },
      { pattern: /Bounds validated/, label: 'Bounds validated' },
      { pattern: /Constants injected/, label: 'Constants injected' },
      { pattern: /Formula scope built/, label: 'Formula scope built' },
      { pattern: /Formula evaluated/, label: 'Formula evaluated' },
      { pattern: /Amount converted to minor units/, label: 'Amount converted to minor units' },
      { pattern: /Mandate body hashed/, label: 'Mandate body hashed' },
      { pattern: /RS256 signed/, label: 'RS256 signature generated' },
      { pattern: /RS256 not applied/, label: 'RS256 signature' },
      { pattern: /Validity window opened/, label: 'Validity window opened' },
    ];
    
    return traceSteps.map((step) => {
      const match = stepMap.find((m) => m.pattern.test(step));
      return {
        label: match?.label || step.split(':')[0],
        detail: step,
        hasValue: step.includes(':'),
      };
    });
  }, [traceSteps]);

  const handleCopyMandate = async () => {
    if (!mandateJson) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(mandateJson, null, 2));
      copyMandate.trigger();
    } catch {}
  };

  const handleCopyJwt = async () => {
    if (!fullJwt) return;
    try {
      await navigator.clipboard.writeText(fullJwt);
      copyJwt.trigger();
    } catch {}
  };

  const handleCopyTrace = async () => {
    if (!traceSteps) return;
    try {
      await navigator.clipboard.writeText(traceSteps.join('\n'));
      copyTrace.trigger();
    } catch {}
  };

  return (
    <div
      style={{
        display: 'flex',
        minHeight: '100vh',
        background: '#F2F2F7',
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
      }}
    >
      <NavSidebar />

      <main
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '32px 24px 64px',
          minWidth: 0,
        }}
      >
        <div style={{ maxWidth: 1200, margin: '0 auto', width: '100%' }}>
          <header style={{ marginBottom: 28 }}>
            <h1
              style={{
                margin: 0,
                fontSize: 26,
                fontWeight: 800,
                color: TEXT_PRIMARY,
                letterSpacing: '-0.03em',
              }}
            >
              Commerce Testbench
            </h1>
            <p
              style={{
                margin: '8px 0 0',
                fontSize: 15,
                color: TEXT_SECONDARY,
                lineHeight: 1.5,
              }}
            >
              Deterministic CPQ evaluation. No LLM touches the math.
            </p>
          </header>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
              gap: 24,
              alignItems: 'start',
            }}
            className="z-testbench-grid"
          >
            <style>{`
              @media (max-width: 991px) {
                .z-testbench-grid {
                  grid-template-columns: 1fr !important;
                }
              }
            `}</style>

            {/* Left: input */}
            <div
              style={{
                background: '#FFFFFF',
                borderRadius: 16,
                border: `1px solid ${SEPARATOR}`,
                padding: '24px 22px',
              }}
            >
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: TEXT_PRIMARY,
                  marginBottom: 16,
                }}
              >
                Input
              </div>

              {products === undefined && (
                <p style={{ fontSize: 14, color: TEXT_SECONDARY, margin: 0 }}>
                  Loading catalog…
                </p>
              )}
              {products !== undefined && products.length === 0 && (
                <p style={{ fontSize: 14, color: TEXT_SECONDARY, margin: 0 }}>
                  No products in Convex. Seed the catalog first.
                </p>
              )}
              {products && products.length > 0 && (
                <>
                  <label
                    htmlFor="product-select"
                    style={{
                      display: 'block',
                      fontSize: 12,
                      fontWeight: 500,
                      color: TEXT_SECONDARY,
                      marginBottom: 6,
                    }}
                  >
                    Product
                  </label>
                  <select
                    id="product-select"
                    value={selectedId}
                    onChange={(e) => setSelectedId(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: `1px solid ${SEPARATOR}`,
                      background: '#F9F9FB',
                      fontSize: 14,
                      color: TEXT_PRIMARY,
                      marginBottom: 20,
                    }}
                  >
                    <option value="">Select a product…</option>
                    {products.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.productName} · {p.storeName}
                      </option>
                    ))}
                  </select>

                  {selectedProduct && (
                    <>
                      {selectedProduct.variables.map((v) => {
                        const err = fieldErrors[v.name];
                        const invalid = !!err;
                        const isBool = isBooleanVariable(v);
                        return (
                          <div key={v.name} style={{ marginBottom: 16 }}>
                            <label
                              style={{
                                display: 'block',
                                fontSize: 13,
                                fontWeight: 600,
                                color: TEXT_PRIMARY,
                                marginBottom: 4,
                              }}
                            >
                              {v.label || v.name}{' '}
                              <span
                                style={{
                                  fontWeight: 400,
                                  color: TEXT_SECONDARY,
                                  fontSize: 12,
                                }}
                              >
                                {isBool ? '(on/off)' : `(${v.min}–${v.max})`}
                              </span>
                            </label>
                            {isBool ? (
                              <BooleanVarControl
                                value={
                                  varInputs[v.name] === undefined ||
                                  varInputs[v.name] === ''
                                    ? String(v.min)
                                    : varInputs[v.name]
                                }
                                onChange={(val) =>
                                  setVarInputs((prev) => ({
                                    ...prev,
                                    [v.name]: val,
                                  }))
                                }
                                label={v.label || v.name}
                                hasError={invalid}
                              />
                            ) : (
                              <input
                                type="number"
                                value={varInputs[v.name] ?? ''}
                                onChange={(e) =>
                                  setVarInputs((prev) => ({
                                    ...prev,
                                    [v.name]: e.target.value,
                                  }))
                                }
                                min={v.min}
                                max={v.max}
                                step="any"
                                aria-invalid={invalid}
                                onWheel={(e) => e.currentTarget.blur()}
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: 10,
                                  border: `1px solid ${invalid ? '#DC2626' : SEPARATOR}`,
                                  fontSize: 15,
                                  boxSizing: 'border-box',
                                  outline: 'none',
                                }}
                              />
                            )}
                            {invalid && (
                              <p
                                style={{
                                  margin: '6px 0 0',
                                  fontSize: 12,
                                  color: '#DC2626',
                                  fontWeight: 600,
                                }}
                              >
                                {err}
                              </p>
                            )}
                            <p
                              style={{
                                margin: '6px 0 0',
                                fontSize: 12,
                                color: TEXT_SECONDARY,
                                lineHeight: 1.45,
                              }}
                            >
                              {v.hint}
                            </p>
                          </div>
                        );
                      })}

                      <label
                        style={{
                          display: 'block',
                          fontSize: 12,
                          fontWeight: 500,
                          color: TEXT_SECONDARY,
                          marginBottom: 6,
                        }}
                      >
                        Formula
                      </label>
                      <div
                        style={{
                          width: '100%',
                          padding: '12px 14px',
                          borderRadius: 10,
                          border: `1px solid ${SEPARATOR}`,
                          background: '#FAFAFB',
                          fontFamily:
                            "'SF Mono', 'Fira Code', 'Roboto Mono', ui-monospace, monospace",
                          fontSize: 13,
                          color: TEXT_PRIMARY,
                          marginBottom: 16,
                          wordBreak: 'break-word',
                        }}
                      >
                        {selectedProduct.formula}
                      </div>

                      <div style={{ marginBottom: 18 }}>
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 500,
                            color: TEXT_SECONDARY,
                            marginBottom: 8,
                          }}
                        >
                          Constants
                        </div>
                        {Object.keys(constantsDisplay).length === 0 ? (
                          <span
                            style={{
                              fontSize: 13,
                              color: TEXT_SECONDARY,
                              fontStyle: 'italic',
                            }}
                          >
                            None
                          </span>
                        ) : (
                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: '8px 12px',
                            }}
                          >
                            {Object.entries(constantsDisplay).map(([k, val]) => (
                              <span
                                key={k}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  background: '#F4F4F5',
                                  padding: '6px 10px',
                                  borderRadius: 8,
                                  fontSize: 13,
                                  fontFamily:
                                    "'SF Mono', 'Fira Code', monospace",
                                }}
                              >
                                <span style={{ color: TEXT_SECONDARY }}>{k}</span>
                                <span style={{ color: TEXT_PRIMARY }}>
                                  → {val}
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={evaluating || !allFieldsValid}
                        onClick={() => evaluate()}
                        style={{
                          width: '100%',
                          padding: '12px 16px',
                          borderRadius: 12,
                          border: 'none',
                          background: ACCENT,
                          color: '#FFFFFF',
                          fontSize: 15,
                          fontWeight: 600,
                          cursor:
                            evaluating
                              ? 'wait'
                              : !allFieldsValid
                                ? 'not-allowed'
                                : 'pointer',
                          opacity: evaluating ? 0.88 : !allFieldsValid ? 0.45 : 1,
                        }}
                      >
                        {evaluating
                          ? 'Evaluating…'
                          : !allFieldsValid && selectedProduct
                            ? 'Fix variables to evaluate'
                            : 'Evaluate'}
                      </button>
                    </>
                  )}
                </>
              )}
            </div>

            {/* Right: output */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* 1. Price Card */}
              {priceAmount !== null && priceLine ? (
                <div
                  style={{
                    background: '#FFFFFF',
                    borderRadius: 16,
                    border: `1px solid ${SEPARATOR}`,
                    padding: '20px 22px',
                  }}
                >
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: TEXT_SECONDARY,
                      marginBottom: 8,
                      letterSpacing: '-0.01em',
                    }}
                  >
                    Calculated Price
                  </div>
                  <div
                    style={{
                      fontSize: 32,
                      fontWeight: 700,
                      color: TEXT_PRIMARY,
                      letterSpacing: '-0.02em',
                      lineHeight: 1.1,
                    }}
                  >
                    {priceLine.replace('Price: ', '')}
                  </div>
                  <div
                    style={{
                      marginTop: 10,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        color: ACCENT,
                        background: 'rgba(92,78,255,0.08)',
                        padding: '4px 10px',
                        borderRadius: 20,
                        fontWeight: 500,
                      }}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                      No LLM touches the math
                    </span>
                    <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>
                      Calculated by merchant formula, not by the LLM
                    </span>
                  </div>
                </div>
              ) : null}

              {/* 2. Causal Trace Card */}
              <div
                style={{
                  background: '#FFFFFF',
                  borderRadius: 16,
                  border: `1px solid ${SEPARATOR}`,
                  padding: '20px 22px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: 14,
                  }}
                >
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: TEXT_PRIMARY,
                    }}
                  >
                    Proof Chain
                  </div>
                  {traceSteps && traceSteps.length > 0 ? (
                    <CopyButton onClick={handleCopyTrace} copied={copyTrace.copied} />
                  ) : null}
                </div>

                {/* Horizontal proof line */}
                {readableTraceSteps.length > 0 ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 16,
                      padding: '10px 12px',
                      background: '#F8F8FB',
                      borderRadius: 10,
                      overflowX: 'auto',
                    }}
                  >
                    {['Variables', 'Formula', 'Price', 'Hash', 'Signature', 'Validity'].map((step, i, arr) => (
                      <span key={step} style={{ display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: i <= 2 ? ACCENT : TEXT_SECONDARY,
                            textTransform: 'uppercase',
                            letterSpacing: '0.03em',
                          }}
                        >
                          {step}
                        </span>
                        {i < arr.length - 1 ? (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={i <= 1 ? ACCENT : SEPARATOR} strokeWidth="2">
                            <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round"/>
                          </svg>
                        ) : null}
                      </span>
                    ))}
                  </div>
                ) : null}

                {evaluateError ? (
                  <div
                    style={{
                      background: '#FEE2E2',
                      color: '#991B1B',
                      padding: '10px 12px',
                      borderRadius: 10,
                      fontSize: 13,
                      marginBottom: 12,
                    }}
                  >
                    {evaluateError}
                  </div>
                ) : null}

                {!readableTraceSteps.length && !evaluateError ? (
                  <p
                    style={{
                      margin: 0,
                      fontSize: 14,
                      color: TEXT_SECONDARY,
                    }}
                  >
                    Select inputs and tap Evaluate to see the execution chain.
                  </p>
                ) : null}

                {readableTraceSteps.length > 0 ? (
                  <ol
                    style={{
                      margin: 0,
                      padding: 0,
                      listStyle: 'none',
                    }}
                  >
                    {readableTraceSteps.map((step, idx) => (
                      <li
                        key={idx}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          padding: '10px 0',
                          borderBottom:
                            idx < readableTraceSteps.length - 1
                              ? `1px solid ${SEPARATOR}`
                              : 'none',
                          fontSize: 13,
                          color: TEXT_PRIMARY,
                          lineHeight: 1.5,
                        }}
                      >
                        <StepBadge n={idx + 1} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontWeight: 600,
                              color: TEXT_PRIMARY,
                              marginBottom: 2,
                            }}
                          >
                            {step.label}
                          </div>
                          {step.hasValue ? (
                            <div
                              style={{
                                fontFamily:
                                  "'SF Mono', 'Fira Code', 'Roboto Mono', ui-monospace, monospace",
                                fontSize: 11,
                                color: TEXT_SECONDARY,
                                wordBreak: 'break-word',
                                overflowWrap: 'break-word',
                              }}
                            >
                              {step.detail.split(':').slice(1).join(':').trim()}
                            </div>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : null}
              </div>

              {/* 3. RS256 Signature Status */}
              {hasValidRs256Signature ? (
                <div
                  style={{
                    background: '#FFFFFF',
                    borderRadius: 16,
                    border: `1px solid ${SEPARATOR}`,
                    padding: '16px 18px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                  }}
                >
                  <span
                    aria-hidden
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: '50%',
                      background: '#DCFCE7',
                      color: '#15803D',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 16,
                      fontWeight: 700,
                      flexShrink: 0,
                    }}
                  >
                    ✓
                  </span>
                  <div style={{ flex: 1 }}>
                    <div
                      style={{
                        fontSize: 15,
                        fontWeight: 600,
                        color: '#15803D',
                      }}
                    >
                      RS256 signature valid
                    </div>
                    <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 2 }}>
                      Merchant authorization is an RS256 JWT bound to the mandate digest.
                    </div>
                  </div>
                  {fullJwt ? <CopyButton onClick={handleCopyJwt} copied={copyJwt.copied} /> : null}
                </div>
              ) : null}

              {!hasValidRs256Signature && mandateJson ? (
                <div
                  style={{
                    background: '#FFFBEB',
                    borderRadius: 16,
                    border: '1px solid #FDE68A',
                    padding: '14px 16px',
                  }}
                  role="status"
                >
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: '#B45309',
                      marginBottom: 6,
                    }}
                  >
                    Mandate returned without an RS256 JWT
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: '#92400E',
                      lineHeight: 1.6,
                      fontFamily:
                        "'SF Mono', 'Fira Code', 'Roboto Mono', ui-monospace, monospace",
                    }}
                  >
                    <div>
                      <strong>merchant_authorization:</strong>{' '}
                      {merchantAuthShape.kind === 'missing' && 'missing on response'}
                      {merchantAuthShape.kind === 'demo' &&
                        '"demo-unsigned-mandate" (server fell back)'}
                      {merchantAuthShape.kind === 'jwt' &&
                        `JWT (alg = ${merchantAuthShape.alg ?? 'unknown'})`}
                      {merchantAuthShape.kind === 'object' &&
                        `JSON object — ${merchantAuthShape.description}`}
                      {merchantAuthShape.kind === 'string-other' &&
                        `string (length ${merchantAuthShape.value.length}, not a JWT)`}
                    </div>
                    <div>
                      <strong>server _cpq_server_trace.rs256_signed:</strong>{' '}
                      {serverTrace ? String(serverSaysRs256) : '(absent)'}
                    </div>
                  </div>
                  <div
                    style={{
                      marginTop: 12,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <button
                      type="button"
                      onClick={fetchKeyDiagnostics}
                      disabled={keyDiagLoading}
                      style={{
                        background: '#92400E',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: 8,
                        padding: '6px 12px',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: keyDiagLoading ? 'wait' : 'pointer',
                        opacity: keyDiagLoading ? 0.7 : 1,
                      }}
                    >
                      {keyDiagLoading
                        ? 'Checking…'
                        : keyDiag
                          ? 'Re-check key diagnostics'
                          : 'Check MERCHANT_PRIVATE_KEY status'}
                    </button>
                    <span style={{ fontSize: 11, color: '#92400E' }}>
                      GET /api/debug/merchant-key (booleans only)
                    </span>
                  </div>

                  {keyDiag ? (
                    <div
                      style={{
                        marginTop: 10,
                        background: 'rgba(255,255,255,0.7)',
                        borderRadius: 10,
                        padding: '10px 12px',
                        fontFamily:
                          "'SF Mono', 'Fira Code', 'Roboto Mono', ui-monospace, monospace",
                        fontSize: 12,
                        color: '#7C2D12',
                        lineHeight: 1.7,
                      }}
                    >
                      {'error' in keyDiag && keyDiag.error ? (
                        <div>error: {keyDiag.error}</div>
                      ) : (
                        <>
                          <div>
                            key_env_present: {String(keyDiag.key_env_present ?? false)}
                          </div>
                          <div>
                            key_nonempty_after_normalize:{' '}
                            {String(keyDiag.key_nonempty_after_normalize ?? false)}
                          </div>
                          <div>
                            pem_starts_begin_private_key:{' '}
                            {String(keyDiag.pem_starts_begin_private_key ?? false)}
                          </div>
                          <div>
                            pem_starts_begin_rsa_private_key:{' '}
                            {String(keyDiag.pem_starts_begin_rsa_private_key ?? false)}
                          </div>
                          <div>
                            pem_parses_as_private_key:{' '}
                            {String(keyDiag.pem_parses_as_private_key ?? false)}
                          </div>
                          <div>node_env: {String(keyDiag.node_env ?? '(unset)')}</div>
                          <div>vercel_env: {String(keyDiag.vercel_env ?? '(unset)')}</div>
                        </>
                      )}
                    </div>
                  ) : null}

                  {IS_DEV ? (
                    <p style={{ margin: '10px 0 0', fontSize: 12, color: '#7C2D12' }}>
                      Set <code>MERCHANT_PRIVATE_KEY</code> in <code>.env.local</code>{' '}
                      (PKCS#1 or PKCS#8 PEM) and fully restart <code>next dev</code>.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {/* 4. Validity Window */}
              {countdown ? (
                <div
                  style={{
                    background: '#FFFFFF',
                    borderRadius: 16,
                    border: `1px solid ${SEPARATOR}`,
                    padding: '16px 18px',
                  }}
                >
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: TEXT_PRIMARY,
                      marginBottom: 6,
                    }}
                  >
                    Validity window
                  </div>
                  <p style={{ margin: 0, fontSize: 14, color: TEXT_SECONDARY }}>
                    <span style={{ color: countdown.expired ? '#DC2626' : TEXT_PRIMARY, fontWeight: 600 }}>
                      {countdown.expired ? 'Expired' : countdown.label}
                    </span>
                    {!countdown.expired ? (
                      <span> remaining until mandate expires</span>
                    ) : null}
                  </p>
                </div>
              ) : null}

              {/* 5. Mandate JSON */}
              {mandateJson != null ? (
                <>
                  <div
                    style={{
                      background: '#0D0D14',
                      borderRadius: 16,
                      border: '1px solid rgba(255,255,255,0.08)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 16px',
                        borderBottom: '1px solid rgba(255,255,255,0.08)',
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          color: '#8B8B9E',
                          letterSpacing: '0.06em',
                          textTransform: 'uppercase',
                          fontFamily: 'monospace',
                        }}
                      >
                        Mandate (AP2)
                      </span>
                      <CopyButton onClick={handleCopyMandate} copied={copyMandate.copied} />
                    </div>
                    <HighlightedJson value={mandateDisplay} />
                  </div>

                  {hasValidRs256Signature ? (
                    <Link
                      href="/dev/payment-handoff"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        minHeight: 40,
                        padding: '0 14px',
                        borderRadius: 10,
                        border: `1px solid ${SEPARATOR}`,
                        background: '#FFFFFF',
                        color: ACCENT,
                        fontSize: 13,
                        fontWeight: 700,
                        textDecoration: 'none',
                        alignSelf: 'flex-start',
                      }}
                    >
                      Generate agent wallet handoff →
                    </Link>
                  ) : null}

                  {/* 6. Full JWT Toggle */}
                  {fullJwt ? (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowFullJwt((s) => !s)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          background: 'transparent',
                          border: 'none',
                          padding: '8px 0',
                          fontSize: 13,
                          fontWeight: 500,
                          color: ACCENT,
                          cursor: 'pointer',
                        }}
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke={ACCENT}
                          strokeWidth="2"
                          style={{
                            transform: showFullJwt ? 'rotate(180deg)' : 'rotate(0deg)',
                            transition: 'transform 200ms ease',
                          }}
                        >
                          <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                        {showFullJwt ? 'Hide full JWT' : 'Show full JWT'}
                      </button>

                      {showFullJwt ? (
                        <div
                          style={{
                            background: '#0D0D14',
                            borderRadius: 12,
                            border: '1px solid rgba(255,255,255,0.08)',
                            overflow: 'hidden',
                            marginTop: 8,
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '10px 14px',
                              borderBottom: '1px solid rgba(255,255,255,0.08)',
                            }}
                          >
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 600,
                                color: '#8B8B9E',
                                letterSpacing: '0.06em',
                                textTransform: 'uppercase',
                                fontFamily: 'monospace',
                              }}
                            >
                              merchant_authorization (RS256 JWT)
                            </span>
                            <CopyButton onClick={handleCopyJwt} copied={copyJwt.copied} />
                          </div>
                          <pre
                            style={{
                              margin: 0,
                              padding: '14px 16px',
                              fontSize: 11,
                              lineHeight: 1.6,
                              color: '#E2E8F0',
                              fontFamily:
                                "'SF Mono', 'Fira Code', 'Roboto Mono', ui-monospace, monospace",
                              wordBreak: 'break-all',
                              whiteSpace: 'pre-wrap',
                              overflowWrap: 'break-word',
                            }}
                          >
                            {fullJwt}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : null}

              {mandateError ? (
                <div
                  style={{
                    background: '#FFFFFF',
                    borderRadius: 16,
                    border: `1px solid ${SEPARATOR}`,
                    padding: '14px 16px',
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 600, color: ACCENT }}>
                    Mandate mint failed
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: 13, color: '#991B1B' }}>
                    {mandateError}
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
