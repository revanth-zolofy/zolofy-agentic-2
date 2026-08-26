'use client';

/* ------------------------------------------------------------------ */
/*  VIBE SHOPPING — the buyer surface.                                  */
/*                                                                     */
/*  Conversation left (45), Commerce Canvas right (55), one shared      */
/*  state. This component holds NO commercial logic: it posts what the  */
/*  buyer said plus the requirements it currently believes, and the     */
/*  server returns the authoritative answer. Editing this component's   */
/*  state in a console changes nothing, because the server re-validates */
/*  the whole requirement set against the published contract on every   */
/*  turn.                                                              */
/*                                                                     */
/*  This pass changed presentation and interaction only. Every network  */
/*  call, guard, recovery path and handoff below is unchanged.          */
/* ------------------------------------------------------------------ */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ResolutionResult } from '../../../packages/opencommerce-core/src/index';
import type { VibeContractView, VibeInputView } from '../../opencommerce/_lib/vibe-contract-view';
import CommerceCanvas, { formatMoney, type CanvasRequirements } from './commerce-canvas';
import '../vibe.css';
import '../../walkthrough/theme.css';

type Turn = { readonly role: 'buyer' | 'agent'; readonly content: string };

/* ── what an undo restores ──────────────────────────────────────────────
 *
 * Requirements and transcript, and deliberately NOT the resolution: a
 * restored total is a price that something other than the merchant said,
 * which is the one thing this product exists to prevent. Undo replays the
 * REQUEST and lets the server re-earn the number, exactly as refresh
 * recovery does.
 */
type Revision = {
  readonly requirements: CanvasRequirements;
  readonly turns: readonly Turn[];
  /** What undoing this would put back, in the buyer's own terms. */
  readonly label: string;
};

/** Deep enough to unwind a train of thought; not a document history. */
const MAX_UNDO = 10;

type TurnResponse = {
  readonly reply: string;
  readonly requirements: CanvasRequirements;
  readonly changed: readonly string[];
  readonly rejected: readonly { readonly key: string; readonly reason: string }[];
  readonly resolution: ResolutionResult;
  readonly view: VibeContractView;
};

type SessionResponse = {
  readonly session: { readonly session_id: string };
  readonly authorization_grant?: string;
};

/* ── pre-checkout recovery ──────────────────────────────────────────────
 *
 * Keeps the transcript and the requirements, which are a REQUEST. Never
 * the resolution, the line items or the total: those are commercial state,
 * they belong to the server, and a stale total restored from a browser is
 * exactly the "price that looks real because something other than the
 * merchant said so" this product exists to prevent. After hydration the
 * requirements are re-validated and re-resolved server-side before any
 * number is shown again.
 *
 * sessionStorage, not localStorage: it dies with the tab, which is the
 * right lifetime for an anonymous pre-checkout draft. Scoped per merchant.
 */
const RECOVERY_VERSION = 'v1';
const recoveryKey = (slug: string) => `zolofy:vibe:${RECOVERY_VERSION}:${slug}`;

type RecoveredState = {
  readonly turns: readonly Turn[];
  readonly requirements: Readonly<Record<string, unknown>>;
};

function readRecovery(slug: string): RecoveredState | null {
  try {
    const raw = window.sessionStorage.getItem(recoveryKey(slug));
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<RecoveredState>;
    const turns = Array.isArray(parsed.turns)
      ? parsed.turns.filter((turn): turn is Turn =>
          typeof turn === 'object' && turn !== null
          && (turn.role === 'buyer' || turn.role === 'agent')
          && typeof turn.content === 'string')
      : [];
    const requirements = typeof parsed.requirements === 'object' && parsed.requirements !== null
      ? parsed.requirements
      : {};
    if (turns.length === 0 && Object.keys(requirements).length === 0) return null;
    return { turns, requirements };
  } catch {
    return null;
  }
}

function writeRecovery(slug: string, state: RecoveredState): void {
  try {
    window.sessionStorage.setItem(recoveryKey(slug), JSON.stringify(state));
  } catch { /* private mode or full quota: recovery is a convenience */ }
}

function clearRecovery(slug: string): void {
  try { window.sessionStorage.removeItem(recoveryKey(slug)); } catch { /* nothing to clear */ }
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json() as { error?: { message?: unknown } };
    return typeof body.error?.message === 'string' ? body.error.message : fallback;
  } catch {
    return fallback;
  }
}

/* ── contextual chips ───────────────────────────────────────────────────
 *
 * An accelerator for the CURRENT question, never a form. Rules:
 *   - only the next unanswered required input is offered;
 *   - options come from the merchant's own declared vocabulary;
 *   - once that input is answered the chips move on or disappear.
 *
 * Clicking a chip sends ordinary language through the ordinary turn
 * endpoint, so a chip has no privileged path to commercial state: it is
 * interpreted and validated exactly like something typed by hand.
 */
function chipsFor(view: VibeContractView, requirements: CanvasRequirements): readonly string[] {
  const answered = (input: VibeInputView) =>
    Object.prototype.hasOwnProperty.call(requirements, input.key);

  const next = view.inputs.find((input) => input.required && !answered(input));

  if (next !== undefined) {
    if (next.type === 'select') {
      return (next.options ?? []).slice(0, 4).map((option) => option.label);
    }
    if (next.type === 'integer') {
      const min = next.min ?? 1;
      const max = next.max ?? min + 5;
      /* A narrow range is enumerable; a wide one gets round values that
       * fall inside it. Both stay strictly within the merchant's bounds. */
      const candidates = (max - min) <= 6
        ? [min, min + 1, min + 2]
        : [3, 5, 7].filter((value) => value >= min && value <= max);
      return candidates
        .filter((value) => value >= min && value <= max)
        .slice(0, 3)
        .map((value) => `${value} ${next.label.toLowerCase()}`);
    }
    return [];
  }

  /* Everything required is answered. Offer the optional extras the
   * merchant actually sells, and stop offering one once it is switched on. */
  return view.inputs
    .filter((input) => input.type === 'boolean' && requirements[input.key] !== true)
    .slice(0, 4)
    .map((input) => `Add ${(input.enables?.label ?? input.label).toLowerCase()}`);
}

/* ── an example of the ask ──────────────────────────────────────────────
 *
 * A buyer facing an empty box does not know what this surface accepts, and
 * "Describe what you're looking for" does not tell them. One concrete
 * example does.
 *
 * Built ENTIRELY from the merchant's own declared vocabulary: their first
 * select's first option, a value inside their own integer bounds, one
 * optional extra they actually sell. There is no stock sentence here and
 * no invented product — a merchant who sells nothing like this gets an
 * example about what they do sell, and a contract too sparse to make one
 * gets none. It carries no money, because the view it is built from has
 * none to carry.
 */
function examplePromptFor(view: VibeContractView): string | null {
  const parts: string[] = [];

  const scale = view.inputs.find((input) => input.type === 'integer');
  if (scale !== undefined) {
    const min = scale.min ?? 1;
    const max = scale.max ?? min + 4;
    parts.push(`${Math.min(max, Math.max(min, 2))} ${scale.label.toLowerCase()}`);
  }

  const choice = view.inputs.find(
    (input) => input.type === 'select' && (input.options?.length ?? 0) > 0);
  const option = choice?.options?.[0];
  if (option !== undefined) parts.push(option.label.toLowerCase());

  const extra = view.inputs.find((input) => input.type === 'boolean');
  if (extra !== undefined) parts.push(`with ${(extra.enables?.label ?? extra.label).toLowerCase()}`);

  return parts.length === 0 ? null : `I'm looking for ${parts.join(', ')}.`;
}

export default function VibeExperience({
  slug, initialView,
}: {
  readonly slug: string;
  readonly initialView: VibeContractView;
}) {
  const [view, setView] = useState(initialView);
  const [turns, setTurns] = useState<readonly Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [requirements, setRequirements] = useState<CanvasRequirements>({});
  const [resolution, setResolution] = useState<ResolutionResult | null>(null);
  const [changed, setChanged] = useState<readonly string[]>([]);
  const [ignored, setIgnored] = useState<readonly { key: string; reason: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [continuing, setContinuing] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [hydrating, setHydrating] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<readonly Revision[]>([]);

  const threadRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns.length, busy]);

  /* Recover a refreshed conversation, then re-earn every number from the
   * server against the CURRENT published contract. */
  useEffect(() => {
    const recovered = readRecovery(slug);
    if (recovered === null) { setHydrating(false); return; }
    setTurns(recovered.turns);

    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/opencommerce/vibe/${encodeURIComponent(slug)}/resolve`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ requirements: recovered.requirements }),
        });
        if (!response.ok || cancelled) return;
        const result = await response.json() as Omit<TurnResponse, 'reply' | 'changed'>;
        if (cancelled) return;
        setView(result.view);
        setRequirements(result.requirements);
        setResolution(result.resolution);
        setIgnored(result.rejected);
      } catch { /* the next turn re-resolves anyway */ } finally {
        if (!cancelled) setHydrating(false);
      }
    })();
    return () => { cancelled = true; };
  }, [slug]);

  useEffect(() => {
    if (hydrating) return;
    if (turns.length === 0 && Object.keys(requirements).length === 0) return;
    writeRecovery(slug, { turns, requirements });
  }, [slug, turns, requirements, hydrating]);

  /* Close the mobile sheet on Escape. */
  useEffect(() => {
    if (!sheetOpen) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setSheetOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheetOpen]);

  async function send(text: string) {
    const message = text.trim();
    if (message === '' || busy) return;
    setDraft('');
    setError(null);
    setIgnored([]);
    setBusy(true);
    const history = turns;
    setTurns((previous) => [...previous, { role: 'buyer', content: message }]);

    try {
      const response = await fetch(`/api/opencommerce/vibe/${encodeURIComponent(slug)}/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, history, requirements }),
      });
      if (!response.ok) {
        setError(await errorMessage(
          response,
          response.status === 429
            ? 'You are sending messages a little too quickly. Wait a moment and try again.'
            : 'The assistant is unavailable right now.',
        ));
        setTurns(history);
        setDraft(message);
        return;
      }
      const result = await response.json() as TurnResponse;
      /* Captured BEFORE this turn's values land, so undo returns to the
       * selection as it stood when the buyer sent the message. */
      pushUndo({ requirements, turns: history, label: message });
      setView(result.view);
      setRequirements(result.requirements);
      setResolution(result.resolution);
      setChanged(result.changed);
      setIgnored(result.rejected);
      if (result.reply.trim() !== '') {
        setTurns((previous) => [...previous, { role: 'agent', content: result.reply }]);
      }
    } catch {
      setError('Could not reach the assistant. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  /* ── revising the request directly ──────────────────────────────────────
   *
   * THE BUYER EDITS THEIR REQUEST. THEY DO NOT EDIT THE OFFER.
   *
   * That split is the product law expressed as an interaction, and it is
   * why there is no "remove" on a line item anywhere below. Requirements
   * are the buyer's own words in structured form, so they are the buyer's
   * to take back. Line items and totals are the merchant's rules speaking;
   * they are a consequence, and a consequence is not editable at any
   * price. Drop a requirement and the merchant's rules get to say what
   * that costs — including deciding the result is now impossible.
   *
   * Every revision goes through /resolve: the same server-side validation
   * a typed message goes through, minus the model call, so it is cheap and
   * involves no inference. Nothing commercial is computed in this browser.
   * The client proposes a requirement set; the server re-validates it
   * against the CURRENT published contract and returns the authoritative
   * resolution, or reports what it refused.
   */
  async function resolveWith(next: CanvasRequirements): Promise<boolean> {
    setError(null);
    setIgnored([]);
    setChanged([]);
    setBusy(true);
    try {
      const response = await fetch(`/api/opencommerce/vibe/${encodeURIComponent(slug)}/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requirements: next }),
      });
      if (!response.ok) {
        setError(await errorMessage(
          response,
          response.status === 429
            ? 'You are changing things a little too quickly. Wait a moment and try again.'
            : 'Could not update your selection.',
        ));
        return false;
      }
      const result = await response.json() as Omit<TurnResponse, 'reply' | 'changed'>;
      setView(result.view);
      setRequirements(result.requirements);
      setResolution(result.resolution);
      setIgnored(result.rejected);
      return true;
    } catch {
      setError('Could not reach the server. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  function pushUndo(revision: Revision) {
    setUndoStack((stack) => [...stack, revision].slice(-MAX_UNDO));
  }

  /** Take one requirement back out of the request. */
  function dropRequirement(key: string, label: string) {
    if (busy) return;
    const next = { ...requirements };
    delete next[key];
    const snapshot: Revision = { requirements, turns, label };
    void (async () => { if (await resolveWith(next)) pushUndo(snapshot); })();
  }

  /* Undo restores the request and the transcript together, then re-resolves
   * from the server. Nothing commercial is restored from memory. */
  function undoLast() {
    const previous = undoStack[undoStack.length - 1];
    if (previous === undefined || busy) return;
    void (async () => {
      if (!await resolveWith(previous.requirements)) return;
      setTurns(previous.turns);
      setUndoStack((stack) => stack.slice(0, -1));
    })();
  }

  /**
   * Hand off to the real lifecycle. The first and only call here that
   * writes anything: a durable Commerce Session and a Quote bound to the
   * exact contract version just resolved, through the existing public
   * session route. The buyer's one-time grant travels on to /q in the URL
   * FRAGMENT, which browsers never send to a server.
   */
  async function continueWithOffer() {
    if (resolution?.status !== 'resolved' || continuing) return;
    setContinuing(true);
    setCheckoutError(null);
    try {
      const intent = turns.filter((t) => t.role === 'buyer').map((t) => t.content).join(' ')
        || 'Configured through Vibe Shopping.';
      const response = await fetch(
        `/api/opencommerce/core/merchants/${encodeURIComponent(slug)}/sessions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': `vibe:${crypto.randomUUID()}`,
          },
          body: JSON.stringify({ intent: intent.slice(0, 4000), inputs: requirements }),
        },
      );
      if (!response.ok) {
        setCheckoutError(await errorMessage(response, 'Could not create your session.'));
        return;
      }
      const result = await response.json() as SessionResponse;
      clearRecovery(slug);
      const target = `/q/${encodeURIComponent(result.session.session_id)}?m=${encodeURIComponent(slug)}`;
      window.location.href = result.authorization_grant === undefined
        ? target
        : `${target}#${result.authorization_grant}`;
    } catch {
      setCheckoutError('Could not reach the server. Try again.');
    } finally {
      setContinuing(false);
    }
  }

  const chips = useMemo(() => chipsFor(view, requirements), [view, requirements]);
  const example = useMemo(() => examplePromptFor(view), [view]);
  const undoLabel = undoStack[undoStack.length - 1]?.label ?? null;
  const lastBuyerMessage = [...turns].reverse().find((t) => t.role === 'buyer')?.content ?? null;
  const resolved = resolution?.status === 'resolved' ? resolution.result : null;

  /* What the mobile dock summarises: the defining choice first, then the
   * scale of it. Selects lead regardless of the order the merchant
   * declared their inputs in, so the dock reads "Large plan · 12 seats"
   * rather than "12 seats · 2 regions" — the thing being bought, then how
   * much of it. */
  const dockWhat = view.inputs
    .filter((input) => Object.prototype.hasOwnProperty.call(requirements, input.key))
    .filter((input) => input.type === 'select' || input.type === 'integer')
    .filter((input) => requirements[input.key] !== 0)
    .sort((a, b) => (a.type === b.type ? 0 : a.type === 'select' ? -1 : 1))
    .slice(0, 2)
    .map((input) => (input.type === 'select'
      ? (input.options ?? []).find((o) => o.value === requirements[input.key])?.label
        ?? String(requirements[input.key])
      : `${requirements[input.key]} ${input.label.toLowerCase()}`))
    .join(' · ');

  const canvas = (
    <CommerceCanvas
      view={view}
      requirements={requirements}
      resolution={resolution}
      changed={changed}
      onContinue={() => void continueWithOffer()}
      continuing={continuing}
      checkoutError={checkoutError}
      lastBuyerMessage={lastBuyerMessage}
      onDrop={dropRequirement}
      onUndo={undoLast}
      undoLabel={undoLabel}
      busy={busy}
    />
  );

  return (
    /* `wt` carries the Zolofy light design tokens (--wt-*), which theme.css
     * scopes to that class rather than :root. */
    <div className="vibe wt">
      <div className="vibe__split">
        {/* ── LEFT · planning with the merchant ── */}
        <div className="vibe__left">
          <header className="vibe__brand">
            {/* Every element below is the merchant's own, from their
              * Business Profile. Nothing is defaulted to a stock image, a
              * placeholder business or another merchant's identity: a
              * merchant who supplied no imagery gets a typographic mark
              * built from their own name. */}
            {view.cover_image !== undefined && (
              <span className="vibe__cover" aria-hidden>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={view.cover_image} alt="" />
              </span>
            )}
            <div className="vibe__brand-row">
              <span className="vibe__monogram" aria-hidden>
                {view.logo_image === undefined
                  ? view.merchant_name.trim().charAt(0).toUpperCase()
                  /* eslint-disable-next-line @next/next/no-img-element */
                  : <img src={view.logo_image} alt="" />}
              </span>
              <span>
                <h1 className="vibe__brand-name">{view.merchant_name}</h1>
                {view.location !== undefined && (
                  <p className="vibe__brand-place">{view.location}</p>
                )}
              </span>
            </div>
            {/* ONE line of the merchant's own words, and nothing else.
              * The assistant's opening line used to sit here too, restating
              * in a paragraph what the first message and the canvas beside
              * it already demonstrate. A header earns attention by being
              * short: who this is, where they are, what they are. */}
            {view.description !== undefined && (
              <p className="vibe__brand-about">{view.description}</p>
            )}
            <p className="vibe__powered">Powered by Zolofy</p>
          </header>

          <div className="vibe__thread" ref={threadRef}>
            {/* THE TRANSCRIPT IS CONTEXT, NOT THE MAIN EVENT.
              *
              * No bubbles: a filled capsule on one side and a bordered one
              * on the other is the silhouette of every chat product, and it
              * makes the conversation the loudest thing on a page whose
              * subject is the offer beside it. Speaker is carried by
              * alignment and weight instead, which is enough in a
              * two-participant thread and costs no chrome.
              *
              * The live turn keeps full contrast; everything above it
              * recedes. What the merchant is asking right now is the thing
              * worth reading, and older turns are there to be scrolled back
              * to rather than competed with. */}
            {turns.map((turn, index) => (
              <div
                key={`${turn.role}:${index}`}
                className={
                  `vibe__turn vibe__turn--${turn.role}`
                  + (index === turns.length - 1 ? ' vibe__turn--live' : '')
                }
              >
                {turn.role === 'buyer' && <span className="vibe__who">You</span>}
                <p className="vibe__said">{turn.content}</p>
              </div>
            ))}

            {busy && (
              <div className="vibe__turn vibe__turn--agent vibe__turn--live">
                <span className="vibe__thinking" aria-label="Thinking">
                  <span className="vibe__dot" /><span className="vibe__dot" /><span className="vibe__dot" />
                </span>
              </div>
            )}

            {ignored.length > 0 && (
              <div className="vibe__system vibe__system--warn">
                {ignored.map((entry) => <span key={entry.key}>{entry.reason} </span>)}
              </div>
            )}

            {/* System-written from the resolver's own output, never by the
             *  model, so the left pane can state a refusal without the
             *  model ever being allowed to claim one. */}
            {!busy && resolution?.status === 'unresolvable' && (
              <div className="vibe__system">
                That combination isn&rsquo;t available under {view.merchant_name}&rsquo;s rules.
                See the canvas for what needs adjusting.
              </div>
            )}

            {error !== null && <div className="vibe__error">{error}</div>}
          </div>

          <div className="vibe__composer">
            {/* FIRST RUN: one concrete example of what this accepts, in the
              * merchant's own vocabulary. It teaches the surface in a way an
              * empty box cannot, and clicking it sends ordinary language
              * through the ordinary turn endpoint — it has no privileged
              * path to commercial state. From the second turn on, the
              * contextual chips take this space instead. */}
            {turns.length === 0 && !busy && example !== null && (
              <button
                type="button"
                className="vibe__example"
                onClick={() => void send(example)}
              >
                <span className="vibe__example-label">Try</span>
                <span className="vibe__example-text">{example}</span>
              </button>
            )}
            {chips.length > 0 && !busy && turns.length > 0 && (
              <div className="vibe__chips">
                {chips.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    className="vibe__chip"
                    disabled={busy}
                    onClick={() => void send(chip)}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            )}
            <form
              className="vibe__composer-row"
              onSubmit={(event) => { event.preventDefault(); void send(draft); }}
            >
              <label htmlFor="vibe-input" style={{ position: 'absolute', left: -9999 }}>
                Describe what you want
              </label>
              <textarea
                id="vibe-input"
                className="vibe__input"
                rows={1}
                value={draft}
                placeholder="Describe what you&rsquo;re looking for"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void send(draft);
                  }
                }}
              />
              <button type="submit" className="vibe__send" disabled={busy || draft.trim() === ''}>
                Send
              </button>
            </form>
          </div>
        </div>

        {/* ── RIGHT · the Commerce Canvas ── */}
        <div className="vibe__right">{canvas}</div>
      </div>

      {/* ── mobile: commercial state always one gesture away ── */}
      <button type="button" className="vibe__dock" onClick={() => setSheetOpen(true)}>
        <span className="vibe__dock-row">
          <span style={{ minWidth: 0 }}>
            <span className="vibe__dock-what">
              {dockWhat === '' ? 'Your selection' : dockWhat}
            </span>
            <span className="vibe__dock-sub">
              {resolved === null ? 'Not priced yet' : 'Merchant-resolved'}
            </span>
          </span>
          {resolved === null
            ? <span className="vibe__dock-open">View your selection ↑</span>
            : (
              <span style={{ textAlign: 'right' }}>
                <span className="vibe__dock-amount">
                  {formatMoney(resolved.total.amount_minor, resolved.currency)}
                </span>
                <span className="vibe__dock-sub">View your selection ↑</span>
              </span>
            )}
        </span>
      </button>

      {sheetOpen && (
        <>
          <button
            type="button"
            className="vibe__scrim"
            aria-label="Close your selection"
            onClick={() => setSheetOpen(false)}
          />
          <div className="vibe__sheet" role="dialog" aria-label="Your selection">
            <span className="vibe__grabber" aria-hidden />
            {canvas}
            <button type="button" className="vibe__sheet-close" onClick={() => setSheetOpen(false)}>
              Back to the conversation
            </button>
          </div>
        </>
      )}
    </div>
  );
}
