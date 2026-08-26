'use client';

/* ------------------------------------------------------------------ */
/*  Core-backed buyer surface for /q/{sessionId}.                      */
/*                                                                     */
/*  Everything shown here comes from OpenCommerce Core over HTTP. This */
/*  branch never reads browser-local E-SKU state: the price a buyer    */
/*  acts on is the merchant-approved Quote the server holds, not       */
/*  something this device remembers.                                   */
/*                                                                     */
/*  THE GRANT. The buyer arrives at /q/{sessionId}#{grant}. The        */
/*  fragment is read once, kept in a ref, and stripped from the        */
/*  address bar immediately. It is never written to storage, never     */
/*  placed in a query parameter, never logged, and never included in   */
/*  any payload — it travels only as an Authorization header. It is    */
/*  dropped from memory the moment authorization succeeds.             */
/*                                                                     */
/*  Redeeming a grant proves the holder had the secret. It does not    */
/*  prove who they are, so the language here is "authorized", never    */
/*  "verified" or "identity confirmed".                                */
/* ------------------------------------------------------------------ */

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CommerceEvent,
  CommerceSession,
  ExecutionAttempt,
  MandateRecord,
  Quote,
} from '../../../packages/opencommerce-core/src/index';
import {
  CoreApiError,
  authorizeCoreSession,
  getCoreExecution,
  getCoreMandate,
  getCoreQuote,
  getCoreSessionTrace,
  getPublicMerchantBrand,
  type PublicMerchantBrand,
} from '../../opencommerce/_lib/core-api-client';
import CommerceTraceTimeline, { effectiveMandateStatus } from '../../opencommerce/_components/commerce-trace-timeline';

/* The fallback identity for a merchant who has set no accent of their own.
 * Never a Zolofy purple: an offer with no branding should read as neutral
 * and unbranded, not as OUR document. */
const ACCENT = '#18181b';

/** `#rgb` / `#rrggbb` only. The value reaches an inline `style`, so an
 *  unvalidated string here would be a CSS injection point on a public
 *  page — and a merchant's accent is not worth that. */
function safeAccent(value: string | undefined): string {
  return value !== undefined && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value) ? value : ACCENT;
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | {
      readonly kind: 'ready';
      readonly session: CommerceSession;
      readonly events: readonly CommerceEvent[];
      readonly quote: Quote | null;
      readonly mandate: MandateRecord | null;
      readonly execution: ExecutionAttempt | null;
    };

type ActionState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'authorizing' }
  | { readonly kind: 'failed'; readonly message: string };

function money(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amountMinor / 100);
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${currency}`;
  }
}

function formatInstant(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return new Date(parsed).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

/**
 * Present a stored input value readably.
 *
 * Deliberately a formatting transform of the value itself — `water_villa`
 * becomes `Water villa` — and NOT a lookup of the merchant's display name
 * for that option. A Quote is bound to one exact contract version, and the
 * merchant may have republished since; borrowing a label from whatever is
 * published now could silently rename what this buyer actually agreed to.
 * Reformatting the stored token cannot misrepresent it.
 */
function formatInputValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string' && /^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(value)) {
    const spaced = value.replace(/_/g, ' ');
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
  }
  return String(value);
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4 rounded-xl border border-zinc-200 bg-white">
      <h2 className="border-b border-zinc-100 px-5 py-2.5 text-[12.5px] font-medium text-zinc-400">{title}</h2>
      {children}
    </section>
  );
}

function Notice({
  tone, title, body,
}: { tone: 'neutral' | 'good' | 'warn'; title: string; body: string }) {
  const palette = {
    neutral: 'border-zinc-200 bg-zinc-50 text-zinc-600',
    good: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
  }[tone];
  return (
    <div className={`mt-4 rounded-xl border px-5 py-4 ${palette}`}>
      <p className="text-[15px] font-medium">{title}</p>
      <p className="mt-1 text-[13.5px] leading-relaxed opacity-90">{body}</p>
    </div>
  );
}

export default function CoreSessionSurface({ sessionId }: { readonly sessionId: string }) {
  const [merchantId, setMerchantId] = useState<string | null>(null);
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [brand, setBrand] = useState<PublicMerchantBrand | null>(null);
  const [action, setAction] = useState<ActionState>({ kind: 'idle' });
  const [hasGrant, setHasGrant] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  /* The secret lives here and nowhere else. A ref, not state, so it is never
   * part of a render snapshot or a serialized component tree. */
  const grantRef = useRef<string | null>(null);

  /* Disabling the button through state is not enough on its own: a state
   * update is asynchronous, so several clicks landing in the same task all run
   * before React re-renders with `disabled`. This ref closes that window
   * synchronously, on the first click. */
  const inFlightRef = useRef(false);

  /* ── read the fragment once, then remove it from the visible URL ── */
  useEffect(() => {
    const fragment = window.location.hash.startsWith('#')
      ? decodeURIComponent(window.location.hash.slice(1))
      : '';
    const params = new URLSearchParams(window.location.search);
    setMerchantId(params.get('m'));

    if (fragment.length > 0) {
      grantRef.current = fragment;
      setHasGrant(true);
    }

    // Strip the secret from the address bar before anything can copy,
    // bookmark or screenshot it. replaceState leaves no history entry holding
    // the grant either.
    //
    // This runs more than once on purpose: the App Router re-applies the
    // requested URL while it hydrates, which puts the fragment back if it is
    // only cleared on mount. Re-asserting on the next frame, and again on any
    // hashchange, is what actually keeps it out of the address bar.
    const strip = () => {
      if (window.location.hash.length > 0) {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      }
    };
    strip();
    const frame = window.requestAnimationFrame(strip);
    const settled = window.setTimeout(strip, 250);
    window.addEventListener('hashchange', strip);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settled);
      window.removeEventListener('hashchange', strip);
    };
  }, []);

  const refresh = useCallback(async (merchant: string) => {
    const trace = await getCoreSessionTrace(merchant, sessionId);
    const quoteId = trace.session.quote_id;
    const quote = quoteId === undefined ? null : await getCoreQuote(merchant, quoteId);
    // The Mandate id is recovered from the trace rather than stored anywhere
    // client-side, which is also how an already-used grant resolves to a real
    // status instead of an unknown failure.
    const issued = trace.events.find((event) => event.type === 'mandate_issued');
    const mandate = issued?.mandate_id === undefined
      ? null
      : await getCoreMandate(merchant, sessionId, issued.mandate_id);

    // The most recent attempt is the one that matters; earlier attempts remain
    // visible in the trace as the separate facts they are.
    const requested = [...trace.events].reverse().find((event) => event.type === 'execution_requested');
    const attemptId = typeof requested?.payload.execution_attempt_id === 'string'
      ? requested.payload.execution_attempt_id
      : null;
    const execution = attemptId === null || mandate === null
      ? null
      : await getCoreExecution(merchant, sessionId, mandate.body.mandate_id, attemptId).catch(() => null);

    setLoad({ kind: 'ready', session: trace.session, events: trace.events, quote, mandate, execution });
  }, [sessionId]);

  useEffect(() => {
    if (merchantId === null) return;
    let cancelled = false;
    void (async () => {
      try {
        await refresh(merchantId);
      } catch (error) {
        if (cancelled) return;
        setLoad({
          kind: 'error',
          message: error instanceof CoreApiError && error.status === 404
            ? 'We could not find this offer. The link may be incorrect or the offer may no longer exist.'
            : 'We could not load this offer right now. Please try again shortly.',
        });
      }
    })();
    return () => { cancelled = true; };
  }, [merchantId, refresh]);

  /* The merchant's identity, fetched beside the offer rather than as part
   * of it. Presentation is mutable and hashless; a Quote is frozen at its
   * contract version. Loading them separately is what keeps a logo from
   * ever looking like part of what the buyer agreed to. Failure is silent
   * by construction -- `getPublicMerchantBrand` returns null -- because a
   * missing logo must never cost a buyer their offer. */
  useEffect(() => {
    if (merchantId === null) return;
    let cancelled = false;
    void (async () => {
      const found = await getPublicMerchantBrand(merchantId);
      if (!cancelled) setBrand(found);
    })();
    return () => { cancelled = true; };
  }, [merchantId]);

  /* Expiry is derived, so the countdown must be driven by a live clock. */
  useEffect(() => {
    if (load.kind !== 'ready' || load.quote === null) return;
    if (load.quote.status !== 'issued') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [load]);

  const authorize = useCallback(async () => {
    if (merchantId === null || load.kind !== 'ready' || load.quote === null) return;
    const grant = grantRef.current;
    if (grant === null) return;
    if (inFlightRef.current) return;

    inFlightRef.current = true;
    setAction({ kind: 'authorizing' });
    try {
      await authorizeCoreSession(merchantId, sessionId, load.quote.quote_id, grant, {
        idempotencyKey: `authorize:${sessionId}`,
      });
      // Spent. Drop the secret before the UI re-renders.
      grantRef.current = null;
      setHasGrant(false);
      await refresh(merchantId);
      setAction({ kind: 'idle' });
      inFlightRef.current = false;
    } catch (error) {
      const code = error instanceof CoreApiError ? error.code : 'UNKNOWN';
      if (code === 'AUTHORIZATION_ALREADY_USED') {
        // Not an unknown failure: the authorization exists. Show its real
        // outcome instead of an error.
        grantRef.current = null;
        setHasGrant(false);
        await refresh(merchantId).catch(() => undefined);
        setAction({ kind: 'idle' });
        inFlightRef.current = false;
        return;
      }
      grantRef.current = null;
      setHasGrant(false);
      await refresh(merchantId).catch(() => undefined);
      inFlightRef.current = false;
      setAction({
        kind: 'failed',
        message: {
          AUTHORIZATION_GRANT_EXPIRED: 'This authorization link has expired. Please start a new request.',
          AUTHORIZATION_GRANT_INVALID: 'This authorization link is not valid for this offer.',
          AUTHORIZATION_GRANT_REQUIRED: 'This authorization link is incomplete. Please reopen the original link.',
          AUTHORIZATION_QUOTE_MISMATCH: 'This offer changed since the link was created. Please start a new request.',
          MERCHANT_APPROVAL_REQUIRED: 'The merchant has not approved this offer yet.',
          QUOTE_EXPIRED: 'This offer has expired. Please start a new request.',
          CONTRACT_CHANGED: 'The merchant updated their terms since this offer was made. Please start a new request.',
        }[code] ?? 'We could not complete this authorization. Please start a new request.',
      });
    }
  }, [merchantId, load, sessionId, refresh]);

  /* ── missing merchant reference ── */
  if (merchantId === null && load.kind === 'loading') {
    return (
      <Shell>
        <div className="flex justify-center py-20">
          <div className="h-8 w-8 animate-pulse rounded-full bg-zinc-200" aria-hidden />
          <span className="sr-only">Loading</span>
        </div>
      </Shell>
    );
  }

  if (load.kind === 'loading') {
    return (
      <Shell>
        <div className="flex justify-center py-20">
          <div className="h-8 w-8 animate-pulse rounded-full bg-zinc-200" aria-hidden />
          <span className="sr-only">Loading</span>
        </div>
      </Shell>
    );
  }

  if (load.kind === 'error') {
    return (
      <Shell>
        <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-zinc-950">
          We couldn&apos;t open this offer
        </h1>
        <p className="mt-2 text-[14.5px] leading-relaxed text-zinc-500">{load.message}</p>
      </Shell>
    );
  }

  const { session, events, quote, mandate, execution } = load;
  const merchant = merchantId ?? session.merchant_id;
  const quoteExpiresAt = quote === null ? null : Date.parse(quote.expires_at);
  const lapsed = quoteExpiresAt !== null && now >= quoteExpiresAt;
  const authorized = quote !== null && quote.status === 'accepted';
  // Expiry is derived, so a Mandate past its TTL is still stored as `active`
  // until something lazily expires it. It must never be presented as usable.
  const mandateStatus = mandate === null ? null : effectiveMandateStatus(mandate, now);
  const mandateUsable = mandateStatus === 'active';
  const mandateSpent = mandateStatus === 'consumed';
  const mandateDead = mandateStatus === 'expired' || mandateStatus === 'revoked' || mandateStatus === 'lapsed';
  const awaitingReview = quote !== null && quote.status === 'needs_merchant_review';
  const offered = quote !== null && quote.status === 'issued';
  const rejected = quote !== null && quote.status === 'rejected';

  return (
    <Shell merchantId={merchant} brand={brand}>
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-zinc-950">
          {mandateSpent ? 'Offer completed' : authorized ? 'Offer authorized' : 'Your offer'}
        </h1>
        {offered && !lapsed && quoteExpiresAt !== null && (
          <span className="shrink-0 font-zolofy-mono text-[13px] tabular-nums text-zinc-400">
            {Math.max(0, Math.floor((quoteExpiresAt - now) / 60000))}:
            {String(Math.max(0, Math.floor(((quoteExpiresAt - now) % 60000) / 1000))).padStart(2, '0')} left
          </span>
        )}
      </div>
      <p className="mt-2 text-[14.5px] leading-relaxed text-zinc-500">
        Priced by {brand?.display_name ?? merchant}&apos;s own rules. Nothing here was estimated by an AI.
      </p>

      {/* ── state: no quote resolved ── */}
      {quote === null && (
        <Notice
          tone="warn"
          title="This request has not produced an offer"
          body={session.state === 'needs_input'
            ? 'Some details are still needed before this can be priced.'
            : 'This request could not be resolved into an offer.'}
        />
      )}

      {/* ── state 1: needs_merchant_review ── */}
      {awaitingReview && (
        <Notice
          tone="neutral"
          title="Awaiting merchant approval."
          body="This offer has been resolved from the merchant’s rules but the merchant has not approved it yet. There is nothing to authorize until they do."
        />
      )}

      {/* ── state 5: expired ── */}
      {offered && lapsed && (
        <Notice
          tone="warn"
          title="This offer has expired"
          body="Offers stay valid for a short window so the price shown is one the merchant can actually honor. A new resolution is required."
        />
      )}

      {rejected && (
        <Notice
          tone="warn"
          title="This offer was withdrawn"
          body="The merchant rejected this offer. A new resolution is required."
        />
      )}

      {/* ── state 4: authorized, reported against the mandate's real state ──
       *  Authorization is never reported as execution: an active mandate means
       *  authority exists, not that anything has been carried out. */}
      {authorized && mandateUsable && (
        <Notice
          tone="good"
          title="Buyer authorization recorded"
          body="These exact terms were authorized and a mandate was issued. The mandate is active, which means the merchant may act on it — it does not mean anything has been carried out yet."
        />
      )}

      {authorized && mandateSpent && (
        <Notice
          tone="good"
          title="Mandate used"
          body="This authorization was carried out and the mandate has been consumed. It cannot be used again."
        />
      )}

      {authorized && mandateDead && (
        <Notice
          tone="warn"
          title={mandateStatus === 'revoked' ? 'Mandate revoked' : 'Mandate expired'}
          body={mandateStatus === 'revoked'
            ? 'This authorization was withdrawn and is no longer usable. A new resolution and authorization are required.'
            : 'This authorization passed its expiry before it was used and is no longer usable. A new resolution and authorization are required.'}
        />
      )}

      {/* ── failure surfaced from an authorization attempt ── */}
      {action.kind === 'failed' && (
        <Notice tone="warn" title="Authorization not completed" body={action.message} />
      )}

      {/* ── the offer itself ── */}
      {quote !== null && (
        <>
          {Object.keys(quote.inputs).length > 0 && (
            <Card title="Your request">
              <ul className="divide-y divide-zinc-100">
                {Object.entries(quote.inputs).map(([key, value]) => (
                  <li key={key} className="flex items-baseline justify-between gap-3 px-5 py-2.5 text-[14px]">
                    <span className="capitalize text-zinc-500">{key.replace(/_/g, ' ')}</span>
                    <span className="font-medium text-zinc-900">{formatInputValue(value)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="How this was priced">
            <div className="divide-y divide-zinc-100">
              {quote.line_items.filter((line) => !(
                /* A zero line whose own quantity input is zero did not
                 * apply to this buyer at all — e.g. a per-child rate with
                 * no children. A zero line with a real quantity IS
                 * information ("included") and stays. */
                line.amount.amount_minor === 0
                && line.quantity_inputs.some((key) => quote.inputs[key] === 0)
              )).map((line) => (
                <div key={line.line_id} className="flex items-baseline justify-between gap-4 px-5 py-3">
                  <span className="min-w-0">
                    <span className="block text-[14.5px] text-zinc-900">{line.name}</span>
                    {line.unit_note !== undefined && (
                      <span className="block font-zolofy-mono text-[12px] text-zinc-400">{line.unit_note}</span>
                    )}
                  </span>
                  <span className="shrink-0 font-zolofy-mono text-[15px] tabular-nums text-zinc-900">
                    {money(line.amount.amount_minor, line.amount.currency)}
                  </span>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-4 px-5 py-3.5">
                <span className="text-[15px] font-medium text-zinc-950">Total</span>
                <span className="font-zolofy-mono text-[19px] font-semibold tabular-nums text-zinc-950">
                  {money(quote.total.amount_minor, quote.total.currency)}
                </span>
              </div>
            </div>
          </Card>

          <Card title="What this offer is bound to">
            <dl className="divide-y divide-zinc-100">
              <Row label="Merchant" value={merchant} literal />
              <Row label="Session" value={session.session_id} mono />
              <Row label="Contract" value={quote.contract_id} mono />
              <Row label="Contract version" value={String(quote.contract_version)} mono />
              <Row label="Quote" value={quote.quote_id} mono />
              <Row label="Amount" value={money(quote.total.amount_minor, quote.total.currency)} literal />
              <Row label="Quote status" value={quote.status.replace(/_/g, ' ')} />
              <Row
                label="Buyer authorization"
                value={authorized ? 'Authorized' : 'Not authorized'}
              />
              <Row label="Valid until" value={formatInstant(quote.expires_at)} />
              {mandate !== null && (
                <>
                  <Row label="Mandate" value={mandate.body.mandate_id} mono />
                  <Row label="Mandate status" value={mandateStatus ?? mandate.status} />
                  <Row label="Mandate expires" value={formatInstant(mandate.body.expires_at)} />
                </>
              )}
              <Row
                label="Execution"
                value={execution === null ? 'Not attempted' : execution.state.replace(/_/g, ' ')}
              />
              {execution !== null && (
                <>
                  <Row label="Execution attempt" value={execution.execution_attempt_id} mono />
                  <Row label="Adapter" value={execution.adapter_id} literal />
                  {execution.provider_reference !== undefined && (
                    <Row label="Provider reference" value={execution.provider_reference} mono />
                  )}
                  {execution.failure_code !== undefined && (
                    <Row label="Failure" value={execution.failure_code} literal />
                  )}
                </>
              )}
            </dl>
          </Card>
        </>
      )}

      {/* ── state 2 & 3: the authorize action ── */}
      {offered && !lapsed && hasGrant && mandate === null && (
        <div className="mt-5">
          <button
            type="button"
            onClick={() => void authorize()}
            disabled={action.kind === 'authorizing'}
            className="inline-flex h-12 w-full items-center justify-center rounded-lg px-5 text-[15px] font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
            style={{ backgroundColor: safeAccent(brand?.accent_color) }}
          >
            {action.kind === 'authorizing' ? 'Authorizing…' : 'Authorize'}
          </button>
          <p className="mt-2 text-center text-[12.5px] leading-relaxed text-zinc-400">
            Authorizing records that these exact terms were agreed to. It does not take payment.
          </p>
        </div>
      )}

      {offered && !lapsed && !hasGrant && action.kind === 'idle' && (
        <Notice
          tone="neutral"
          title="This view is read-only"
          body="This offer is open, but this link does not carry an authorization. Reopen the original link to authorize it."
        />
      )}

      <CommerceTraceTimeline events={events} mandate={mandate} now={now} />

      <p className="mt-4 text-[12px] leading-relaxed text-zinc-400">
        Buyer authorization records that these terms were authorized from this link. It is not a proof of identity.
      </p>
    </Shell>
  );
}

function Row({
  label, value, mono = false, literal = false,
}: { label: string; value: string; mono?: boolean; literal?: boolean }) {
  // `literal` marks values that are identifiers rather than prose: they are
  // never title-cased, because "walkthrough-inn" and "Walkthrough-Inn" are not
  // the same merchant.
  const tone = mono
    ? 'font-zolofy-mono text-[12.5px] text-zinc-500'
    : `font-medium text-zinc-900${literal ? '' : ' capitalize'}`;
  return (
    <div className="flex items-baseline justify-between gap-4 px-5 py-2.5 text-[14px]">
      <dt className="shrink-0 text-zinc-500">{label}</dt>
      <dd className={`min-w-0 truncate text-right ${tone}`}>{value}</dd>
    </div>
  );
}

/**
 * The merchant's own masthead.
 *
 * THIS IS THEIR OFFER, NOT OUR DOCUMENT. Everything identifying in this
 * header comes from that one merchant's Business Profile -- their name,
 * their location, their logo, their cover, their accent. A merchant who
 * has set none of it keeps the neutral treatment this page always had:
 * their slug and a typographic mark, never a stock photo and never
 * another business's identity.
 *
 * Zolofy is named once, small, at the foot of the page. The runtime that
 * priced this offer is worth stating; it is not worth the masthead.
 */
function Shell({
  children, merchantId, brand,
}: {
  children: React.ReactNode;
  merchantId?: string;
  brand?: PublicMerchantBrand | null;
}) {
  const name = brand?.display_name ?? merchantId;
  const accent = safeAccent(brand?.accent_color);
  return (
    <main className="min-h-dvh bg-[#FAFAF9] text-zinc-950 antialiased">
      {merchantId !== undefined && (
        <header className="border-b border-zinc-200 bg-white">
          {/* Cover art, when the merchant supplied one. Cropped to the 3:1
            * the Merchant Lab recommends, so what they designed for is what
            * renders. A thin accent rule under it carries their colour into
            * the page without tinting text or chrome. */}
          {brand?.cover_image !== undefined && (
            <div className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={brand.cover_image}
                alt=""
                className="block h-full w-full object-cover"
                style={{ aspectRatio: '3 / 1' }}
              />
              <div className="h-[3px] w-full" style={{ backgroundColor: accent }} aria-hidden />
            </div>
          )}
          <div className="mx-auto flex max-w-2xl items-center gap-3 px-5 py-5">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-[14px] font-semibold text-white"
              style={brand?.logo_image === undefined ? { backgroundColor: accent } : undefined}
              aria-hidden
            >
              {brand?.logo_image === undefined
                ? (name ?? merchantId).trim().charAt(0).toUpperCase() || '?'
                /* eslint-disable-next-line @next/next/no-img-element */
                : <img src={brand.logo_image} alt="" className="h-full w-full object-cover" />}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[16px] font-semibold tracking-[-0.01em] text-zinc-950">
                {name}
              </span>
              <span className="block truncate text-[12.5px] text-zinc-400">
                {brand?.location ?? 'OpenCommerce offer'}
              </span>
            </span>
          </div>
        </header>
      )}
      <div className="mx-auto max-w-2xl px-5 py-9">{children}</div>
      {merchantId !== undefined && (
        <p className="mx-auto max-w-2xl px-5 pb-9 text-[11px] font-medium uppercase tracking-[0.09em] text-zinc-400">
          Powered by Zolofy
        </p>
      )}
    </main>
  );
}
