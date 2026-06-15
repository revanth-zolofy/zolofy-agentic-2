'use client';

import { type ReactNode, useRef, useState } from 'react';
import { Car, CheckCircle, ChevronDown, Clock, Copy, Settings, Snowflake, Sparkles, Wrench, Zap } from 'lucide-react';

type Props = {
  proof: Record<string, unknown>;
  standingPolicyLimit?: number;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function categoryVisual(text: string): { icon: ReactNode; bg: string } {
  const t = text.toLowerCase();
  if (/(hvac|ac\b|air|cool)/.test(t)) return { icon: <Snowflake className="h-5 w-5 text-[#3A8FE0]" />, bg: '#EAF3FD' };
  if (/(plumb|pipe|water|leak)/.test(t)) return { icon: <Wrench className="h-5 w-5 text-[#D97B1F]" />, bg: '#FFF4E2' };
  if (/clean/.test(t)) return { icon: <Sparkles className="h-5 w-5 text-[#7B5CF7]" />, bg: '#F3EEFD' };
  if (/(car|rental|drive|transport)/.test(t)) return { icon: <Car className="h-5 w-5 text-[#1DB954]" />, bg: '#EAF8F3' };
  if (/(electric|power)/.test(t)) return { icon: <Zap className="h-5 w-5 text-[#D4A017]" />, bg: '#FFF8E1' };
  return { icon: <Settings className="h-5 w-5 text-[#636366]" />, bg: '#F2F2F7' };
}

function formatValidUntil(value: unknown): string {
  if (typeof value !== 'string' || !value) return '15 min window';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '15 min window';
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

function truncate(id: string, max = 20): string {
  return id.length > max ? id.slice(0, max) + '…' : id;
}

export default function WorkOrderProofCard({ proof, standingPolicyLimit }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const provider = asObject(proof.provider);
  const product = (proof.product ?? provider?.service ?? proof.issue_summary ?? 'Work order') as string;
  const vendor = (proof.vendor ?? proof.storeName ?? provider?.name) as string | undefined;
  const price = (proof.price ?? proof.amount ?? proof.amountAED) as number | undefined;
  const currency = (proof.currency as string | undefined) ?? 'AED';
  const eta = (proof.eta_minutes ?? provider?.eta_minutes) as number | undefined;
  const sig = proof.merchant_authorization as string | undefined;
  const signed = Boolean(sig && sig !== 'demo-unsigned-mandate');
  const traceId = (proof.trace_id ?? proof.mandate_id ?? proof.dispatch_id) as string | undefined;
  const traceSha256 = proof.trace_sha256 as string | undefined;
  const dispatchId = proof.dispatch_id as string | undefined;
  const state = proof.current_state as string | undefined;
  const approvalSource = proof.approval_source as string | undefined;
  const validUntil = proof.expires_at ?? proof.mandate_expires_at;

  const visual = categoryVisual(`${product} ${(proof.category as string | undefined) ?? ''}`);

  function copyTrace() {
    if (!traceId) return;
    void navigator.clipboard?.writeText(traceId).catch(() => {});
    setCopied(false);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    requestAnimationFrame(() => {
      setCopied(true);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <section aria-label="Signed work order proof">
      <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8E8E93]">
        Signed Work Order Proof
      </h3>
      <div className="z-card-rise relative rounded-[20px] bg-white p-4 shadow-[0_4px_24px_rgba(0,0,0,0.08)]">
        {/* Header row */}
        <div className="flex items-start gap-3">
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]"
            style={{ background: visual.bg }}
            aria-hidden
          >
            {visual.icon}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold text-[#1C1C1E]">{product}</div>
            {vendor && (
              <div className="mt-0.5 flex items-center gap-1 text-[12px] text-[#636366]">
                <span className="truncate">{vendor}</span>
                <CheckCircle className="h-3.5 w-3.5 shrink-0 text-[#1DB954]" strokeWidth={2.4} aria-hidden />
              </div>
            )}
          </div>
          <div className="shrink-0 text-right">
            {price !== undefined && (
              <div className="text-[16px] font-bold leading-tight" style={{ color: '#1DB954' }}>
                {currency} {price.toFixed(0)}
              </div>
            )}
            {eta != null && <div className="text-[12px] text-[#8E8E93]">ETA {eta} min</div>}
          </div>
        </div>

        {/* Badges */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {signed && (
            <span className="rounded-full border border-[#1DB954]/45 px-2.5 py-1 text-[11px] font-semibold text-[#1DB954]">
              RS256
            </span>
          )}
          {approvalSource === 'standing_policy' && standingPolicyLimit != null && (
            <span className="rounded-full border border-[#5856D6]/40 px-2.5 py-1 text-[11px] font-semibold text-[#5856D6]">
              Standing policy · AED {standingPolicyLimit}
            </span>
          )}
          {state && (
            <span className="rounded-full bg-[#1DB954] px-2.5 py-1 text-[11px] font-semibold text-white">
              {state.replace(/_/g, ' ').toUpperCase()}
            </span>
          )}
        </div>

        {/* Verify */}
        {signed && (
          <a
            href="/.well-known/ucp-keys"
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-block text-[12px] font-semibold underline underline-offset-2"
            style={{ color: '#3D3BF3' }}
          >
            Verify signature →
          </a>
        )}

        {/* Valid until / trace id */}
        <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[#F2F2F7] pt-3">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#AEAEB2]">
              Valid until
            </div>
            <div className="mt-1 flex items-center gap-1 text-[10px] font-medium text-[#1C1C1E]">
              <Clock className="h-3 w-3 shrink-0 text-[#8E8E93]" strokeWidth={1.8} aria-hidden />
              <span className="truncate">{formatValidUntil(validUntil)}</span>
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#AEAEB2]">
              Trace ID
            </div>
            {traceId && (
              <button
                type="button"
                onClick={copyTrace}
                aria-label="Copy trace ID"
                className="mt-1 flex w-full items-center gap-1 text-left transition duration-200 ease-out active:scale-[0.98]"
              >
                <span className="truncate font-mono text-[11px] text-[#636366]">
                  {truncate(traceId)}
                </span>
                <Copy className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" strokeWidth={1.8} aria-hidden />
              </button>
            )}
          </div>
        </div>

        {/* Copied toast */}
        {copied && (
          <span className="z-toast pointer-events-none absolute right-4 top-3 rounded-full bg-[#1C1C1E] px-3 py-1.5 text-[11px] font-semibold text-white">
            Copied!
          </span>
        )}

        {/* Technical proof & signature */}
        <div className="mt-3 border-t border-[#F2F2F7] pt-2">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="flex w-full items-center justify-between py-1 text-[12px] font-medium text-[#636366] transition duration-200 ease-out"
          >
            Technical proof &amp; signature
            <ChevronDown
              className={`h-4 w-4 text-[#AEAEB2] transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
              strokeWidth={2}
              aria-hidden
            />
          </button>
          <div className="z-proof-grid" data-open={expanded}>
            <div>
              <dl className="mt-1.5 space-y-1.5 rounded-xl bg-[#F8F8FA] p-3 text-[11px]">
                {traceId && (
                  <div className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#8E8E93]">trace_id</dt>
                    <dd className="truncate font-mono text-[#636366]">{traceId}</dd>
                  </div>
                )}
                {traceSha256 && (
                  <div className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#8E8E93]">SHA-256</dt>
                    <dd className="truncate font-mono text-[#636366]">{truncate(traceSha256, 28)}</dd>
                  </div>
                )}
                {dispatchId && (
                  <div className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#8E8E93]">dispatch_id</dt>
                    <dd className="truncate font-mono text-[#636366]">{truncate(dispatchId, 28)}</dd>
                  </div>
                )}
                {approvalSource && (
                  <div className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#8E8E93]">approval</dt>
                    <dd className="text-right text-[#636366]">{approvalSource.replace(/_/g, ' ')}</dd>
                  </div>
                )}
                {sig && (
                  <div className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#8E8E93]">signature</dt>
                    <dd className="truncate font-mono text-[#636366]">…{sig.slice(-24)}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-3 pt-0.5">
                  <dt className="shrink-0 text-[#8E8E93]">verify</dt>
                  <dd className="truncate" style={{ color: '#3D3BF3' }}>
                    zolofy.co/.well-known/ucp-keys
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
