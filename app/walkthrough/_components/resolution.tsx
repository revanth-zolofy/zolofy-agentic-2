'use client';

/* ------------------------------------------------------------------ */
/*  Stages 01 and 02 — the buyer's request, and what the merchant's    */
/*  rules answer.                                                      */
/*                                                                     */
/*  These are one component because they are one act: the nights       */
/*  control and the resolved amount are the same fact seen from either */
/*  side, and splitting them would mean lifting state above both for   */
/*  no gain.                                                           */
/*                                                                     */
/*  Every price shown here comes back from the real Core resolver run  */
/*  against the merchant's published Contract. Nothing is computed in  */
/*  this file, and nothing is written anywhere: the action it calls is */
/*  a pure function behind a server boundary.                          */
/* ------------------------------------------------------------------ */

import { useEffect, useRef, useState, useTransition } from 'react';

import { money } from '../_lib/format';
import type { SafeContract } from '../_lib/projection';
import { resolveNights, type ResolveOutcome } from '../_lib/resolve-action';
import Stage from './stage';

/** The story's request. Also the canonical recorded session's intent. */
const INTENT = 'I need a room for 3 nights.';
const CANONICAL_NIGHTS = 3;

function unitPrice(totalMinor: number, quantity: number): number | null {
  if (quantity <= 0) return null;
  if (totalMinor % quantity !== 0) return null;
  return totalMinor / quantity;
}

export default function Resolution({
  contract,
  initial,
}: {
  readonly contract: SafeContract;
  /** Resolved on the server for the canonical 3 nights, so the page's first
   *  paint already carries a real price rather than a spinner. */
  readonly initial: ResolveOutcome;
}) {
  const field = contract.inputs.find((input) => input.key === 'nights') ?? contract.inputs[0];
  const min = field?.min ?? 1;
  const max = field?.max ?? 30;

  /* The field holds text, not a number. Clearing it and typing an
   * out-of-range value are both real requests, and both are sent to the
   * resolver as they are: correcting them here would replace the merchant's
   * constraint with a message this page made up. */
  const [raw, setRaw] = useState(String(CANONICAL_NIGHTS));
  const [outcome, setOutcome] = useState<ResolveOutcome>(initial);
  const [pending, startTransition] = useTransition();
  const [recomputed, setRecomputed] = useState(false);
  const firstRender = useRef(true);

  const parsed = raw.trim() === '' ? null : Number.parseInt(raw, 10);
  const nights = parsed === null || Number.isNaN(parsed) ? null : parsed;

  // Re-resolve whenever the requirement changes. The server action is pure,
  // so this is safe to run on every keystroke without persisting anything.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    startTransition(async () => {
      const next = await resolveNights(nights);
      setOutcome(next);
      setRecomputed(true);
    });
  }, [nights]);

  const resolved = outcome.kind === 'resolved' ? outcome : null;
  const line = resolved?.lineItems[0] ?? null;
  const unit = line === null || nights === null ? null : unitPrice(line.amount.amountMinor, nights);

  /* Core's own words for why nothing could be priced. Narrowed here rather
   * than inside JSX, so the refusal branch never has to guess its shape. */
  const refusals: readonly string[] =
    outcome.kind === 'unresolvable'
      ? outcome.reasons
      : outcome.kind === 'missing_inputs'
        ? outcome.missing.map((label) => `${label} is required.`)
        : [];

  const step = (delta: number) =>
    setRaw(String(Math.min(max, Math.max(min, (nights ?? CANONICAL_NIGHTS) + delta))));

  return (
    <>
      <Stage
        id="buyer-request"
        n="01"
        eyebrow="Buyer request"
        kind="live"
        title="What the buyer actually asked for."
      >
        <figure className="mt-7 m-0">
          <blockquote className="border-l-2 border-[color:var(--wt-accent-border)] pl-6 text-[clamp(1.1875rem,2.1vw,1.625rem)] font-medium leading-[1.32] tracking-[-0.024em] text-[color:var(--wt-text)]">
            &ldquo;{INTENT}&rdquo;
          </blockquote>
          <figcaption className="wt-body mt-6 max-w-[52ch]">
            The AI agent interprets that sentence and turns it into the requirement the merchant
            actually prices on. Interpreting is all it does — it does not decide what the stay
            costs.
          </figcaption>
        </figure>

        <div className="wt-panel mt-8 max-w-[30rem] overflow-hidden">
          <div className="wt-panel-head">
            <span>Structured requirement</span>
            <span className="wt-mono normal-case tracking-normal">{contract.contractId}</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 p-5">
            <label htmlFor="wt-nights" className="min-w-0">
              <span className="block text-[15px] font-medium tracking-[-0.012em] text-[color:var(--wt-text)]">
                {field?.label ?? 'Nights'}
              </span>
              <span className="mt-0.5 block text-[12px] text-[color:var(--wt-text-3)]">
                {field?.prompt ?? 'How many nights?'} · {min}&ndash;{max}
              </span>
            </label>

            <div className="wt-nights">
              <button
                type="button"
                className="wt-nights__btn"
                onClick={() => step(-1)}
                disabled={nights !== null && nights <= min}
                aria-label="One night fewer"
              >
                &minus;
              </button>
              <input
                id="wt-nights"
                className="wt-nights__field"
                type="number"
                inputMode="numeric"
                value={raw}
                min={min}
                max={max}
                onChange={(event) => setRaw(event.target.value)}
              />
              <button
                type="button"
                className="wt-nights__btn"
                onClick={() => step(1)}
                disabled={nights !== null && nights >= max}
                aria-label="One night more"
              >
                +
              </button>
            </div>
          </div>
          <p className="border-t border-[color:var(--wt-border)] px-5 py-3 text-[12px] leading-relaxed text-[color:var(--wt-text-4)]">
            Nights is the only requirement this merchant&rsquo;s contract prices on. Guests and room
            type are part of the sentence, not part of the commercial logic — so they are not
            invented here as inputs.
          </p>
        </div>

        <p className="wt-eyebrow wt-eyebrow--accent mt-8">
          Resolve with merchant rules <span aria-hidden>&darr;</span>
        </p>
      </Stage>

      <Stage
        id="resolved-offer"
        n="02"
        eyebrow="Resolved offer"
        kind="live"
        title="What the merchant&rsquo;s rules answer."
        emphasis
      >
        <div className="wt-offer mt-7 max-w-[38rem]">
          <div className="wt-offer__bar" aria-hidden />
          <div className="wt-panel-head !border-b-[color:var(--wt-accent-border)] !bg-[color:var(--wt-accent-soft)] !text-[color:var(--wt-accent-ink)]">
            <span>{contract.merchantId.replace(/-/g, ' ')}</span>
            <span className="wt-mono normal-case tracking-normal" aria-live="polite">
              {pending
                ? 'resolving…'
                : outcome.kind === 'resolved'
                  ? 'resolved'
                  : outcome.kind === 'unavailable'
                    ? 'unavailable'
                    : 'unresolvable'}
            </span>
          </div>

          <div className="p-6 sm:p-8">
            {resolved !== null && line !== null ? (
              <>
                <p className="text-[17px] font-medium tracking-[-0.02em] text-[color:var(--wt-text)]">
                  {line.name}
                </p>
                <p className="wt-mono mt-1.5 text-[13px] text-[color:var(--wt-text-3)]">
                  {nights ?? ''} night{nights === 1 ? '' : 's'}
                  {unit === null ? '' : ` × ${money({ amountMinor: unit, currency: line.amount.currency })}`}
                </p>

                <p className="mt-6 flex items-baseline gap-3">
                  <span
                    className="wt-amount"
                    data-recomputed={recomputed ? 'true' : 'false'}
                    key={resolved.total.amountMinor}
                  >
                    {money(resolved.total)}
                  </span>
                  <span className="wt-mono text-[14px] text-[color:var(--wt-text-3)]">
                    {resolved.total.currency}
                  </span>
                </p>
              </>
            ) : outcome.kind === 'unavailable' ? (
              <p className="text-[15px] leading-relaxed text-[color:var(--wt-text-2)]">
                Live commerce resolution temporarily unavailable.
              </p>
            ) : (
              <>
                <p className="text-[15px] font-medium tracking-[-0.015em] text-[color:var(--wt-text)]">
                  No offer can be produced for this requirement.
                </p>
                <ul className="mt-3 list-none space-y-1.5 p-0">
                  {refusals.map((reason) => (
                    <li
                      key={reason}
                      className="wt-mono text-[12.5px] leading-relaxed text-[color:var(--wt-execution)]"
                    >
                      {reason}
                    </li>
                  ))}
                </ul>
                <p className="mt-4 text-[12.5px] leading-relaxed text-[color:var(--wt-text-4)]">
                  That refusal is the merchant&rsquo;s own constraint, returned by the resolver. It is
                  not a validation message written for this page.
                </p>
              </>
            )}
          </div>

          {resolved !== null && line !== null && (
            <dl className="border-t border-[color:var(--wt-border)]">
              <div className="wt-kv">
                <dt>Pricing source</dt>
                <dd className="wt-mono min-w-0 text-right">
                  Merchant Commerce Contract v{resolved.contractVersion}
                </dd>
              </div>
              <div className="wt-kv">
                <dt>Rules applied</dt>
                <dd className="wt-mono min-w-0 break-words text-right">
                  {line.appliedRules.length === 0 ? '—' : line.appliedRules.join(', ')}
                </dd>
              </div>
              <div className="wt-kv">
                <dt>Priced on</dt>
                <dd className="wt-mono truncate">{line.quantityInputs.join(', ')}</dd>
              </div>
            </dl>
          )}
        </div>

        <p className="mt-8 max-w-[36ch] text-[clamp(1.0625rem,1.7vw,1.375rem)] font-medium leading-[1.32] tracking-[-0.026em] text-[color:var(--wt-text)]">
          Price calculated by merchant logic &mdash;{' '}
          <span className="text-[color:var(--wt-accent-ink)]">not by the model.</span>
        </p>

        <p className="wt-body mt-6 max-w-[54ch]">
          Change the number of nights and the amount is recomputed by the same deterministic
          resolver Core uses to create a Quote. Nothing is estimated, and nothing is stored:
          resolving is free, and it commits no one to anything.
        </p>
      </Stage>
    </>
  );
}
