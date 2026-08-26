/* ------------------------------------------------------------------ */
/*  Vibe Shopping — one conversational turn.                            */
/*                                                                     */
/*  The boundary, in one place:                                         */
/*                                                                     */
/*    buyer message                                                     */
/*      -> model interprets language          (may be wrong)            */
/*      -> candidate requirement patch        (a proposal, not a fact)  */
/*      -> validated against the contract     (server, authoritative)   */
/*      -> merged into session requirements                             */
/*      -> resolve() against the published contract   (deterministic)   */
/*      -> Quote-shaped commercial result                               */
/*                                                                     */
/*  The model never sees money, never computes a total, and never       */
/*  decides what is available. It only proposes values for inputs the   */
/*  merchant already declared, and every proposal is re-validated here  */
/*  before it can touch commercial state.                               */
/*                                                                     */
/*  This creates NOTHING. No Session, no Quote, no Event, no row. It is */
/*  the same "dry run against the real resolver" posture Merchant Lab's */
/*  Test Resolution already uses. A durable Commerce Session is created */
/*  only when the buyer explicitly continues with a resolved offer.     */
/* ------------------------------------------------------------------ */

import { resolve, type CommerceContractV0, type ResolutionResult } from '../../../packages/opencommerce-core/src/index';
import { validateCandidates, vibeContractView, type VibeContractView } from '../_lib/vibe-contract-view';
import { emptyMerchantProfile, type MerchantProfileDocument } from '../_lib/merchant-profile';
import { CoreHttpError } from './request-boundary';

export const MAX_MESSAGE_CHARS = 1200;
export const MAX_HISTORY_TURNS = 24;

export type VibeTurnMessage = {
  readonly role: 'buyer' | 'agent';
  readonly content: string;
};

export type VibeTurnInput = {
  readonly contract: CommerceContractV0;
  /** Presentation only. It gives the model the merchant's own name and
   *  positioning so its prose sounds like that business, and it carries no
   *  commercial content the model could act on. */
  readonly profile?: MerchantProfileDocument;
  readonly message: string;
  readonly history: readonly VibeTurnMessage[];
  /** Requirements the client believes are current. Re-validated, never trusted. */
  readonly requirements: Readonly<Record<string, unknown>>;
};

export type VibeTurnResult = {
  readonly reply: string;
  readonly requirements: Readonly<Record<string, string | number | boolean>>;
  readonly changed: readonly string[];
  readonly rejected: readonly { readonly key: string; readonly reason: string }[];
  readonly resolution: ResolutionResult;
  readonly view: VibeContractView;
};

const DEFAULT_MODEL = 'deepseek/deepseek-v4-flash';
const TIMEOUT_MS = 45_000;

/**
 * The system prompt states the boundary in the same words the architecture
 * enforces it. The enforcement does not depend on the model obeying this —
 * `validateCandidates` and `resolve` run regardless — but a model told the
 * truth about its role proposes better values and asks better questions.
 */
function systemPrompt(view: VibeContractView): string {
  return [
    `You help a buyer configure a purchase from "${view.merchant_name}".`,
    view.location === undefined ? '' : `The merchant is located in ${view.location}.`,
    /* The merchant's own words about themselves. Context for tone only:
     * it is not commerce, and nothing in it may become an option, a
     * price or a promise. */
    view.description === undefined ? '' : `The merchant describes itself as: ${view.description}`,
    '',
    'YOUR ROLE',
    'Interpret what the buyer says, extract values for the merchant\'s declared inputs,',
    'ask for anything required that is still missing, and explain the merchant\'s options',
    'in plain language.',
    '',
    'HARD LIMITS — these are enforced by the system, not just requested:',
    '- You have NOT been given any prices, and you must never state, estimate,',
    '  imply or total one. The system computes every amount deterministically.',
    '- Never say whether a combination is available, unavailable, refused, priced,',
    '  confirmed or booked. You do not know, and you cannot know: the merchant\'s',
    '  rules are evaluated after you reply. The buyer sees the authoritative status',
    '  beside your message. Your job is to understand, ask and explain — never to',
    '  report commercial status.',
    '- Never invent an option, package, upgrade or policy that is not listed below.',
    '- Never promise a discount, an exception or an approval.',
    '- If the buyer asks for something the merchant does not offer, say so plainly',
    '  and name the closest thing the merchant does offer.',
    '',
    'THE MERCHANT\'S INPUTS (the only things you may fill in):',
    JSON.stringify(view.inputs, null, 2),
    '',
    view.policies.length === 0 ? '' : `MERCHANT POLICIES (quote these, do not paraphrase into new promises):\n${JSON.stringify(view.policies)}`,
    '',
    'OUTPUT',
    'Reply with JSON only: {"reply": string, "patch": object}.',
    '"patch" maps input keys to values you are confident the buyer just expressed.',
    'Use the exact option "value" strings, not the display labels. Integers must be',
    'numbers, booleans must be true/false. Omit anything the buyer did not express —',
    'do not guess, and do not repeat values that are already set unless they changed.',
    '"reply" is what the buyer reads: warm, brief, concrete. Ask at most one or two',
    'questions at a time. Never include a price or a number of money in "reply".',
  ].filter(Boolean).join('\n');
}

type ModelTurn = { readonly reply: string; readonly patch: Record<string, unknown> };

/**
 * Last line of defence for the one thing the model must never do.
 *
 * It is never shown a price, so any currency figure it emits is invented —
 * which makes stripping them safe: there is no legitimate case where the
 * model knows a real amount to quote. Instruction alone is not enough for a
 * rule this load-bearing, and a jailbroken or simply confused model
 * inventing "$8,420" in prose next to a canvas showing something else is
 * exactly the failure the product law exists to prevent.
 *
 * Deliberately narrow: it matches currency-shaped amounts only, so ordinary
 * quantities the buyer needs ("5 nights", "2 adults") pass through
 * untouched.
 */
export function stripInventedAmounts(reply: string): string {
  return reply
    // $1,234.56 / US$1234 / €99
    .replace(/(?:[$£€¥]|US\$)\s?\d[\d,]*(?:\.\d+)?/g, '[price shown in the canvas]')
    // 1234.56 USD / 99 EUR
    .replace(/\b\d[\d,]*(?:\.\d+)?\s?(?:USD|EUR|GBP|AUD|CAD|JPY|INR|AED)\b/gi,
      '[price shown in the canvas]');
}

/**
 * Normalise the em-dash out of model prose.
 *
 * Typographic house rule, and on this surface it earns its keep: the
 * em-dash is the most recognisable signature of machine-written text, and
 * this page's entire claim is that it is not another AI chatbot but a
 * merchant's own planning experience. One stray "—" undoes more of that
 * impression than any amount of layout can repay.
 *
 * A dash between spaces is doing a comma's job, so it becomes a comma; a
 * tight one is joining words, so it becomes a hyphen.
 */
export function normalizeDashes(reply: string): string {
  return reply
    .replace(/\s+[—–]\s+/g, ', ')
    .replace(/[—–]/g, '-')
    .replace(/,\s*,/g, ',');
}

/** Everything a model reply must pass through before a buyer reads it. */
export function sanitizeReply(reply: string): string {
  return normalizeDashes(stripInventedAmounts(reply));
}

/**
 * What the model is told about the state of play — which is only ever
 * "what is still unanswered", never "is this available / priced / refused".
 *
 * The tempting version of this function tells the model the resolution
 * status so it can talk about it. That is wrong, and both failure modes
 * were observed: brief it and it confidently confirms a stay the merchant's
 * rules had just refused; brief it one turn later and it apologises for a
 * refusal its own patch had already fixed. The model reasons about the
 * state BEFORE the buyer's message, so anything it says about commercial
 * status is stale by construction.
 *
 * So it says nothing about status. Commercial status has exactly one
 * voice — the Commerce Canvas, rendered from the resolver's actual output.
 * A stale "still missing" hint only risks a redundant question, which is
 * harmless; a stale availability claim is the product law being broken.
 */
function openQuestionsBriefing(resolution: ResolutionResult): string {
  if (resolution.status !== 'missing_inputs' || resolution.missing.length === 0) {
    return 'Everything required has been captured so far. Ask whether they would like to adjust '
      + 'anything or add any of the optional extras.';
  }
  return 'Before the buyer\'s latest message, these were still unanswered: '
    + `${resolution.missing.map((definition) => definition.key).join(', ')}. `
    + 'If their message did not answer them, ask for what is still missing.';
}

async function callModel(
  view: VibeContractView,
  history: readonly VibeTurnMessage[],
  message: string,
  requirements: Readonly<Record<string, unknown>>,
  briefing: string,
): Promise<ModelTurn> {
  const key = process.env.OPENROUTER_API_KEY;
  if (key === undefined || key.trim() === '') {
    throw new CoreHttpError(503, 'CONVERSATION_UNAVAILABLE',
      'The conversation model is not configured for this deployment.');
  }

  const messages = [
    { role: 'system' as const, content: systemPrompt(view) },
    {
      role: 'system' as const,
      content: `Values already confirmed for this buyer: ${JSON.stringify(requirements)}\n${briefing}`,
    },
    ...history.slice(-MAX_HISTORY_TURNS).map((turn) => ({
      role: turn.role === 'buyer' ? ('user' as const) : ('assistant' as const),
      content: turn.content.slice(0, MAX_MESSAGE_CHARS),
    })),
    { role: 'user' as const, content: message },
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        ...(process.env.OC_APP_URL === undefined ? {} : { 'http-referer': process.env.OC_APP_URL }),
      },
      body: JSON.stringify({
        model: process.env.OC_VIBE_MODEL || DEFAULT_MODEL,
        temperature: 0.3,
        response_format: { type: 'json_object' },
        messages,
      }),
    });
    if (!response.ok) {
      throw new CoreHttpError(502, 'CONVERSATION_FAILED',
        `The conversation model is unavailable right now (${response.status}).`);
    }
    const body = await response.json() as {
      choices?: { message?: { content?: unknown } }[];
    };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new CoreHttpError(502, 'CONVERSATION_FAILED', 'The conversation model returned no answer.');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      // A model that broke its own JSON contract still said something useful.
      return { reply: content.slice(0, MAX_MESSAGE_CHARS), patch: {} };
    }
    const record = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>;
    return {
      reply: typeof record.reply === 'string' ? record.reply.slice(0, MAX_MESSAGE_CHARS) : '',
      patch: typeof record.patch === 'object' && record.patch !== null
        ? record.patch as Record<string, unknown>
        : {},
    };
  } catch (error) {
    if (error instanceof CoreHttpError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new CoreHttpError(504, 'CONVERSATION_TIMEOUT', 'The conversation model took too long to answer.');
    }
    throw new CoreHttpError(502, 'CONVERSATION_FAILED', 'The conversation model could not be reached.');
  } finally {
    clearTimeout(timer);
  }
}

/** Keys whose accepted value actually differs from what was already held. */
function changedKeys(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): readonly string[] {
  return Object.keys(after).filter((key) => before[key] !== after[key]);
}

export async function runVibeTurn(input: VibeTurnInput): Promise<VibeTurnResult> {
  const view = vibeContractView(input.contract, input.profile ?? emptyMerchantProfile());

  /* The client's requirements are re-validated from scratch: a browser that
   * edits its own state and posts it back is just another untrusted
   * proposal. */
  const carried = validateCandidates(input.contract, input.requirements);

  /* Free: the resolver is pure, so the model can be told where the previous
   * turn actually landed before it answers this one. */
  const before = resolve(input.contract, carried.accepted);

  const turn = await callModel(
    view, input.history, input.message, carried.accepted, openQuestionsBriefing(before),
  );
  const proposed = validateCandidates(input.contract, turn.patch);

  const requirements = { ...carried.accepted, ...proposed.accepted };

  return {
    reply: sanitizeReply(turn.reply),
    requirements,
    changed: changedKeys(carried.accepted, proposed.accepted),
    rejected: proposed.rejected,
    /* The only place a number ever comes from. */
    resolution: resolve(input.contract, requirements),
    view,
  };
}
