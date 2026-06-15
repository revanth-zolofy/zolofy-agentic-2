'use client';

import { useState } from 'react';

type Props = {
  proof: Record<string, unknown>;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function truncate(id: string, max = 22): string {
  return id.length > max ? id.slice(0, max) + '…' : id;
}

function CheckIcon({ tone }: { tone: 'green' | 'blue' }) {
  const color = tone === 'green' ? '#1D9E75' : '#3182CE';
  const bg = tone === 'green' ? '#EAF8F3' : '#E8F1FD';
  return (
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
      style={{ background: bg, color }}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]">
        <path d="m5 12.5 4.2 4.2L19 6.5" />
      </svg>
    </span>
  );
}

export default function ResultCard({ proof }: Props) {
  const [open, setOpen] = useState(false);

  const provider = asObject(proof.provider);
  const mandateId = proof.mandate_id as string | undefined;
  const traceId = proof.trace_id as string | undefined;
  const traceSha256 = proof.trace_sha256 as string | undefined;
  const sig = proof.merchant_authorization as string | undefined;
  const dispatchId = proof.dispatch_id as string | undefined;
  const state = proof.current_state as string | undefined;
  const approvalSource = proof.approval_source as string | undefined;

  const product = (proof.product ?? provider?.service ?? proof.issue_summary) as string | undefined;
  const vendor = (proof.vendor ?? proof.storeName ?? proof.merchant ?? provider?.name) as
    | string
    | undefined;
  const price = (proof.price ?? proof.amount ?? proof.amountAED) as number | undefined;
  const currency = (proof.currency as string | undefined) ?? 'AED';
  const eta = (proof.eta_minutes ?? provider?.eta_minutes) as number | undefined;

  // Green = property-issue / work-order proof; blue = booking proof.
  const tone: 'green' | 'blue' = proof.issue_summary || approvalSource ? 'green' : 'blue';
  const id = traceId ?? mandateId ?? dispatchId;
  const autoApproved = approvalSource === 'standing_policy';
  const hasTechnical = Boolean(sig || traceSha256 || id);

  return (
    <div className="z-card-rise rounded-[20px] bg-white p-4 shadow-[0_4px_24px_rgba(0,0,0,0.08)]">
      <div className="flex items-start gap-3">
        <CheckIcon tone={tone} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-[#1C1C1E]">
            {product ?? 'Authorized'}
          </div>
          {vendor && <div className="mt-0.5 truncate text-[13px] text-[#8E8E93]">{vendor}</div>}
          <div className="mt-1.5 text-[14px] text-[#1C1C1E]">
            {price !== undefined && (
              <span className="font-semibold">
                {currency} {price.toFixed(0)}
              </span>
            )}
            {price !== undefined && eta != null && <span className="text-[#C7C7CC]"> · </span>}
            {eta != null && <span className="text-[#8E8E93]">ETA {eta} min</span>}
          </div>
        </div>
      </div>

      {/* Badges */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {sig && sig !== 'demo-unsigned-mandate' && (
          <span className="rounded-full bg-[#EAF8F3] px-2.5 py-1 text-[10px] font-semibold text-[#1D9E75]">
            RS256
          </span>
        )}
        {autoApproved && (
          <span className="rounded-full bg-[#E8F1FD] px-2.5 py-1 text-[10px] font-semibold text-[#3182CE]">
            Auto-approved
          </span>
        )}
        {!autoApproved && approvalSource && (
          <span className="rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[10px] font-semibold text-[#636366]">
            {approvalSource.replace(/_/g, ' ')}
          </span>
        )}
        {state && (
          <span className="rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[10px] font-semibold text-[#636366]">
            {state.replace(/_/g, ' ')}
          </span>
        )}
      </div>

      {/* Verify link */}
      {sig && sig !== 'demo-unsigned-mandate' && (
        <a
          href="/.well-known/ucp-keys"
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-block text-[12px] font-semibold text-[#5B5BD6] underline underline-offset-2"
        >
          Verify signature →
        </a>
      )}

      {/* Expandable technical proof */}
      {hasTechnical && (
        <div className="mt-3 border-t border-[#F2F2F7] pt-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="flex w-full items-center justify-between py-1 text-[12px] font-semibold text-[#8E8E93]"
          >
            View technical proof
            <span className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} aria-hidden>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4">
                <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </button>
          <div className="z-proof-grid" data-open={open}>
            <div>
              <dl className="mt-1.5 space-y-1.5 rounded-xl bg-[#F8F8FA] p-3 text-[11px]">
                {id && (
                  <div className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#8E8E93]">{traceId ? 'trace_id' : 'mandate_id'}</dt>
                    <dd className="truncate font-mono text-[#636366]">{truncate(id)}</dd>
                  </div>
                )}
                {traceSha256 && (
                  <div className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#8E8E93]">SHA-256</dt>
                    <dd className="truncate font-mono text-[#636366]">{truncate(traceSha256)}</dd>
                  </div>
                )}
                {dispatchId && (
                  <div className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#8E8E93]">dispatch_id</dt>
                    <dd className="truncate font-mono text-[#636366]">{truncate(dispatchId)}</dd>
                  </div>
                )}
                {sig && sig !== 'demo-unsigned-mandate' && (
                  <div className="flex justify-between gap-3">
                    <dt className="shrink-0 text-[#8E8E93]">Signature</dt>
                    <dd className="truncate font-mono text-[#636366]">…{sig.slice(-10)}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-3 pt-0.5">
                  <dt className="shrink-0 text-[#8E8E93]">Verify</dt>
                  <dd className="truncate text-[#5B5BD6]">zolofy.co/.well-known/ucp-keys</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
