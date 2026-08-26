'use client';

/* ------------------------------------------------------------------ */
/*  THE COMMERCE CANVAS                                                 */
/*                                                                     */
/*  A purchase assembling itself, not a cart and not a results list.    */
/*                                                                     */
/*  Two tiers, and the weight between them is the product law:          */
/*                                                                     */
/*    WHAT YOU    - what the conversation understood. Unadorned. No     */
/*    ASKED FOR     card, no border, no colour. Understanding is not    */
/*                  authority, so it does not get to look authoritative.*/
/*                                                                     */
/*    YOUR OFFER  - what the merchant's own rules computed. The only    */
/*                  elevated, accented, weighted element on the page.   */
/*                                                                     */
/*  Nothing the model SAID is rendered here. The model's prose lives on */
/*  the left and it is never shown a price to say in the first place.   */
/*                                                                     */
/*  Fully merchant-agnostic: every label, option name, image and        */
/*  grouping is derived from one merchant's published contract and one  */
/*  merchant's Business Profile. There is no branch anywhere in this    */
/*  file on which merchant is being shopped, and no content of its own. */
/* ------------------------------------------------------------------ */

import { useEffect, useRef, useState } from 'react';
import type { CommercialResult, ResolutionResult } from '../../../packages/opencommerce-core/src/index';
import type { VibeContractView, VibeInputView } from '../../opencommerce/_lib/vibe-contract-view';

export type CanvasRequirements = Readonly<Record<string, string | number | boolean>>;

export function formatMoney(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency, maximumFractionDigits: 2,
    }).format(amountMinor / 100);
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}

function optionLabel(input: VibeInputView, value: string | number | boolean): string {
  if (input.type === 'select') {
    return (input.options ?? []).find((o) => o.value === value)?.label ?? String(value);
  }
  return String(value);
}

/**
 * The buyer's configuration, shaped for reading rather than auditing.
 *
 * A canvas that lists every declared input as a label/value row is an
 * admin panel. This groups the same information the way a person would
 * describe their own purchase: the headline choice, the scale of it, and
 * the extras, each derived generically from the contract's own input
 * kinds rather than from any knowledge of this merchant.
 */
type StayShape = {
  readonly headline: { key: string; text: string } | null;
  readonly scale: readonly { key: string; text: string }[];
  readonly facets: readonly { key: string; text: string }[];
};

/**
 * THE IMAGE THE RESOLVER CHOSE.
 *
 * Not the option the buyer clicked, and emphatically not anything the
 * model said: `line_items[].offering_id` is the offering the deterministic
 * resolver actually selected after every merchant rule ran. Keying media
 * off it means the picture and the price always describe the same
 * offering, including when a rule -- not the buyer -- decided which one it
 * would be.
 *
 * The first priced line wins, because that is the offering the total is
 * mostly made of. Add-on lines follow it in `line_items` order and appear
 * as their own smaller entries.
 */
function resolvedMedia(
  view: VibeContractView,
  resolved: CommercialResult | null,
): { readonly offeringId: string; readonly imageUrl: string } | null {
  if (resolved === null) return null;
  for (const line of resolved.line_items) {
    const media = view.offering_media[line.offering_id];
    if (media?.image_url !== undefined) {
      return { offeringId: line.offering_id, imageUrl: media.image_url };
    }
  }
  return null;
}

/**
 * The buyer's request, as its individual parts.
 *
 * Used ONLY once an offer exists. Before that the full interpreted tier is
 * the whole story and gets room; after it, the resolved offer is the story
 * and the request becomes the quiet caption above it -- present, so the
 * distinction between what was asked and what the merchant resolved never
 * disappears, but no longer competing for attention with it.
 *
 * Deliberately NOT a duplicate of the offer's contents: it is the request,
 * in the buyer's own terms, not a restatement of the resolved line items.
 */
function requestParts(shape: StayShape): readonly { key: string; text: string }[] {
  return [
    ...(shape.headline === null ? [] : [shape.headline]),
    ...shape.scale,
    ...shape.facets,
  ].filter((part) => part.text !== '');
}

/**
 * A value the buyer can take back.
 *
 * This exists on the REQUEST tier and nowhere else. There is deliberately
 * no "remove" on a line item below: line items are what the merchant's
 * rules produced, and a consequence is not editable. Take back what you
 * asked for and let the rules re-decide — including deciding the result is
 * now impossible.
 *
 * The mark sits at rest rather than appearing on hover, because hover does
 * not exist on a phone and a removable value nobody can tell is removable
 * is just a label. It is faint until approached, so the tier stays a
 * statement of the request rather than a row of controls.
 *
 * A real <button>, so the whole interaction works from the keyboard, and
 * its accessible name says what would go.
 */
function Removable({
  text, className, disabled, onRemove,
}: {
  readonly text: string;
  readonly className: string;
  readonly disabled: boolean;
  readonly onRemove: (() => void) | undefined;
}) {
  if (onRemove === undefined) return <span className={className}>{text}</span>;
  return (
    <button
      type="button"
      className={`${className} vibe__removable`}
      disabled={disabled}
      aria-label={`Remove ${text}`}
      onClick={onRemove}
    >
      <span>{text}</span>
      <span className="vibe__removable-x" aria-hidden>&times;</span>
    </button>
  );
}

/** The one control that puts a whole revision back. */
function UndoButton({
  label, disabled, onUndo,
}: {
  readonly label: string | null;
  readonly disabled: boolean;
  readonly onUndo: () => void;
}) {
  if (label === null) return null;
  return (
    <button
      type="button"
      className="vibe__undo"
      disabled={disabled}
      aria-label="Undo the last change to your request"
      title={`Goes back to before “${label.slice(0, 80)}”`}
      onClick={onUndo}
    >
      <span aria-hidden>&#8617;</span> Undo
    </button>
  );
}

function shapeStay(view: VibeContractView, requirements: CanvasRequirements): StayShape {
  const present = view.inputs.filter((input) =>
    Object.prototype.hasOwnProperty.call(requirements, input.key));

  /* The headline is the first SELECT the buyer has chosen: the single
   * decision that most defines what they are buying. */
  const headlineInput = present.find((input) => input.type === 'select');
  const headline = headlineInput === undefined
    ? null
    : { key: headlineInput.key, text: optionLabel(headlineInput, requirements[headlineInput.key]!) };

  /* Integers are the scale of the purchase: seats, units, quantity. */
  const scale = present
    .filter((input) => input.type === 'integer' && requirements[input.key] !== 0)
    .map((input) => ({
      key: input.key,
      text: `${requirements[input.key]} ${input.label.toLowerCase()}`,
    }));

  /* Remaining selects, plus every switched-on option. A boolean left
   * false is not a choice the buyer made, so it is not shown. */
  const facets = present
    .filter((input) => input !== headlineInput)
    .filter((input) => input.type !== 'integer')
    .filter((input) => requirements[input.key] !== false)
    .map((input) => ({
      key: input.key,
      text: input.type === 'boolean'
        ? (input.enables?.label ?? input.label)
        : optionLabel(input, requirements[input.key]!),
    }));

  return { headline, scale, facets };
}

/** Merchant-facing wording for a refusal, without inventing a reason.
 *  Core reports which offering type could not be satisfied but not which
 *  rule excluded it, so this renames the type and stops there. */
function adjustmentHint(
  reasons: readonly { readonly code: string; readonly detail: string; readonly offering_type?: string }[],
  view: VibeContractView,
): string {
  const named = reasons
    .map((reason) => (reason.offering_type === undefined
      ? undefined
      : view.offering_labels[reason.offering_type]))
    .find((label): label is string => label !== undefined);
  if (named !== undefined) {
    return `No ${named.toLowerCase()} ${view.merchant_name} offers matches everything together. `
      + 'Adjusting one choice on the left should resolve it.';
  }
  return reasons[0]?.detail ?? 'Adjusting one of your choices should resolve it.';
}

/**
 * The resolved offering's image, cross-faded when the offering changes.
 *
 * Two layers rather than one `src` swap, for a reason that matters on a
 * slow connection: replacing `src` blanks the element while the new file
 * downloads, so a repriced offer flashes empty at exactly the moment the
 * buyer is looking at it. Here the outgoing image holds its place until
 * the incoming one has actually decoded, and only then fades.
 *
 * No spring library is installed, and none is warranted: this is a
 * cross-fade, not a gesture. Nothing here tracks a finger, so there is no
 * velocity to hand off and no reason to overshoot -- a critically damped
 * feel is simply a short ease with no bounce. It stays interruptible in
 * the way that matters: a second change mid-fade promotes whatever is
 * currently on screen to the outgoing layer, so the animation always
 * starts from the presented value rather than snapping to a stale one.
 */
function ResolvedOfferingImage({
  media, label,
}: {
  readonly media: { readonly offeringId: string; readonly imageUrl: string } | null;
  readonly label: string;
}) {
  const [shown, setShown] = useState(media);
  const [outgoing, setOutgoing] = useState<typeof media>(null);

  useEffect(() => {
    if (media?.offeringId === shown?.offeringId) return;
    let cancelled = false;
    const promote = () => {
      if (cancelled) return;
      /* Whatever is on screen right now becomes the outgoing layer -- not
       * whatever the last settled state was. That is what keeps a rapid
       * second change from jumping. */
      setOutgoing(shown);
      setShown(media);
    };
    if (media === null) { promote(); return () => { cancelled = true; }; }

    /* Wait for decode so the swap never shows a half-painted image. */
    const image = new Image();
    image.src = media.imageUrl;
    void (image.decode ? image.decode().then(promote).catch(promote) : promote());
    return () => { cancelled = true; };
  }, [media, shown]);

  useEffect(() => {
    if (outgoing === null) return undefined;
    const timer = setTimeout(() => setOutgoing(null), 420);
    return () => clearTimeout(timer);
  }, [outgoing]);

  if (shown === null && outgoing === null) return null;

  return (
    <div className="vibe__offer-media">
      {outgoing !== null && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img key={outgoing.offeringId} className="vibe__offer-media-layer vibe__offer-media-layer--out"
          src={outgoing.imageUrl} alt="" aria-hidden />
      )}
      {shown !== null && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img key={shown.offeringId} className="vibe__offer-media-layer vibe__offer-media-layer--in"
          src={shown.imageUrl} alt={label} />
      )}
    </div>
  );
}

/** How long this offer holds, from the contract's own TTL. The resolver
 *  never reads a clock, so this is a duration the merchant declared, not a
 *  countdown against wall time. */
function offerHold(seconds: number): string {
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600;
    return `${hours} hour${hours === 1 ? '' : 's'}`;
  }
  const minutes = Math.round(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/**
 * The offering's name and its provenance, on one line.
 *
 * Rendered OVER the image when the merchant supplied one, and in the card
 * body when they did not. Same element, same meaning, two homes -- because
 * a name floating over nothing is not a design, and a merchant with no
 * photography still gets a complete card built from their own material.
 *
 * Over the image it is set on a scrim rather than plain text on a
 * photograph: merchant imagery is arbitrary and a caption that is legible
 * on a dark lagoon is invisible on a white sand beach. The scrim is the
 * solid layer that carries the contrast, so the text itself never has to
 * be tinted to survive whatever picture arrives.
 */
function OfferHead({ name, over }: {
  readonly name: string | undefined;
  readonly over: boolean;
}) {
  return (
    <div className={`vibe__offer-head${over ? ' vibe__offer-head--over' : ''}`}>
      {name !== undefined && <p className="vibe__offer-subject">{name}</p>}
      <VerifiedMark />
    </div>
  );
}

function VerifiedMark() {
  return (
    <span className="vibe__verified">
      <svg viewBox="0 0 16 16" fill="none" aria-hidden>
        <path
          d="M8 1.4 9.9 3l2.4-.2.7 2.3 1.9 1.5-1.1 2.2.3 2.4-2.3.7-1.4 2-2.4-.6-2.4.6-1.4-2-2.3-.7.3-2.4L1.1 6.6 3 5.1l.7-2.3L6.1 3 8 1.4Z"
          fill="currentColor" opacity="0.16"
        />
        <path d="m5.4 8.1 1.9 1.9 3.4-3.9" stroke="currentColor" strokeWidth="1.6"
          strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Merchant-resolved
    </span>
  );
}

export default function CommerceCanvas({
  view, requirements, resolution, changed, onContinue, continuing, checkoutError, lastBuyerMessage,
  onDrop, onUndo, undoLabel, busy,
}: {
  readonly view: VibeContractView;
  readonly requirements: CanvasRequirements;
  readonly resolution: ResolutionResult | null;
  /** Keys the latest turn actually changed. Drives the cause/effect motion. */
  readonly changed: readonly string[];
  readonly onContinue: () => void;
  readonly continuing: boolean;
  readonly checkoutError: string | null;
  readonly lastBuyerMessage: string | null;
  /** Take one requirement back out of the request and re-resolve. */
  readonly onDrop: (key: string, label: string) => void;
  readonly onUndo: () => void;
  /** The change undo would reverse, or null when there is nothing to undo. */
  readonly undoLabel: string | null;
  readonly busy: boolean;
}) {
  const resolved = resolution?.status === 'resolved' ? resolution.result : null;
  const stay = shapeStay(view, requirements);
  const nothingYet = stay.headline === null && stay.scale.length === 0 && stay.facets.length === 0;

  /* Re-run the reprice motion only when the total actually moves, so the
   * animation always means "this number just changed". */
  const [repriced, setRepriced] = useState(false);
  const previousTotal = useRef<number | null>(null);
  useEffect(() => {
    const total = resolved?.total.amount_minor ?? null;
    if (total !== null && previousTotal.current !== null && total !== previousTotal.current) {
      setRepriced(true);
      const timer = setTimeout(() => setRepriced(false), 460);
      previousTotal.current = total;
      return () => clearTimeout(timer);
    }
    previousTotal.current = total;
    return undefined;
  }, [resolved?.total.amount_minor]);

  const isNew = (key: string) => changed.includes(key);

  /* Every removable value carries what undoing it would put back, so the
   * undo control can name the change rather than saying "undo". */
  const remover = (key: string, text: string) => () => onDrop(key, text);

  /* Both derived from the RESOLVER's output, never from the conversation. */
  const media = resolvedMedia(view, resolved);
  const headlineLine = resolved?.line_items[0];

  /* A zero line whose own quantity input is zero did not apply to this
   * buyer. A zero line with a real quantity is information ("included"). */
  const lines = (resolved?.line_items ?? []).filter((line) => !(
    line.amount.amount_minor === 0
    && line.quantity_inputs.some((key) => resolved?.inputs[key] === 0)
  ));

  return (
    /* The canvas used to open with a kicker and a line stating the product
     * law. Both are gone. A surface that has to caption its own principle
     * does not trust the design to carry it -- and the two tiers below say
     * it better by being built that way: the request is unadorned, the
     * merchant's answer is the only elevated thing here. The space they
     * occupied went to the offer, which is what the law was about. */
    <div className="vibe__canvas">
      {/* ── TIER 1 · interpreted ───────────────────────────────────────────
        *
        * Two presentations of the same tier, chosen by whether commerce has
        * resolved yet.
        *
        * BEFORE an offer exists this is the only thing on the canvas, so it
        * gets the room: the headline choice, the scale, the extras.
        *
        * AFTER an offer exists it compresses to a single quiet line. It is
        * not removed -- the difference between what a buyer asked for and
        * what the merchant's rules actually resolved is the product law, and
        * a canvas that showed only the resolved offer would have quietly
        * dropped half of it. It simply stops competing: understanding is
        * still not authority, and now it does not look like it either. */}
      {resolved !== null && !nothingYet ? (
        <section className="vibe__request">
          <div className="vibe__request-head">
            <p className="vibe__request-label">Your request</p>
            <UndoButton label={undoLabel} disabled={busy} onUndo={onUndo} />
          </div>
          {/* Still quiet, and now also revisable. Every part here is the
            * buyer's own and can be taken back; nothing in the offer below
            * can be touched at all. That asymmetry is the product law made
            * into an interaction. */}
          <p className="vibe__request-line">
            {requestParts(stay).map((part, index) => (
              <span key={part.key}>
                {index > 0 && <span className="vibe__request-sep" aria-hidden> · </span>}
                <Removable
                  text={part.text}
                  className="vibe__request-part"
                  disabled={busy}
                  onRemove={remover(part.key, part.text)}
                />
              </span>
            ))}
          </p>
        </section>
      ) : (
      <section className="vibe__stay">
        {/* ONE label across both states. This section answers the same
          * question before and after an offer exists, and renaming it
          * mid-flow made it read as a different thing arriving. */}
        <div className="vibe__request-head">
          <p className="vibe__stay-title">Your request</p>
          <UndoButton label={undoLabel} disabled={busy} onUndo={onUndo} />
        </div>

        {nothingYet ? (
          <p className="vibe__stay-empty">Nothing captured yet.</p>
        ) : (
          <>
            {stay.headline !== null && (
              <p className={`vibe__headline${isNew(stay.headline.key) ? ' vibe__headline--new' : ''}`}>
                <Removable
                  text={stay.headline.text}
                  className="vibe__headline-value"
                  disabled={busy}
                  onRemove={remover(stay.headline.key, stay.headline.text)}
                />
              </p>
            )}
            {stay.scale.length > 0 && (
              <p className={`vibe__subline${stay.scale.some((s) => isNew(s.key)) ? ' vibe__subline--new' : ''}`}>
                {stay.scale.map((entry, index) => (
                  <span key={entry.key}>
                    {index > 0 && <span className="vibe__request-sep" aria-hidden> · </span>}
                    <Removable
                      text={entry.text}
                      className="vibe__subline-value"
                      disabled={busy}
                      onRemove={remover(entry.key, entry.text)}
                    />
                  </span>
                ))}
              </p>
            )}
            {stay.facets.length > 0 && (
              <div className="vibe__facets">
                {stay.facets.map((facet) => (
                  <Removable
                    key={facet.key}
                    text={facet.text}
                    className={`vibe__facet${isNew(facet.key) ? ' vibe__facet--new' : ''}`}
                    disabled={busy}
                    onRemove={remover(facet.key, facet.text)}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </section>
      )}

      {/* ── still to decide ────────────────────────────────────────────────
        *
        * THE NEXT DECISION, NOT THE WHOLE FORM.
        *
        * Listing every unanswered input turned the canvas into a checklist
        * the buyer had to work through, which is the thing this product
        * exists not to be -- and it front-loaded eleven questions before
        * the conversation had asked one. The conversation paces the flow;
        * this only says how much of it is left, quietly. */}
      {resolution?.status === 'missing_inputs' && resolution.missing.length > 0 && (() => {
        const [next, ...rest] = resolution.missing;
        return (
          <section className="vibe__pending">
            <p className="vibe__stay-title">Still to decide</p>
            <p className="vibe__pending-next">{next.prompt ?? next.label}</p>
            {rest.length > 0 && (
              <p className="vibe__pending-rest">
                {rest.length} more after this
              </p>
            )}
          </section>
        );
      })()}

      {/* ── the merchant's rules withdrew the offer ── */}
      {resolution?.status === 'unresolvable' && (
        <section className="vibe__adjust">
          <p className="vibe__adjust-title">This configuration needs adjustment</p>
          <p className="vibe__adjust-body">{adjustmentHint(resolution.reasons, view)}</p>
          <details className="vibe__details">
            <summary>View commerce details</summary>
            <div className="vibe__details-body">
              <div>
                <p className="vibe__detail-label">Reported by the merchant&rsquo;s rules</p>
                {resolution.reasons.map((reason, index) => (
                  <p key={`${reason.code}:${index}`} className="vibe__detail-value">{reason.detail}</p>
                ))}
              </div>
            </div>
          </details>
        </section>
      )}

      {/* ── TIER 2 · resolved commerce. The only place money appears. ── */}
      {resolved !== null && (
        <section className="vibe__offer">
          {/* THE PRODUCT LEADS. Full-bleed to the card edge rather than
            * inset under a label, because what the merchant resolved is the
            * subject of this card -- not an illustration attached to a
            * receipt. The label that used to sit above it now sits beneath,
            * where it names what you are looking at instead of announcing
            * that a section has begun. */}
          {media !== null && (
            <div className="vibe__offer-hero">
              <ResolvedOfferingImage media={media} label={headlineLine?.name ?? ''} />
              <OfferHead name={headlineLine?.name} over />
            </div>
          )}

          <div className="vibe__offer-body">
              {media === null && <OfferHead name={headlineLine?.name} over={false} />}

              {lines.map((line, index) => (
                /* Staggered so a reprice shows WHICH lines composed the new
                 * total, rather than the whole block blinking at once. */
                <div
                  key={line.line_id}
                  className="vibe__line"
                  style={{ ['--v-line-index' as string]: String(index) }}
                >
                <span className="vibe__line-name">
                  {line.name}
                  {line.unit_note !== undefined && (
                    <span className="vibe__line-basis">{line.unit_note.replace(/^\/\s*/, 'per ')}</span>
                  )}
                </span>
                <span className="vibe__line-amount">
                  {formatMoney(line.amount.amount_minor, line.amount.currency)}
                </span>
              </div>
            ))}

            <div className="vibe__total">
              <span className="vibe__total-label">Total</span>
              <span className={`vibe__total-amount${repriced ? ' vibe__total-amount--changed' : ''}`}>
                {formatMoney(resolved.total.amount_minor, resolved.currency)}
              </span>
            </div>

            <p className="vibe__basis">
              Calculated from {view.merchant_name}&rsquo;s published pricing and rules.
              {resolved.ttl_seconds > 0 && <> This offer holds for {offerHold(resolved.ttl_seconds)}.</>}
            </p>

          </div>
        </section>
      )}

      {/* ── continue into the real lifecycle ── */}
      {resolved !== null && (
        <>
          <button type="button" className="vibe__cta" onClick={onContinue} disabled={continuing}>
            {continuing ? 'Creating your session' : 'Continue with this offer →'}
          </button>
          <p className="vibe__caveat">
            Availability source not connected in this technical preview. Pricing and rules above
            are real and deterministic. No payment is taken.
          </p>
          {checkoutError !== null && <p className="vibe__error" style={{ marginTop: 10 }}>{checkoutError}</p>}

          {/* Precision preserved, not paraded -- and no longer standing
            * between the total and the button. It names its own contract,
            * so it stays bound to the offer above wherever it sits, and it
            * now keeps company with the other disclosure rather than
            * interrupting the one decision on the canvas. */}
          <details className="vibe__details">
            <summary>View commerce details</summary>
            <div className="vibe__details-body">
              <div>
                <p className="vibe__detail-label">Contract</p>
                <p className="vibe__detail-value">
                  {resolved.contract_id} · version {resolved.contract_version}
                </p>
              </div>
              <div>
                <p className="vibe__detail-label">Content hash</p>
                <p className="vibe__detail-value">{resolved.contract_hash}</p>
              </div>
              <div>
                <p className="vibe__detail-label">Merchant rules applied</p>
                <p className="vibe__detail-value">
                  {Array.from(new Set(resolved.line_items.flatMap((l) => l.applied_rules))).join('  ')}
                </p>
              </div>
            </div>
          </details>
        </>
      )}

      {/* ── the reveal ── */}
      {resolved !== null && (
        <details className="vibe__reveal">
          <summary>See how this was built →</summary>
          <div className="vibe__proof">
            <p className="vibe__proof-claim">The AI didn&rsquo;t invent this offer.</p>

            <div className="vibe__step">
              <p className="vibe__step-label">You said</p>
              <p className="vibe__step-body">
                <em>
                  {lastBuyerMessage === null
                    ? 'What you were looking for.'
                    : `“${lastBuyerMessage.slice(0, 130)}${lastBuyerMessage.length > 130 ? '…' : ''}”`}
                </em>
              </p>
            </div>

            <div className="vibe__step">
              <p className="vibe__step-label">The assistant interpreted</p>
              <p className="vibe__step-body">
                Structured requirements only. It was never shown a price, so it could not have
                quoted one.
              </p>
            </div>

            <div className="vibe__step">
              <p className="vibe__step-label">{view.merchant_name}&rsquo;s commerce</p>
              <p className="vibe__step-body">
                Their published offerings, pricing and constraints decided what was possible, and
                what was not.
              </p>
            </div>

            <div className="vibe__step">
              <p className="vibe__step-label">Resolved offer</p>
              <p className="vibe__step-body">
                <em>{formatMoney(resolved.total.amount_minor, resolved.currency)}</em>, computed
                deterministically. The same request always resolves the same way.
              </p>
            </div>

            <a className="vibe__build" href="/create">
              Build an experience like this for your business →
            </a>
          </div>
        </details>
      )}
    </div>
  );
}
