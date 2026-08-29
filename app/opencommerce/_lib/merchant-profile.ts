/* ------------------------------------------------------------------ */
/*  MERCHANT BUSINESS PROFILE — presentation + authoring metadata.     */
/*                                                                     */
/*  This module defines the one authoring home for everything about a  */
/*  merchant that is shown rather than computed: the business name a   */
/*  buyer reads, where it is, what it says about itself, its logo and  */
/*  cover imagery, its accent colour, the image on each individual     */
/*  offering — and whether its Vibe Shopping surface is public at all. */
/*                                                                     */
/*  IT IS NOT PART OF CommerceContractV0, ON PURPOSE.                  */
/*                                                                     */
/*  A Contract's identity is a hash over its commercial content, and   */
/*  the same projection that feeds the hash is what the publication    */
/*  authority gate walks. Putting a photo URL inside that projection   */
/*  would mean swapping a picture mints a new commercial identity and  */
/*  needs a merchant authority review — which is nonsense, and would   */
/*  cheapen the thing the hash is supposed to mean. Putting it in      */
/*  `contract.metadata` (excluded from the hash) would be safe for the */
/*  hash but would still tie every presentation edit to a publish, and */
/*  would give a merchant two places to type their own name.           */
/*                                                                     */
/*  Authoring-only vertical/capability metadata lives here for the same */
/*  reason: it shapes configuration screens but never runtime commerce. */
/*  So this is a separate, mutable, server-backed record, and the       */
/*  buyer surface composes the two at render time.                     */
/*                                                                     */
/*  Pure and dependency-free: safe in the browser and on the server.   */
/* ------------------------------------------------------------------ */

import {
  normalizeCapabilityPacks,
  verticalDefinition,
} from './vertical-registry';

/** Presentation media for one offering ITEM, keyed by that item's stable id.
 *  Keying by `id` rather than by position or name is what makes an image
 *  survive renaming, reordering and repricing the offering it belongs to. */
export type OfferingMedia = {
  /** The one image that represents this offering wherever it appears. */
  readonly image_url?: string;
  /** Optional additional views, in merchant order. The primary image is
   *  NOT repeated here -- it is `image_url`, and a gallery is what comes
   *  after it, so neither field has to be de-duplicated against the other. */
  readonly gallery?: readonly string[];
};

export type MerchantProfileDocument = {
  /** Authoring-time classification. Never consulted by Core runtime behavior. */
  readonly primary_vertical?: string;
  /** Enabled authoring/configuration packs. These are metadata, not capability claims. */
  readonly capability_packs: readonly string[];
  /** What a buyer should call this business. Falls back to the slug when
   *  never set — never to another merchant's name. */
  readonly display_name?: string;
  /** One or two sentences of positioning. Shown, never interpreted. */
  readonly description?: string;
  readonly location?: string;
  readonly website_url?: string;
  readonly logo_image_url?: string;
  readonly cover_image_url?: string;
  /** `#rgb` / `#rrggbb`. Optional brand accent for the buyer surface. */
  readonly accent_color?: string;
  /**
   * Whether /vibe/[merchantSlug] is a public surface.
   *
   * Publishing commerce is necessary but NOT sufficient: a merchant can
   * have a live, resolvable Contract and still not be exposing a buyer
   * experience. Defaults to false, so no merchant is published to buyers
   * as a side effect of anything else.
   */
  readonly vibe_enabled: boolean;
  /** Offering item id -> its presentation media. */
  readonly offering_media: Readonly<Record<string, OfferingMedia>>;
};

export function emptyMerchantProfile(): MerchantProfileDocument {
  return { capability_packs: [], vibe_enabled: false, offering_media: {} };
}

/* ── validation ─────────────────────────────────────────────────────── */

const MAX_TEXT = 400;
const MAX_DESCRIPTION = 1200;
const MAX_URL = 2048;
const MAX_MEDIA_ENTRIES = 500;
const MAX_GALLERY_IMAGES = 12;
const ACCENT = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Accept only locations a browser can render without handing this surface
 * to whoever typed them.
 *
 * `http(s)://…` and site-relative `/…` are allowed. `javascript:`, `data:`
 * and every other scheme are not: a profile field is rendered into `src`
 * and `href` attributes on a PUBLIC page, so an unbounded scheme here is a
 * script-injection vector, not a convenience.
 */
export function normalizeMediaUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > MAX_URL) return undefined;
  if (trimmed.startsWith('//')) return undefined;           // protocol-relative: the scheme is not ours to pick
  if (trimmed.startsWith('/')) return trimmed;              // same-origin asset
  try {
    const parsed = new URL(trimmed);
    /* Parsed to check the SCHEME, but the merchant's own string is what is
     * stored. `URL.toString()` silently rewrites what they typed -- adding
     * a trailing slash to a bare origin, re-encoding a path -- and a
     * profile field should read back as it was entered. The security
     * property here is the scheme check, not the serialisation. */
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

function text(value: unknown, max = MAX_TEXT): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed.slice(0, max);
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function offeringMedia(value: unknown): Readonly<Record<string, OfferingMedia>> {
  const source = record(value);
  const media: Record<string, OfferingMedia> = {};
  for (const [itemId, entry] of Object.entries(source).slice(0, MAX_MEDIA_ENTRIES)) {
    if (itemId.trim() === '' || itemId.length > 256) continue;
    const source_entry = record(entry);
    const imageUrl = normalizeMediaUrl(source_entry.image_url);
    const gallery = Array.isArray(source_entry.gallery)
      ? source_entry.gallery
          .map((candidate) => normalizeMediaUrl(candidate))
          .filter((url): url is string => url !== undefined)
          .slice(0, MAX_GALLERY_IMAGES)
      : [];
    /* An entry with nothing left in it is not stored: an empty object per
     * offering would accumulate forever as items come and go. */
    if (imageUrl === undefined && gallery.length === 0) continue;
    media[itemId] = {
      ...(imageUrl === undefined ? {} : { image_url: imageUrl }),
      ...(gallery.length === 0 ? {} : { gallery }),
    };
  }
  return media;
}

/**
 * Parse untrusted input into a profile document.
 *
 * Total, never throwing: anything unrecognised is dropped rather than
 * rejected, because a profile is presentation and a malformed logo URL
 * should cost the merchant a logo, not their whole save. Everything that
 * survives has been normalised, so what is stored is what is rendered.
 */
export function parseMerchantProfile(value: unknown): MerchantProfileDocument {
  const source = record(value);
  const primaryVertical = typeof source.primary_vertical === 'string'
    && verticalDefinition(source.primary_vertical) !== undefined
    ? source.primary_vertical
    : undefined;
  const displayName = text(source.display_name);
  const description = text(source.description, MAX_DESCRIPTION);
  const location = text(source.location);
  const website = normalizeMediaUrl(source.website_url);
  const logo = normalizeMediaUrl(source.logo_image_url);
  const cover = normalizeMediaUrl(source.cover_image_url);
  const accent = text(source.accent_color, 16);
  return {
    ...(primaryVertical === undefined ? {} : { primary_vertical: primaryVertical }),
    capability_packs: normalizeCapabilityPacks(source.capability_packs),
    ...(displayName === undefined ? {} : { display_name: displayName }),
    ...(description === undefined ? {} : { description }),
    ...(location === undefined ? {} : { location }),
    ...(website === undefined ? {} : { website_url: website }),
    ...(logo === undefined ? {} : { logo_image_url: logo }),
    ...(cover === undefined ? {} : { cover_image_url: cover }),
    ...(accent !== undefined && ACCENT.test(accent) ? { accent_color: accent.toLowerCase() } : {}),
    vibe_enabled: source.vibe_enabled === true,
    offering_media: offeringMedia(source.offering_media),
  };
}

/**
 * The initial profile for a merchant who has never had one.
 *
 * A merchant may already have a published Contract carrying a name, a
 * location or a tagline in its non-commercial `metadata` — put there by a
 * website import or by an earlier build. Copying it ONCE, here, is what
 * lets the profile become the single live source of truth without losing
 * what that merchant already had: after this, `contract.metadata` is never
 * read for presentation again, and editing the profile is the only way to
 * change what a buyer sees.
 *
 * `vibe_enabled` is deliberately NOT inferred from anything. Exposing a
 * buyer-facing surface is an explicit merchant decision, every time.
 */
export function bootstrapMerchantProfile(
  metadata: Readonly<Record<string, string>> | undefined,
): MerchantProfileDocument {
  return parseMerchantProfile({
    capability_packs: [],
    display_name: metadata?.merchant_name,
    location: metadata?.location,
    description: metadata?.tagline,
    logo_image_url: metadata?.hero_image,
    vibe_enabled: false,
    offering_media: {},
  });
}

/** True when two profiles carry the same content, used for dirty state. */
export function sameMerchantProfile(
  left: MerchantProfileDocument,
  right: MerchantProfileDocument,
): boolean {
  return JSON.stringify(sortedProfile(left)) === JSON.stringify(sortedProfile(right));
}

function sortedProfile(profile: MerchantProfileDocument): unknown {
  return Object.entries(profile)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => [
      key,
      key === 'offering_media'
        ? Object.entries(value as Record<string, OfferingMedia>).sort(([a], [b]) => a.localeCompare(b))
        : value,
    ]);
}
