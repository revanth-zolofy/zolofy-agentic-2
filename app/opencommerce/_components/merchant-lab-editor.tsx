'use client';

/* ------------------------------------------------------------------ */
/*  Merchant Lab — the persisted merchant commerce authoring editor.    */
/*                                                                     */
/*  Replaces the old read-only "loaded from Core, no local draft"       */
/*  workspace. The draft this component edits lives in Postgres, keyed  */
/*  by merchant and contract lineage — not in this browser's storage.   */
/*  Reload the page, or open a different browser, and the same draft    */
/*  is still there.                                                    */
/*                                                                     */
/*  AUTHORING MODEL != RUNTIME MODEL, connected by one explicit          */
/*  compiler (../_lib/draft-compiler.ts) that both Test Resolution and   */
/*  Publish call. Nothing here computes a price: every number shown      */
/*  after "Test Resolution" comes back from Core's own deterministic     */
/*  resolver, run against the exact draft this editor holds.             */
/* ------------------------------------------------------------------ */

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  CommerceContractV0,
  ComparisonOp,
  FieldType,
  InputType,
  ResolutionResult,
  RuleType,
  SelectionStrategy,
  TaxMode,
} from '../../../packages/opencommerce-core/src/index';
import './merchant-lab.css';
import '../../walkthrough/theme.css';
import {
  CoreApiError,
  getMerchantLabWorkspace,
  publishMerchantLabDraft,
  saveMerchantLabDraft,
  testResolveMerchantLabDraft,
  saveMerchantProfile as saveMerchantProfileRequest,
  uploadMerchantAsset,
  type MerchantLabDraftWire,
} from '../_lib/core-api-client';
import { summarizeDraftChanges, isDraftDirty } from '../_lib/draft-diff';
import {
  offeringTypeReferences,
  pricingFormula,
  removeOfferingType,
  renameOfferingField,
  type OfferingTypeReference,
} from '../_lib/draft-edits';
import type {
  DraftOfferingItem, DraftPricingRule, DraftValueProvenance, MerchantLabDraftDocument,
} from '../_lib/draft-schema';
import {
  carriesImportReview,
  confirmAllImportedValues,
  confirmValue,
  hasImportedStructure,
  offeringValuePointer,
  provenanceAt,
  publicationReadiness,
  requiresMerchantConfirmation,
  reviewImportedStructure,
  structureReviewRequired,
  summarizeImportedStructure,
} from '../_lib/draft-provenance';
import {
  normalizeMediaUrl,
  sameMerchantProfile,
  type MerchantProfileDocument,
} from '../_lib/merchant-profile';
import { VERTICAL_DEFINITIONS } from '../_lib/vertical-registry';
import { ASSET_ACCEPT_ATTRIBUTE } from '../_lib/asset';
import { formatMinor } from '../_lib/merchant-lab-resolution';
import { draftDocumentFromLegacyContract, importableFlows } from '../_lib/draft-import';
import { CoreAdapterError } from '../_lib/core-adapter';
import type { CommerceContract } from '../_lib/types';

const FIELD_TYPES: readonly FieldType[] = ['text', 'textarea', 'number', 'money', 'select', 'boolean', 'tags'];
const INPUT_TYPES: readonly InputType[] = ['integer', 'select', 'boolean', 'text'];
const RULE_TYPES: readonly RuleType[] = ['filter_offerings', 'require_offering', 'enable_when'];
const COMPARISON_OPS: readonly ComparisonOp[] = ['lte', 'gte', 'eq', 'includes'];
const SELECTION_STRATEGIES: readonly SelectionStrategy[] = ['sole_match', 'lowest_amount'];
const TAX_MODES: readonly TaxMode[] = ['tax_exclusive', 'tax_inclusive', 'not_specified'];

function hexId(prefix: string, len = 6): string {
  let out = '';
  for (let i = 0; i < len; i += 1) out += '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 36)];
  return `${prefix}_${out}`;
}

/* ── small field primitives ── */

function Field({
  label, children, className,
}: { readonly label: string; readonly children: React.ReactNode; readonly className?: string }) {
  return (
    <label className={`wt-field ${className ?? ''}`}>
      <span className="wt-field__label">{label}</span>
      {children}
    </label>
  );
}

function Select({
  value, onChange, options, className,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly className?: string;
}) {
  return (
    <select className={`wt-select ${className ?? ''}`} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </select>
  );
}

/**
 * The standing mark on an imported value.
 *
 * Absent for anything the merchant authored — no badge is the correct
 * rendering of "you wrote this". A commercially authoritative value that
 * is still `extracted` says so in the words the publish gate uses, and
 * carries the one control that clears it.
 */
function ValueProvenanceMark({
  provenance, blocking, onConfirm,
}: {
  readonly provenance: DraftValueProvenance | undefined;
  readonly blocking: boolean;
  readonly onConfirm: () => void;
}) {
  if (provenance === undefined) return null;

  const confirmed = provenance.status === 'merchant_confirmed';
  const reference = provenance.source_url === undefined ? null : (
    <a
      href={provenance.source_url}
      target="_blank"
      rel="noreferrer noopener"
      className="underline decoration-dotted underline-offset-2"
      title={provenance.source_excerpt}
    >
      {provenance.source_title || 'source'}
    </a>
  );

  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-tight">
      <span
        className={confirmed
          ? 'text-[color:var(--wt-text-4)]'
          : blocking
            ? 'font-medium text-[color:var(--wt-execution)]'
            : 'text-[color:var(--wt-text-3)]'}
      >
        {confirmed
          ? 'Imported · confirmed by you'
          : blocking ? 'Imported — review required' : 'Imported'}
      </span>
      {reference !== null && (
        <span className="text-[color:var(--wt-text-4)]">{reference}</span>
      )}
      {!confirmed && (
        <button
          type="button"
          onClick={onConfirm}
          className="font-medium underline decoration-dotted underline-offset-2 text-[color:var(--wt-merchant)]"
        >
          Confirm
        </button>
      )}
    </span>
  );
}

/**
 * The draft-level counterpart to `ValueProvenanceMark`.
 *
 * Field provenance answers "is this price real?". This answers "is this
 * how my commerce actually works?" — the variables a buyer is asked, the
 * pricing rules that scale them, the constraints that decide eligibility,
 * the policies attached, and the currency. All of it was generated from a
 * template by the importer, so none of it carries a source reference and
 * none of it can be confirmed value-by-value.
 */
function ImportedStructureReview({
  document, onReview,
}: {
  readonly document: MerchantLabDraftDocument;
  readonly onReview: () => void;
}) {
  const summary = summarizeImportedStructure(document);
  const pending = structureReviewRequired(document);
  const parts = [
    `${summary.variables} variable${summary.variables === 1 ? '' : 's'}`,
    `${summary.pricingRules} pricing rule${summary.pricingRules === 1 ? '' : 's'}`,
    `${summary.rules} constraint rule${summary.rules === 1 ? '' : 's'}`,
    `${summary.policies} polic${summary.policies === 1 ? 'y' : 'ies'}`,
    `currency ${summary.currency}`,
  ];

  return (
    <div className={`wt-notice text-[12.5px] ${pending ? 'wt-notice--error' : 'wt-notice--ok'}`}>
      <p>
        <strong>
          {pending
            ? 'Imported commerce structure — review required'
            : 'Imported commerce structure — reviewed'}
        </strong>
      </p>
      <p className="mt-1.5">
        {pending
          ? 'These were generated from your website by the importer, not typed by you, and no '
            + 'single value in them has a source to check. Read them below before publishing: they '
            + 'decide what a buyer is asked, how the price is calculated, and which offerings are '
            + 'eligible at all.'
          : 'You have confirmed the generated variables, pricing, rules, policies and currency '
            + 'below describe how your commerce actually works.'}
      </p>
      <p className="mt-1.5 text-[color:var(--wt-text-3)]">{parts.join(' · ')}</p>
      {pending && (
        <button type="button" className="wt-btn wt-btn--ghost mt-2" onClick={onReview}>
          I have read the structure below — mark reviewed
        </button>
      )}
    </div>
  );
}

/* ── business profile (presentation + distribution) ── */

/* ── image upload ── */

type UploadState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'over' }
  | { readonly kind: 'uploading'; readonly name: string }
  | { readonly kind: 'error'; readonly message: string };

/**
 * Set one image: drop it, pick it, or paste a URL.
 *
 * UPLOAD IS THE PRIMARY PATH, a URL the fallback. That ordering is the
 * whole point of this control -- a merchant photographing their own rooms
 * has a file, not a hosted address, and asking them to go find one first
 * was the step that made images not get set at all. The URL field is kept
 * because a merchant with an existing CDN should not be forced to
 * re-upload what they already host, but it is disclosed rather than
 * presented, so it stops being the thing you must deal with.
 *
 * Every failure is reported where it happened, in words a merchant can
 * act on, and never costs them the rest of the form.
 */
function ImageUploadField({
  label, hint, value, onChange, aspect, merchantId, adminPassword,
}: {
  readonly label: string;
  readonly hint: string;
  readonly value: string | undefined;
  readonly onChange: (value: string) => void;
  readonly aspect: 'square' | 'wide' | 'banner';
  readonly merchantId: string;
  readonly adminPassword: string;
}) {
  const [state, setState] = useState<UploadState>({ kind: 'idle' });
  const [showUrl, setShowUrl] = useState(false);
  const inputId = useId();
  const fileRef = useRef<HTMLInputElement | null>(null);
  /* Nested dragenter/dragleave from child elements would otherwise flicker
   * the drop state; counting entries instead of toggling fixes it. */
  const dragDepth = useRef(0);

  const url = (value ?? '').trim();
  const hasImage = url !== '' && normalizeMediaUrl(url) !== undefined;
  const urlLooksWrong = url !== '' && !hasImage;

  async function upload(file: File | undefined) {
    if (file === undefined) return;
    setState({ kind: 'uploading', name: file.name });
    try {
      const stored = await uploadMerchantAsset(merchantId, file, adminPassword);
      onChange(stored.url);
      setState({ kind: 'idle' });
    } catch (error) {
      setState({
        kind: 'error',
        message: error instanceof CoreApiError ? error.message : 'That image could not be uploaded.',
      });
    }
  }

  const uploading = state.kind === 'uploading';

  return (
    <div className="wt-media">
      <span className="wt-field__label">{label}</span>

      <div
        className={`wt-media__zone${state.kind === 'over' ? ' wt-media__zone--over' : ''}${hasImage ? ' wt-media__zone--filled' : ''}`}
        data-aspect={aspect}
        onDragEnter={(event) => {
          event.preventDefault();
          dragDepth.current += 1;
          if (!uploading) setState({ kind: 'over' });
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => {
          dragDepth.current -= 1;
          if (dragDepth.current <= 0) { dragDepth.current = 0; setState({ kind: 'idle' }); }
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepth.current = 0;
          if (uploading) return;
          void upload(event.dataTransfer.files[0]);
        }}
      >
        {hasImage ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img className="wt-media__preview" src={url} alt="" />
        ) : (
          <span className="wt-media__empty" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" width="20" height="20">
              <path d="M4 16.5 8.6 12a1.6 1.6 0 0 1 2.2 0l2.5 2.4 1.7-1.6a1.6 1.6 0 0 1 2.2 0L20 15.2"
                stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="3" y="4.5" width="18" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="15" cy="9" r="1.4" fill="currentColor" />
            </svg>
          </span>
        )}

        {uploading && (
          <span className="wt-media__busy" role="status">
            <span className="wt-media__spinner" aria-hidden />
            <span className="wt-media__busy-text">Uploading{'…'}</span>
          </span>
        )}

        <input
          ref={fileRef}
          id={inputId}
          type="file"
          className="wt-media__file"
          accept={ASSET_ACCEPT_ATTRIBUTE}
          disabled={uploading}
          onChange={(event) => {
            void upload(event.target.files?.[0]);
            /* Cleared so choosing the SAME file again still fires change --
             * which is exactly what a merchant does after a failed upload. */
            event.target.value = '';
          }}
        />
      </div>

      <div className="wt-media__actions">
        <button
          type="button"
          className="wt-btn wt-btn--ghost wt-media__btn"
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
        >
          {hasImage ? 'Replace' : 'Upload image'}
        </button>
        {hasImage && !uploading && (
          <button
            type="button"
            className="wt-remove-btn"
            onClick={() => { onChange(''); setState({ kind: 'idle' }); }}
          >
            remove
          </button>
        )}
        <button
          type="button"
          className="wt-media__disclose"
          aria-expanded={showUrl}
          onClick={() => setShowUrl((open) => !open)}
        >
          {showUrl ? 'Hide URL' : 'Use a URL'}
        </button>
      </div>

      {showUrl && (
        <input
          className="wt-input wt-input--sm"
          value={value ?? ''}
          placeholder="https://… or /an-asset-in-public.png"
          aria-label={`${label} URL`}
          onChange={(event) => { onChange(event.target.value); setState({ kind: 'idle' }); }}
        />
      )}

      <span className={`wt-media__hint${state.kind === 'error' || urlLooksWrong ? ' wt-media__hint--error' : ''}`}>
        {state.kind === 'error'
          ? state.message
          : urlLooksWrong
            ? 'Only https://, http:// and site-relative /paths are accepted.'
            : hint}
      </span>
    </div>
  );
}

/**
 * BUSINESS PROFILE — how this merchant's commerce is presented, and
 * whether it is presented publicly at all.
 *
 * Everything here is stored OUTSIDE the Commerce Contract, in the
 * merchant's own profile row. Nothing on this panel enters a contract
 * hash, needs a publication authority review, or can move a resolved
 * price: a display name is not a commercial claim, and a photo is not an
 * offer. That is why this section saves on its own button and takes effect
 * immediately, with no Publish involved.
 *
 * It is also the only place `/vibe/[merchantSlug]` gets its identity from.
 * A merchant who fills nothing in here gets their slug and a typographic
 * monogram on the buyer surface -- never a placeholder business, never
 * another merchant's branding.
 */
function BusinessProfileSection({
  slug, profile, setProfile, publishedVersion, dirty, saving, onSave, adminPassword,
}: {
  readonly slug: string;
  readonly adminPassword: string;
  readonly profile: MerchantProfileDocument;
  readonly setProfile: (updater: (previous: MerchantProfileDocument) => MerchantProfileDocument) => void;
  readonly publishedVersion: number | null;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly onSave: () => void;
}) {
  function set<K extends keyof MerchantProfileDocument>(key: K, value: MerchantProfileDocument[K]) {
    setProfile((previous) => ({ ...previous, [key]: value }));
  }

  function setCapabilityPack(packId: string, enabled: boolean) {
    setProfile((previous) => ({
      ...previous,
      capability_packs: enabled
        ? [...new Set([...previous.capability_packs, packId])]
        : previous.capability_packs.filter((candidate) => candidate !== packId),
    }));
  }

  /* Two independent conditions, shown independently, because a merchant
   * whose buyer surface is dark deserves to know WHICH one is missing. */
  const published = publishedVersion !== null;
  const live = published && profile.vibe_enabled;

  return (
    <div className="wt-lab-section">
      <div className="wt-lab-section__head">
        <div>
          <p className="wt-lab-section__title">Business profile</p>
          <p className="wt-lab-section__hint">
            How your commerce is presented to buyers: your name, where you are, what you look
            like. Saved on its own &mdash; none of it is part of your Commerce Contract, so
            changing it never republishes your prices or rules.
          </p>
        </div>
        <button
          type="button"
          className="wt-btn wt-btn--ghost"
          disabled={saving || !dirty}
          onClick={onSave}
        >
          {saving ? 'Saving…' : dirty ? 'Save profile' : 'Profile saved'}
        </button>
      </div>

      <div className="wt-lab-section__body space-y-4">
        <div className="wt-grid">
          <Field label="Business display name">
            <input
              className="wt-input"
              value={profile.display_name ?? ''}
              placeholder={slug}
              onChange={(event) => set('display_name', event.target.value)}
            />
          </Field>
          <Field label="Location">
            <input
              className="wt-input"
              value={profile.location ?? ''}
              placeholder="City, region or country"
              onChange={(event) => set('location', event.target.value)}
            />
          </Field>
          <Field label="Website">
            <input
              className="wt-input"
              value={profile.website_url ?? ''}
              placeholder="https://example.com"
              onChange={(event) => set('website_url', event.target.value)}
            />
          </Field>
          <Field label="Accent colour">
            <input
              className="wt-input wt-input--mono"
              value={profile.accent_color ?? ''}
              placeholder="#6d28d9"
              onChange={(event) => set('accent_color', event.target.value)}
            />
          </Field>
        </div>

        <Field label="Short description">
          <textarea
            className="wt-input"
            rows={3}
            value={profile.description ?? ''}
            placeholder="One or two sentences a buyer reads before they say anything."
            onChange={(event) => set('description', event.target.value)}
          />
        </Field>

        <div className="rounded-md border border-[color:var(--wt-border)] p-3">
          <div className="wt-grid">
            <Field label="Primary business type">
              <Select
                value={profile.primary_vertical ?? ''}
                onChange={(value) => set('primary_vertical', value === '' ? undefined : value)}
                options={[
                  { value: '', label: 'Not selected' },
                  ...VERTICAL_DEFINITIONS.map((definition) => ({
                    value: definition.id,
                    label: definition.label,
                  })),
                ]}
              />
            </Field>
            <div>
              <p className="text-[12px] font-medium text-[color:var(--wt-text-2)]">Capability packs</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[color:var(--wt-text-4)]">
                These shape onboarding and configuration only. Enabling one does not change
                prices, availability, resolution or execution behavior.
              </p>
            </div>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {VERTICAL_DEFINITIONS.flatMap((definition) => definition.capability_packs).map((pack) => (
              <label key={pack.id} className="flex cursor-pointer items-start gap-2 rounded border border-[color:var(--wt-border)] p-2.5">
                <input
                  className="mt-0.5"
                  type="checkbox"
                  checked={profile.capability_packs.includes(pack.id)}
                  onChange={(event) => setCapabilityPack(pack.id, event.target.checked)}
                />
                <span>
                  <span className="block text-[12px] font-medium text-[color:var(--wt-text-2)]">{pack.label}</span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-[color:var(--wt-text-4)]">
                    {pack.description}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          <ImageUploadField
            label="Logo / brand image"
            hint="Square (1:1). Shown beside your name; a monogram is used if you leave it empty."
            value={profile.logo_image_url}
            onChange={(value) => set('logo_image_url', value)}
            aspect="square"
            merchantId={slug}
            adminPassword={adminPassword}
          />
          <ImageUploadField
            label="Cover / hero image"
            hint="Recommended 3:1. Shown above your name on the buyer surface."
            value={profile.cover_image_url}
            onChange={(value) => set('cover_image_url', value)}
            aspect="banner"
            merchantId={slug}
            adminPassword={adminPassword}
          />
        </div>
      </div>

      {/* ── distribution ── */}
      <div className="border-t border-[color:var(--wt-border)] px-[18px] py-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Field label="Vibe Shopping" className="max-w-[14rem]">
            <Select
              value={profile.vibe_enabled ? 'enabled' : 'disabled'}
              onChange={(value) => set('vibe_enabled', value === 'enabled')}
              options={[{ value: 'disabled', label: 'Disabled' }, { value: 'enabled', label: 'Enabled' }]}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="wt-chip"
              style={live ? { ['--wt-tone' as string]: 'var(--wt-merchant)' } : undefined}
            >
              {live ? 'Vibe Shopping: Enabled' : 'Vibe Shopping: not public'}
            </span>
            <a
              className="wt-btn wt-btn--ghost"
              href={`/vibe/${encodeURIComponent(slug)}`}
              target="_blank"
              rel="noreferrer"
            >
              Preview Vibe Shopping →
            </a>
          </div>
        </div>
        <p className="mt-2 text-[11.5px] leading-relaxed text-[color:var(--wt-text-4)]">
          {live
            ? <>Anyone with the link can shop your published commerce at <span className="wt-mono">/vibe/{slug}</span>. Preview opens exactly what they see.</>
            : !published
              ? <>Your buyer surface is not public: you have not published a Commerce Contract yet. Publishing and enabling are separate decisions, and both are required.</>
              : <>Your buyer surface is not public: Vibe Shopping is disabled. Publishing commerce never exposes a buyer experience on its own.</>}
          {dirty && ' This change is not saved yet.'}
        </p>
      </div>
    </div>
  );
}

/* ── offering types + items ── */

function OfferingTypeSection({
  document, setDocument, profile, setProfile, merchantId, adminPassword,
}: {
  readonly document: MerchantLabDraftDocument;
  readonly merchantId: string;
  readonly adminPassword: string;
  readonly setDocument: (updater: (previous: MerchantLabDraftDocument) => MerchantLabDraftDocument) => void;
  /* Offering IMAGES live in the Business Profile, not in the draft, and
   * they are keyed by the offering item's own id. That is what keeps a
   * picture out of the contract hash and out of the publication authority
   * gate, while still surviving every rename, reprice and reorder of the
   * offering it belongs to. */
  readonly profile: MerchantProfileDocument;
  readonly setProfile: (updater: (previous: MerchantProfileDocument) => MerchantProfileDocument) => void;
}) {
  function setItemImage(itemId: string, value: string) {
    setProfile((previous) => {
      const media = { ...previous.offering_media };
      const url = value.trim();
      /* Clearing the field removes the entry rather than storing an empty
       * one, so media does not accumulate dead keys as offerings change. */
      if (url === '') delete media[itemId];
      else media[itemId] = { image_url: url };
      return { ...previous, offering_media: media };
    });
  }
  function addType() {
    setDocument((previous) => ({
      ...previous,
      offerings: {
        ...previous.offerings,
        types: [
          ...previous.offerings.types,
          {
            key: hexId('type'),
            label: 'New offering type',
            label_singular: 'Item',
            fields: [{ key: 'name', label: 'Name', type: 'text', required: true }],
            list_columns: ['name'],
          },
        ],
      },
    }));
  }

  /* Why a delete was refused, for the type it was refused on. Cleared as
   * soon as the merchant clears the blockers, so it can never outlive the
   * situation it describes. */
  const [blocked, setBlocked] = useState<
    { readonly typeKey: string; readonly message: string; readonly references: readonly OfferingTypeReference[] } | null
  >(null);

  function removeType(typeKey: string) {
    const outcome = removeOfferingType(document, typeKey);
    if (outcome.ok) {
      setBlocked(null);
      setDocument(() => outcome.document);
      return;
    }
    /* Blocked, never cascaded. A pricing rule is how this merchant charges
     * and a constraint is a promise about what they will sell; deleting
     * either as a side effect of tidying up a type would be destroying
     * commercial logic they never asked to lose. */
    if (outcome.reason === 'referenced') {
      setBlocked({ typeKey, message: outcome.message, references: outcome.references });
    }
  }

  function addItem(typeKey: string) {
    setDocument((previous) => ({
      ...previous,
      offerings: {
        ...previous.offerings,
        items: [...previous.offerings.items, { id: hexId('off'), type: typeKey, active: true, values: {} }],
      },
    }));
  }

  function updateItem(itemId: string, patch: Partial<DraftOfferingItem>) {
    setDocument((previous) => ({
      ...previous,
      offerings: {
        ...previous.offerings,
        items: previous.offerings.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
      },
    }));
  }

  /* Editing an imported value IS confirming it: the value that now stands
   * is the one the merchant typed. `confirmValue` is a no-op for anything
   * they authored themselves, so every edit can route through it. */
  function updateItemValue(itemId: string, fieldKey: string, value: string | number | boolean | readonly string[]) {
    setDocument((previous) => confirmValue({
      ...previous,
      offerings: {
        ...previous.offerings,
        items: previous.offerings.items.map((item) =>
          item.id === itemId ? { ...item, values: { ...item.values, [fieldKey]: value } } : item),
      },
    }, offeringValuePointer(itemId, fieldKey)));
  }

  function confirmImportedValue(itemId: string, fieldKey: string) {
    setDocument((previous) => confirmValue(previous, offeringValuePointer(itemId, fieldKey)));
  }

  function removeItem(itemId: string) {
    setDocument((previous) => ({
      ...previous,
      offerings: { ...previous.offerings, items: previous.offerings.items.filter((item) => item.id !== itemId) },
    }));
  }

  function addField(typeKey: string) {
    setDocument((previous) => ({
      ...previous,
      offerings: {
        ...previous.offerings,
        types: previous.offerings.types.map((type) =>
          type.key === typeKey
            ? { ...type, fields: [...type.fields, { key: hexId('field'), label: 'New field', type: 'text' }] }
            : type),
      },
    }));
  }

  function updateField(typeKey: string, fieldKey: string, patch: Record<string, unknown>) {
    setDocument((previous) => {
      /* A field key is a REFERENCE, not a label: it is what an offering
       * item files its value under, what a pricing rule multiplies, what a
       * filter rule compares, and what a list column names. Renaming only
       * the declaration used to strand all of those -- most visibly the
       * item values, which stayed under the old key and then failed
       * compilation with UNKNOWN_FIELD forever, blocking Test Resolution
       * and Publish with an error this editor gave no way to clear.
       *
       * So a key change routes through the reference-following rename, and
       * a rename that would collide with another field is refused rather
       * than merged. Every other patch (label, type, required) addresses
       * nothing and stays local. */
      if (typeof patch.key === 'string' && patch.key !== fieldKey) {
        const outcome = renameOfferingField(previous, typeKey, fieldKey, patch.key);
        return outcome.ok ? outcome.document : previous;
      }
      return {
        ...previous,
        offerings: {
          ...previous.offerings,
          types: previous.offerings.types.map((type) =>
            type.key === typeKey
              ? { ...type, fields: type.fields.map((field) => (field.key === fieldKey ? { ...field, ...patch } : field)) }
              : type),
        },
      };
    });
  }

  function removeField(typeKey: string, fieldKey: string) {
    setDocument((previous) => ({
      ...previous,
      offerings: {
        ...previous.offerings,
        types: previous.offerings.types.map((type) =>
          type.key === typeKey ? { ...type, fields: type.fields.filter((field) => field.key !== fieldKey) } : type),
      },
    }));
  }

  return (
    <div className="wt-lab-section">
      <div className="wt-lab-section__head">
        <div>
          <p className="wt-lab-section__title">Offerings</p>
          <p className="wt-lab-section__hint">
            What this merchant sells. Each type declares its own fields — money fields become this
            offering&rsquo;s pricing constants below.
          </p>
        </div>
        <button type="button" className="wt-add-btn" onClick={addType}>+ Add offering type</button>
      </div>
      <div className="wt-lab-section__body space-y-4">
        {document.offerings.types.length === 0 && (
          <p className="text-[13px] text-[color:var(--wt-text-4)]">No offering types yet.</p>
        )}
        {document.offerings.types.map((type) => {
          const items = document.offerings.items.filter((item) => item.type === type.key);
          /* Live, so the refusal below disappears the moment the merchant
           * clears the last reference rather than lingering as stale advice. */
          const references = offeringTypeReferences(document, type.key);
          const refusal = blocked?.typeKey === type.key && references.length > 0 ? blocked : null;
          return (
            <div key={type.key} className="wt-row">
              <div className="wt-row__head">
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <input
                    className="wt-input wt-input--sm max-w-[10rem]"
                    value={type.label}
                    onChange={(e) => setDocument((previous) => ({
                      ...previous,
                      offerings: {
                        ...previous.offerings,
                        types: previous.offerings.types.map((t) =>
                          t.key === type.key ? { ...t, label: e.target.value } : t),
                      },
                    }))}
                    aria-label="Type label"
                  />
                  <span className="wt-mono text-[11px] text-[color:var(--wt-text-4)]">{type.key}</span>
                </div>
                <button
                  type="button"
                  className="wt-remove-btn"
                  /* Deliberately NOT disabled while references exist. A
                   * disabled control cannot explain itself, and "why can I
                   * not delete this" is the whole question here. Clicking
                   * refuses, and says exactly what is in the way. */
                  aria-describedby={refusal === null ? undefined : `blocked-${type.key}`}
                  onClick={() => removeType(type.key)}
                >
                  remove type
                </button>
              </div>

              {refusal !== null && (
                <div id={`blocked-${type.key}`} className="wt-notice wt-notice--error mb-3 text-[12.5px]">
                  <p>
                    <strong>{type.label} cannot be deleted</strong> because it is used by:
                  </p>
                  <ul className="mt-1.5 space-y-0.5">
                    {refusal.references.map((reference) => (
                      <li key={`${reference.kind}:${reference.id}`}>
                        &bull; {reference.label}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-[color:var(--wt-text-3)]">
                    Remove or repoint these references first. Nothing was deleted.
                  </p>
                </div>
              )}

              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--wt-text-4)]">
                Fields
              </p>
              <div className="space-y-2">
                {type.fields.map((field) => (
                  <div key={field.key} className="wt-grid items-end">
                    <Field label="Key">
                      <input
                        className="wt-input wt-input--sm wt-input--mono"
                        value={field.key}
                        onChange={(e) => updateField(type.key, field.key, { key: e.target.value })}
                      />
                    </Field>
                    <Field label="Label">
                      <input
                        className="wt-input wt-input--sm"
                        value={field.label}
                        onChange={(e) => updateField(type.key, field.key, { label: e.target.value })}
                      />
                    </Field>
                    <Field label="Type">
                      <Select
                        className="wt-input--sm"
                        value={field.type}
                        onChange={(value) => updateField(type.key, field.key, { type: value })}
                        options={FIELD_TYPES.map((t) => ({ value: t, label: t }))}
                      />
                    </Field>
                    <Field label="Required">
                      <Select
                        className="wt-input--sm"
                        value={field.required === true ? 'true' : 'false'}
                        onChange={(value) => updateField(type.key, field.key, { required: value === 'true' })}
                        options={[{ value: 'false', label: 'no' }, { value: 'true', label: 'yes' }]}
                      />
                    </Field>
                    <button type="button" className="wt-remove-btn h-fit" onClick={() => removeField(type.key, field.key)}>
                      remove field
                    </button>
                  </div>
                ))}
                <button type="button" className="wt-add-btn" onClick={() => addField(type.key)}>+ Add field</button>
              </div>

              <p className="mb-2 mt-4 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--wt-text-4)]">
                {type.label_singular} items
              </p>
              <div className="space-y-2">
                {items.map((item) => (
                  <div key={item.id} className="wt-row !bg-white">
                    <div className="wt-row__head">
                      <span className="wt-mono text-[11px] text-[color:var(--wt-text-4)]">{item.id}</span>
                      <div className="flex items-center gap-3">
                        <Select
                          className="wt-input--sm"
                          value={item.active ? 'active' : 'inactive'}
                          onChange={(value) => updateItem(item.id, { active: value === 'active' })}
                          options={[{ value: 'active', label: 'active' }, { value: 'inactive', label: 'inactive' }]}
                        />
                        <button type="button" className="wt-remove-btn" onClick={() => removeItem(item.id)}>remove</button>
                      </div>
                    </div>
                    <div className="wt-grid">
                      {type.fields.map((field) => (
                        <Field key={field.key} label={`${field.label}${field.type === 'money' ? ` (${document.currency})` : ''}`}>
                          {field.type === 'boolean' ? (
                            <Select
                              value={String(item.values[field.key] ?? false)}
                              onChange={(value) => updateItemValue(item.id, field.key, value === 'true')}
                              options={[{ value: 'false', label: 'no' }, { value: 'true', label: 'yes' }]}
                            />
                          ) : field.type === 'select' ? (
                            <Select
                              value={String(item.values[field.key] ?? '')}
                              onChange={(value) => updateItemValue(item.id, field.key, value)}
                              options={[{ value: '', label: 'Select…' }, ...(field.options ?? []).map((o) => ({ value: o, label: o }))]}
                            />
                          ) : (
                            <input
                              className={`wt-input ${field.type === 'money' || field.type === 'number' ? 'wt-input--mono' : ''}`}
                              inputMode={field.type === 'money' || field.type === 'number' ? 'decimal' : 'text'}
                              value={
                                Array.isArray(item.values[field.key])
                                  ? (item.values[field.key] as readonly string[]).join(', ')
                                  : String(item.values[field.key] ?? '')
                              }
                              placeholder={field.type === 'money' ? '182.50' : undefined}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (field.type === 'tags') updateItemValue(item.id, field.key, raw.split(',').map((s) => s.trim()).filter(Boolean));
                                else if (field.type === 'number') updateItemValue(item.id, field.key, raw === '' ? '' : Number(raw));
                                else updateItemValue(item.id, field.key, raw);
                              }}
                            />
                          )}
                          <ValueProvenanceMark
                            provenance={provenanceAt(document, offeringValuePointer(item.id, field.key))}
                            blocking={requiresMerchantConfirmation(field.key, field.type)}
                            onConfirm={() => confirmImportedValue(item.id, field.key)}
                          />
                        </Field>
                      ))}
                    </div>
                    {/* Presentation, stored beside the contract rather than
                      * in it. No provenance mark and no review gate: an
                      * image asserts nothing commercial, so there is
                      * nothing here for a merchant to vouch for. */}
                    <div className="mt-2 border-t border-[color:var(--wt-border)] pt-2">
                      <ImageUploadField
                        label="Image"
                        hint="Shown with this offering on your buyer surface. Not part of your Commerce Contract."
                        value={profile.offering_media[item.id]?.image_url}
                        onChange={(value) => setItemImage(item.id, value)}
                        aspect="wide"
                        merchantId={merchantId}
                        adminPassword={adminPassword}
                      />
                    </div>
                  </div>
                ))}
                <button type="button" className="wt-add-btn" onClick={() => addItem(type.key)}>
                  + Add {type.label_singular.toLowerCase()}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── variables (buyer inputs) ── */

function VariablesSection({
  document, setDocument,
}: {
  readonly document: MerchantLabDraftDocument;
  readonly setDocument: (updater: (previous: MerchantLabDraftDocument) => MerchantLabDraftDocument) => void;
}) {
  function add() {
    setDocument((previous) => ({
      ...previous,
      inputs: [...previous.inputs, { key: hexId('var'), label: 'New variable', type: 'integer', required: true }],
    }));
  }
  function update(key: string, patch: Record<string, unknown>) {
    setDocument((previous) => ({
      ...previous,
      inputs: previous.inputs.map((input) => (input.key === key ? { ...input, ...patch } : input)),
    }));
  }
  function remove(key: string) {
    setDocument((previous) => ({ ...previous, inputs: previous.inputs.filter((input) => input.key !== key) }));
  }

  return (
    <div className="wt-lab-section">
      <div className="wt-lab-section__head">
        <div>
          <p className="wt-lab-section__title">Variables</p>
          <p className="wt-lab-section__hint">What the buyer supplies. Every offer this merchant resolves is priced on these.</p>
        </div>
        <button type="button" className="wt-add-btn" onClick={add}>+ Add variable</button>
      </div>
      <div className="wt-lab-section__body space-y-2">
        {document.inputs.length === 0 && <p className="text-[13px] text-[color:var(--wt-text-4)]">No variables yet.</p>}
        {document.inputs.map((input) => (
          <div key={input.key} className="wt-row">
            <div className="wt-grid">
              <Field label="Key">
                <input className="wt-input wt-input--mono" value={input.key} onChange={(e) => update(input.key, { key: e.target.value })} />
              </Field>
              <Field label="Label">
                <input className="wt-input" value={input.label} onChange={(e) => update(input.key, { label: e.target.value })} />
              </Field>
              <Field label="Type">
                <Select value={input.type} onChange={(value) => update(input.key, { type: value })} options={INPUT_TYPES.map((t) => ({ value: t, label: t }))} />
              </Field>
              <Field label="Required">
                <Select
                  value={input.required === true ? 'true' : 'false'}
                  onChange={(value) => update(input.key, { required: value === 'true' })}
                  options={[{ value: 'false', label: 'no' }, { value: 'true', label: 'yes' }]}
                />
              </Field>
              {input.type === 'integer' && (
                <>
                  <Field label="Minimum">
                    <input className="wt-input wt-input--mono" type="number" value={input.min ?? ''} onChange={(e) => update(input.key, { min: e.target.value === '' ? undefined : Number(e.target.value) })} />
                  </Field>
                  <Field label="Maximum">
                    <input className="wt-input wt-input--mono" type="number" value={input.max ?? ''} onChange={(e) => update(input.key, { max: e.target.value === '' ? undefined : Number(e.target.value) })} />
                  </Field>
                </>
              )}
              {input.type === 'select' && (
                <Field label="Options (comma separated)" className="sm:col-span-2">
                  <input
                    className="wt-input"
                    value={(input.options ?? []).join(', ')}
                    onChange={(e) => update(input.key, { options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
                  />
                </Field>
              )}
              <Field label="Prompt (asked when missing)" className="sm:col-span-2">
                <input className="wt-input" value={input.prompt ?? ''} onChange={(e) => update(input.key, { prompt: e.target.value })} />
              </Field>
            </div>
            <button type="button" className="wt-remove-btn mt-2" onClick={() => remove(input.key)}>remove variable</button>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── pricing rules ── */

function moneyFieldsOf(document: MerchantLabDraftDocument, offeringType: string): readonly string[] {
  return document.offerings.types.find((t) => t.key === offeringType)?.fields
    .filter((f) => f.type === 'money').map((f) => f.key) ?? [];
}


function PricingSection({
  document, setDocument,
}: {
  readonly document: MerchantLabDraftDocument;
  readonly setDocument: (updater: (previous: MerchantLabDraftDocument) => MerchantLabDraftDocument) => void;
}) {
  const integerInputs = document.inputs.filter((i) => i.type === 'integer').map((i) => i.key);
  const booleanInputs = document.inputs.filter((i) => i.type === 'boolean').map((i) => i.key);

  function add() {
    const firstType = document.offerings.types[0];
    setDocument((previous) => ({
      ...previous,
      pricing: [
        ...previous.pricing,
        {
          id: hexId('price'),
          offering_type: firstType?.key ?? '',
          base_field: firstType ? moneyFieldsOf(previous, firstType.key)[0] ?? '' : '',
        },
      ],
    }));
  }
  function update(id: string, patch: Partial<DraftPricingRule>) {
    setDocument((previous) => ({ ...previous, pricing: previous.pricing.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)) }));
  }
  function remove(id: string) {
    setDocument((previous) => ({ ...previous, pricing: previous.pricing.filter((rule) => rule.id !== id) }));
  }
  function toggleQuantityInput(rule: DraftPricingRule, key: string) {
    const current = rule.quantity_inputs ?? [];
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    update(rule.id, { quantity_inputs: next.length === 0 ? undefined : next });
  }

  return (
    <div className="wt-lab-section">
      <div className="wt-lab-section__head">
        <div>
          <p className="wt-lab-section__title">Pricing</p>
          <p className="wt-lab-section__hint">
            Deterministic rules only — a money field, multiplied by the variables that scale it.
            No expression language, no free-form formula text.
          </p>
        </div>
        <button type="button" className="wt-add-btn" disabled={document.offerings.types.length === 0} onClick={add}>+ Add pricing rule</button>
      </div>
      <div className="wt-lab-section__body space-y-3">
        {document.pricing.length === 0 && <p className="text-[13px] text-[color:var(--wt-text-4)]">No pricing rules yet.</p>}
        {document.pricing.map((rule) => {
          const moneyFields = moneyFieldsOf(document, rule.offering_type);
          return (
            <div key={rule.id} className="wt-row">
              <div className="wt-row__head">
                <span className="wt-row__title wt-mono">{pricingFormula(rule)}</span>
                <button type="button" className="wt-remove-btn" onClick={() => remove(rule.id)}>remove rule</button>
              </div>
              <div className="wt-grid">
                <Field label="Offering type">
                  <Select
                    value={rule.offering_type}
                    onChange={(value) => update(rule.id, { offering_type: value, base_field: moneyFieldsOf(document, value)[0] ?? '' })}
                    options={document.offerings.types.map((t) => ({ value: t.key, label: t.label }))}
                  />
                </Field>
                <Field label="Base price field">
                  <Select
                    value={rule.base_field}
                    onChange={(value) => update(rule.id, { base_field: value })}
                    options={moneyFields.map((f) => ({ value: f, label: f }))}
                  />
                </Field>
                <Field label="Selection when multiple match">
                  <Select
                    value={rule.selection ?? 'sole_match'}
                    onChange={(value) => update(rule.id, { selection: value as SelectionStrategy })}
                    options={SELECTION_STRATEGIES.map((s) => ({ value: s, label: s }))}
                  />
                </Field>
                <Field label="Factor (optional, e.g. 1.5)">
                  <input className="wt-input wt-input--mono" value={rule.factor ?? ''} placeholder="1" onChange={(e) => update(rule.id, { factor: e.target.value === '' ? undefined : e.target.value })} />
                </Field>
                <Field label="Unit note (optional)">
                  <input className="wt-input" value={rule.unit_note ?? ''} placeholder="/ night" onChange={(e) => update(rule.id, { unit_note: e.target.value === '' ? undefined : e.target.value })} />
                </Field>
              </div>
              {integerInputs.length > 0 && (
                <div className="mt-2">
                  <p className="wt-field__label mb-1">Multiply by</p>
                  <div className="flex flex-wrap gap-1.5">
                    {integerInputs.map((key) => (
                      <button
                        key={key}
                        type="button"
                        className="wt-chip"
                        style={(rule.quantity_inputs ?? []).includes(key) ? { ['--wt-tone' as string]: 'var(--wt-accent-ink)' } : undefined}
                        onClick={() => toggleQuantityInput(rule, key)}
                      >
                        {(rule.quantity_inputs ?? []).includes(key) ? '✓ ' : ''}{key}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {booleanInputs.length > 0 && (
                <p className="mt-2 text-[11.5px] text-[color:var(--wt-text-4)]">
                  Conditional factors (per boolean variable) can be added once this rule is saved — edit the
                  draft JSON via a follow-up pass if needed today.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── rules / constraints ── */

function RulesSection({
  document, setDocument,
}: {
  readonly document: MerchantLabDraftDocument;
  readonly setDocument: (updater: (previous: MerchantLabDraftDocument) => MerchantLabDraftDocument) => void;
}) {
  function add() {
    const firstType = document.offerings.types[0];
    setDocument((previous) => ({
      ...previous,
      rules: [...previous.rules, { id: hexId('rule'), type: 'require_offering', offering_type: firstType?.key ?? '' }],
    }));
  }
  function update(id: string, patch: Record<string, unknown>) {
    setDocument((previous) => ({ ...previous, rules: previous.rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)) }));
  }
  function remove(id: string) {
    setDocument((previous) => ({ ...previous, rules: previous.rules.filter((rule) => rule.id !== id) }));
  }

  return (
    <div className="wt-lab-section">
      <div className="wt-lab-section__head">
        <div>
          <p className="wt-lab-section__title">Rules &amp; constraints</p>
          <p className="wt-lab-section__hint">Require an offering type, gate one behind a variable, or filter candidates by a field.</p>
        </div>
        <button type="button" className="wt-add-btn" disabled={document.offerings.types.length === 0} onClick={add}>+ Add rule</button>
      </div>
      <div className="wt-lab-section__body space-y-3">
        {document.rules.length === 0 && <p className="text-[13px] text-[color:var(--wt-text-4)]">No rules yet.</p>}
        {document.rules.map((rule) => {
          const type = document.offerings.types.find((t) => t.key === rule.offering_type);
          return (
            <div key={rule.id} className="wt-row">
              <div className="wt-row__head">
                <span className="wt-row__title wt-mono">{rule.id}</span>
                <button type="button" className="wt-remove-btn" onClick={() => remove(rule.id)}>remove rule</button>
              </div>
              <div className="wt-grid">
                <Field label="Rule type">
                  <Select value={rule.type} onChange={(value) => update(rule.id, { type: value as RuleType })} options={RULE_TYPES.map((t) => ({ value: t, label: t }))} />
                </Field>
                <Field label="Offering type">
                  <Select value={rule.offering_type} onChange={(value) => update(rule.id, { offering_type: value })} options={document.offerings.types.map((t) => ({ value: t.key, label: t.label }))} />
                </Field>
                {rule.type === 'enable_when' && (
                  <Field label="Enabled by (boolean variable)">
                    <Select
                      value={rule.input ?? ''}
                      onChange={(value) => update(rule.id, { input: value })}
                      options={document.inputs.filter((i) => i.type === 'boolean').map((i) => ({ value: i.key, label: i.key }))}
                    />
                  </Field>
                )}
                {rule.type === 'filter_offerings' && (
                  <>
                    <Field label="Field">
                      <Select
                        value={rule.field ?? ''}
                        onChange={(value) => update(rule.id, { field: value })}
                        options={(type?.fields ?? []).map((f) => ({ value: f.key, label: f.key }))}
                      />
                    </Field>
                    <Field label="Comparison">
                      <Select value={rule.op ?? 'eq'} onChange={(value) => update(rule.id, { op: value as ComparisonOp })} options={COMPARISON_OPS.map((o) => ({ value: o, label: o }))} />
                    </Field>
                    <Field label="Against variable">
                      <Select
                        value={rule.input ?? ''}
                        onChange={(value) => update(rule.id, { input: value === '' ? undefined : value, value: undefined })}
                        options={[{ value: '', label: 'Literal value instead →' }, ...document.inputs.map((i) => ({ value: i.key, label: i.key }))]}
                      />
                    </Field>
                    {(rule.input === undefined || rule.input === '') && (
                      <Field label="Literal value">
                        <input className="wt-input" value={String(rule.value ?? '')} onChange={(e) => update(rule.id, { value: e.target.value })} />
                      </Field>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── system policy (never editable here) ── */

function SystemPolicySection() {
  return (
    <div className="wt-lab-section">
      <div className="wt-lab-section__head">
        <div>
          <p className="wt-lab-section__title">Approval &amp; expiry</p>
          <p className="wt-lab-section__hint">Enforced the same way for every merchant right now — not yet a per-contract setting.</p>
        </div>
      </div>
      <div className="wt-lab-section__body space-y-2">
        <div className="wt-policy">
          <span className="wt-policy__label">Merchant approval</span>
          <span className="wt-policy__value">Every offer requires merchant review · System policy</span>
        </div>
        <div className="wt-policy">
          <span className="wt-policy__label">Offer expiry</span>
          <span className="wt-policy__value">900 seconds · System policy</span>
        </div>
      </div>
    </div>
  );
}

function TaxSection({
  document, setDocument,
}: {
  readonly document: MerchantLabDraftDocument;
  readonly setDocument: (updater: (previous: MerchantLabDraftDocument) => MerchantLabDraftDocument) => void;
}) {
  return (
    <div className="wt-lab-section">
      <div className="wt-lab-section__head">
        <div>
          <p className="wt-lab-section__title">Tax treatment</p>
          <p className="wt-lab-section__hint">Informational to the resolver today; it does not yet change a computed total.</p>
        </div>
      </div>
      <div className="wt-lab-section__body">
        <div className="wt-grid max-w-md">
          <Field label="Mode">
            <Select
              value={document.tax_treatment.mode}
              onChange={(value) => setDocument((previous) => ({ ...previous, tax_treatment: { ...previous.tax_treatment, mode: value as TaxMode } }))}
              options={TAX_MODES.map((m) => ({ value: m, label: m }))}
            />
          </Field>
          <Field label="Rate (basis points, optional)">
            <input
              className="wt-input wt-input--mono"
              type="number"
              value={document.tax_treatment.rate_bps ?? ''}
              onChange={(e) => setDocument((previous) => ({
                ...previous,
                tax_treatment: { ...previous.tax_treatment, rate_bps: e.target.value === '' ? undefined : Number(e.target.value) },
              }))}
            />
          </Field>
        </div>
      </div>
    </div>
  );
}

/* ── test resolution against the draft ── */

function TestResolutionSection({
  merchantId, draftId, document, adminPassword,
}: {
  readonly merchantId: string;
  readonly draftId: string;
  readonly document: MerchantLabDraftDocument;
  readonly adminPassword: string;
}) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ResolutionResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const inputs: Record<string, string | number | boolean> = {};
      for (const input of document.inputs) {
        const raw = form[input.key];
        if (raw === undefined || raw === '') continue;
        inputs[input.key] = input.type === 'integer' ? Number(raw) : input.type === 'boolean' ? raw === 'true' : raw;
      }
      const outcome = await testResolveMerchantLabDraft(merchantId, draftId, inputs, adminPassword);
      setResult(outcome);
    } catch (err) {
      setError(err instanceof CoreApiError ? err.message : 'Test Resolution failed.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="wt-lab-section">
      <div className="wt-lab-section__head">
        <div>
          <p className="wt-lab-section__title">Test Resolution</p>
          <p className="wt-lab-section__hint">
            Runs the real deterministic resolver against this exact draft. Nothing is created — no
            Quote, no Session — and the AI never prices anything.
          </p>
        </div>
      </div>
      <div className="wt-lab-section__body space-y-3">
        <div className="wt-grid">
          {document.inputs.map((input) => (
            <Field key={input.key} label={`${input.label}${input.required ? ' *' : ''}`}>
              {input.type === 'boolean' ? (
                <Select value={form[input.key] ?? ''} onChange={(value) => setForm((f) => ({ ...f, [input.key]: value }))} options={[{ value: '', label: 'Not specified' }, { value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]} />
              ) : input.type === 'select' ? (
                <Select value={form[input.key] ?? ''} onChange={(value) => setForm((f) => ({ ...f, [input.key]: value }))} options={[{ value: '', label: 'Not specified' }, ...(input.options ?? []).map((o) => ({ value: o, label: o }))]} />
              ) : (
                <input className="wt-input" inputMode={input.type === 'integer' ? 'numeric' : 'text'} value={form[input.key] ?? ''} onChange={(e) => setForm((f) => ({ ...f, [input.key]: e.target.value }))} placeholder={input.prompt} />
              )}
            </Field>
          ))}
        </div>
        <button type="button" className="wt-btn wt-btn--primary" disabled={running} onClick={() => void run()}>
          {running ? 'Resolving…' : 'Run Test Resolution'}
        </button>

        {error !== null && <div className="wt-notice wt-notice--error">{error}</div>}

        {result?.status === 'missing_inputs' && (
          <div className="wt-notice wt-notice--warn">
            Required: {result.missing.map((m) => m.label).join(', ')}
          </div>
        )}
        {result?.status === 'unresolvable' && (
          <div className="wt-notice wt-notice--warn">
            <ul className="wt-issues">
              {result.reasons.map((reason, index) => <li key={index}><b>{reason.code}</b> {reason.detail}</li>)}
            </ul>
          </div>
        )}
        {result?.status === 'resolved' && (
          <div className="wt-notice wt-notice--ok">
            <p className="font-semibold">
              {formatMinor(result.result.total.amount_minor, result.result.total.currency)}
            </p>
            <ul className="mt-1.5 space-y-1">
              {result.result.line_items.map((line) => (
                <li key={line.line_id} className="flex items-baseline justify-between gap-3">
                  <span>{line.name}{line.unit_note ? ` · ${line.unit_note}` : ''}</span>
                  <span className="wt-mono">{formatMinor(line.amount.amount_minor, line.amount.currency)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── main editor ── */

const legacyDisplayName = (contract: CommerceContract) =>
  contract.merchant.name || contract.merchantSlug;

/**
 * A legacy browser-local draft found for this merchant.
 *
 * This is an offer, never a fallback: the workspace it appears in is the
 * server-backed one either way. "Load into this draft" projects the legacy
 * contract onto the authoring document and leaves it UNSAVED, so the
 * merchant reviews it and presses Save draft like any other edit — an
 * import never writes on their behalf.
 */
function LegacyDraftOffer({
  legacyDraft,
  contractId,
  onLoad,
  onDiscard,
}: {
  readonly legacyDraft: CommerceContract;
  readonly contractId: string;
  readonly onLoad: (document: MerchantLabDraftDocument, droppedKeywordRanking: readonly string[]) => void;
  readonly onDiscard: () => void;
}) {
  const flows = importableFlows(legacyDraft);
  const [flowKey, setFlowKey] = useState(flows.length === 1 ? flows[0]!.key : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setBusy(true);
    setError(null);
    try {
      const projected = await draftDocumentFromLegacyContract(legacyDraft, { flowKey, contractId });
      onLoad(projected.document, projected.droppedKeywordRanking);
    } catch (failure) {
      setError(
        failure instanceof CoreAdapterError
          ? `This legacy draft uses commerce Core cannot represent exactly: ${failure.message}`
          : failure instanceof Error ? failure.message : 'The legacy draft could not be imported.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wt-lab-section">
      <div className="wt-lab-section__body">
        <p className="text-[13px] font-medium text-[color:var(--wt-text)]">
          This browser still holds an old local draft for “{legacyDisplayName(legacyDraft)}”
        </p>
        <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--wt-text-3)]">
          It is <strong>not</strong> being used by this workspace — the draft below is the
          server-backed one, and is the same on every browser. Load the old draft in to
          continue from it, or discard it. Loading leaves the changes unsaved for you to
          review first.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          {flows.length !== 1 && (
            <Field label="Buyer flow to import" className="min-w-[12rem]">
              <Select
                value={flowKey}
                onChange={setFlowKey}
                options={[
                  { value: '', label: flows.length === 0 ? 'No flows in the old draft' : 'Select the exact flow…' },
                  ...flows.map((flow) => ({ value: flow.key, label: flow.label })),
                ]}
              />
            </Field>
          )}
          <button
            type="button"
            className="wt-btn wt-btn--ghost"
            disabled={busy || flowKey === ''}
            onClick={() => void load()}
          >
            {busy ? 'Loading…' : 'Load into this draft'}
          </button>
          <button type="button" className="wt-btn wt-btn--ghost" disabled={busy} onClick={onDiscard}>
            Discard old draft
          </button>
        </div>
        {error !== null && (
          <p className="mt-2 text-[12.5px] text-[color:var(--wt-execution)]">{error}</p>
        )}
      </div>
    </div>
  );
}

export default function MerchantLabEditor({
  slug,
  contract,
  adminPassword,
  onAdminPasswordChange,
  legacyDraft = null,
  onDiscardLegacy,
}: {
  readonly slug: string;
  readonly contract: CommerceContractV0 | null;
  readonly adminPassword: string;
  readonly onAdminPasswordChange: (value: string) => void;
  /** A pre-persistence browser-local draft, if this browser has one. Offered
   *  for explicit import or discard; never used to choose what renders. */
  readonly legacyDraft?: CommerceContract | null;
  readonly onDiscardLegacy?: () => void;
}) {
  const [published, setPublished] = useState<CommerceContractV0 | null>(contract);
  const [draft, setDraft] = useState<MerchantLabDraftWire | null>(null);
  /* The Business Profile is loaded with the workspace but lives on its own
   * lifecycle: its own baseline, its own dirty state, its own save. It is
   * never compiled, never hashed and never published. */
  const [profile, setProfileState] = useState<MerchantProfileDocument | null>(null);
  const [profileBaseline, setProfileBaseline] = useState<MerchantProfileDocument | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  /* Mirrors `profileDirty` for the one caller that reads it ACROSS AN AWAIT.
   * `unlock()` runs again after a publish, and the merchant can still be
   * editing presentation while that request is in flight -- so the closure
   * that started the reload cannot be trusted to know what is on screen by
   * the time it finishes. A ref always can. */
  const profileDirtyRef = useRef(false);
  const [baseline, setBaseline] = useState<MerchantLabDraftDocument | null>(null);
  const [document, setDocumentState] = useState<MerchantLabDraftDocument | null>(null);
  const [loading, setLoading] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'error'; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  /* A one-shot note handed over by onboarding (e.g. what an import could not
   * carry across). Read once and cleared, so it never becomes sticky state. */
  const [handover, setHandover] = useState<string | null>(null);

  useEffect(() => {
    try {
      const note = window.sessionStorage.getItem('oc_import_note');
      if (note !== null) {
        window.sessionStorage.removeItem('oc_import_note');
        setHandover(note);
      }
    } catch { /* no session storage — nothing to hand over */ }
  }, []);

  function setDocument(updater: (previous: MerchantLabDraftDocument) => MerchantLabDraftDocument) {
    setDocumentState((previous) => (previous === null ? previous : updater(previous)));
  }

  function setProfile(updater: (previous: MerchantProfileDocument) => MerchantProfileDocument) {
    setProfileState((previous) => (previous === null ? previous : updater(previous)));
  }

  async function unlock() {
    setLoading(true);
    setUnlockError(null);
    try {
      const workspace = await getMerchantLabWorkspace(slug, adminPassword);
      setPublished(workspace.published);
      setDraft(workspace.draft);
      setBaseline(workspace.draft.document);
      setDocumentState(workspace.draft.document);
      /* PRESENTATION IS A DIFFERENT ROW ON A DIFFERENT LIFECYCLE.
       *
       * This function is both the initial load and the reload that follows a
       * publish. Publishing provably never writes the profile row, so a
       * reload triggered by one must not be able to destroy profile edits the
       * merchant has not saved yet -- which is what re-seeding unconditionally
       * did: upload an image, hit Publish, and the freshly uploaded asset was
       * overwritten by the server's older copy and silently orphaned.
       *
       * The baseline is always refreshed, so `profileDirty` keeps measuring
       * against what the server actually holds and the profile's own Save
       * button stays live until the merchant presses it. */
      setProfileBaseline(workspace.profile.document);
      if (!profileDirtyRef.current) setProfileState(workspace.profile.document);
    } catch (error) {
      setUnlockError(error instanceof CoreApiError ? error.message : 'Could not load the Merchant Lab draft.');
    } finally {
      setLoading(false);
    }
  }

  const dirty = useMemo(
    () => (baseline !== null && document !== null ? isDraftDirty(baseline, document) : false),
    [baseline, document],
  );
  const profileDirty = useMemo(
    () => (profileBaseline !== null && profile !== null
      ? !sameMerchantProfile(profileBaseline, profile)
      : false),
    [profileBaseline, profile],
  );
  useEffect(() => { profileDirtyRef.current = profileDirty; }, [profileDirty]);
  /* The same function the server's publish gate calls, so what the merchant
   * is told here and what the server enforces cannot drift apart. */
  const readiness = useMemo(
    () => (document === null
      ? { ready: true, unconfirmedValues: [], structureReviewRequired: false }
      : publicationReadiness(document)),
    [document],
  );
  const unconfirmed = readiness.unconfirmedValues;
  const changes = useMemo(
    () => (baseline !== null && document !== null ? summarizeDraftChanges(baseline, document) : []),
    [baseline, document],
  );

  async function save(): Promise<MerchantLabDraftWire | null> {
    if (draft === null || document === null) return null;
    setSaving(true);
    setNotice(null);
    try {
      /* PRESENTATION AND COMMERCE ARE TWO ROWS, BUT ONE SAVE BUTTON.
       *
       * Offering images are edited in the offerings panel, which has no
       * save control of its own -- the only one that ever wrote the profile
       * row lives in the Business Profile panel further up the page. So a
       * merchant who set a product image and pressed Save was told "Saved."
       * while the image was never written, and lost it on the next load.
       *
       * Flushing it here does not merge the two lifecycles: this writes a
       * second row, mints no Contract version, compiles nothing and hashes
       * nothing. It only makes the success message true. */
      if (profileDirtyRef.current) await persistProfile();
      const saved = await saveMerchantLabDraft(slug, draft.draft_id, draft.revision, document, adminPassword, {
        idempotencyKey: `mld:save:${draft.draft_id}:${draft.revision}:${crypto.randomUUID()}`,
      });
      setDraft(saved);
      setBaseline(saved.document);
      setDocumentState(saved.document);
      setNotice({ tone: 'ok', message: 'Saved.' });
      return saved;
    } catch (error) {
      setNotice({
        tone: 'error',
        message: error instanceof CoreApiError ? error.message : 'Save failed.',
      });
      return null;
    } finally {
      setSaving(false);
    }
  }

  /**
   * Save presentation.
   *
   * Separate from `save()` on purpose: this writes a different row, on a
   * different lifecycle, with different consequences. A draft save stages
   * something that must still pass a publication gate before it means
   * anything commercially; a profile save takes effect the moment it
   * returns, because nothing it contains is a commercial claim.
   */
  /**
   * Write the profile row. Throws on failure, so every caller decides for
   * itself what to report -- the profile's own button says one thing, a
   * draft save that carried presentation along says another.
   *
   * `profileDirtyRef` is cleared here rather than left to the effect that
   * normally mirrors it: callers continue synchronously after this resolves
   * and must not re-flush, or re-decide, against a stale flag.
   */
  async function persistProfile(): Promise<void> {
    if (profile === null) return;
    const saved = await saveMerchantProfileRequest(slug, profile, adminPassword, {
      idempotencyKey: `mlp:save:${slug}:${crypto.randomUUID()}`,
    });
    /* Re-seed from the server's normalised copy, not from what was typed:
     * a rejected URL or a trimmed field should show as it will actually
     * render, not as it was entered. */
    setProfileState(saved.document);
    setProfileBaseline(saved.document);
    profileDirtyRef.current = false;
  }

  async function saveProfile() {
    if (profile === null) return;
    setSavingProfile(true);
    setNotice(null);
    try {
      await persistProfile();
      setNotice({ tone: 'ok', message: 'Business profile saved.' });
    } catch (error) {
      setNotice({
        tone: 'error',
        message: error instanceof CoreApiError ? error.message : 'Could not save the business profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function publish() {
    if (draft === null) return;
    if (!readiness.ready) {
      const reasons: string[] = [];
      if (unconfirmed.length > 0) {
        reasons.push(`${unconfirmed.length} imported commercial value(s) still need your confirmation `
          + `(${unconfirmed.map((v) => `${v.typeLabel} · ${v.fieldLabel}`).join(', ')})`);
      }
      if (readiness.structureReviewRequired) {
        reasons.push('the imported commerce structure has not been reviewed');
      }
      setNotice({ tone: 'error', message: `Publication blocked: ${reasons.join('; and ')}.` });
      return;
    }
    setPublishing(true);
    setNotice(null);
    try {
      const current = dirty ? await save() : draft;
      if (current === null) return;
      /* `save()` only runs when the DRAFT changed. A merchant who edited
       * nothing but images and pressed Publish would otherwise publish a
       * contract and leave the pictures unwritten. */
      if (profileDirtyRef.current) await persistProfile();
      const result = await publishMerchantLabDraft(slug, current.draft_id, current.revision, adminPassword, {
        idempotencyKey: `mld:publish:${current.draft_id}:${current.revision}`,
      });
      setNotice({ tone: 'ok', message: `Published v${result.version}.` });
      await unlock(); // reload: a fresh open draft is created server-side for the next round of edits
    } catch (error) {
      setNotice({
        tone: 'error',
        message: error instanceof CoreApiError ? error.message : 'Publish failed.',
      });
    } finally {
      setPublishing(false);
    }
  }

  const unlocked = draft !== null && document !== null && profile !== null;

  return (
    <div className="wt mx-auto max-w-5xl px-5 py-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="wt-mono text-[11px] text-[color:var(--wt-text-4)]">merchant lab · {slug}</p>
          <h1 className="mt-1 text-[22px] font-semibold tracking-[-0.02em] text-[color:var(--wt-text)]">
            {profile?.display_name ?? slug}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="wt-chip" style={published ? { ['--wt-tone' as string]: 'var(--wt-merchant)' } : undefined}>
            Published {published ? `v${published.version}` : '— none yet'}
          </span>
          {unlocked && (
            <span className="wt-chip" style={{ ['--wt-tone' as string]: 'var(--wt-accent-ink)' }}>
              Draft v{(draft.base_version ?? 0) + 1}{dirty ? ` · ${changes.length} unpublished change${changes.length === 1 ? '' : 's'}` : ' · saved'}
            </span>
          )}
        </div>
      </div>

      {!unlocked ? (
        <div className="wt-lab-section">
          <div className="wt-lab-section__body flex flex-wrap items-end gap-3">
            <Field label="Server administrator password" className="min-w-[16rem]">
              <input
                type="password"
                autoComplete="current-password"
                className="wt-input"
                value={adminPassword}
                onChange={(e) => onAdminPasswordChange(e.target.value)}
                placeholder="Required to open the editable draft"
              />
            </Field>
            <button type="button" className="wt-btn wt-btn--primary" disabled={loading || adminPassword.length === 0} onClick={() => void unlock()}>
              {loading ? 'Loading…' : 'Open Merchant Lab'}
            </button>
            {unlockError !== null && <p className="w-full text-[12.5px] text-[color:var(--wt-execution)]">{unlockError}</p>}
            <p className="w-full text-[12.5px] text-[color:var(--wt-text-4)]">
              Contact revanth@zolofy.co for access.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="wt-lab-section wt-actionbar">
            <div className="wt-lab-section__body flex flex-wrap items-center gap-3">
              <button type="button" className="wt-btn wt-btn--ghost" disabled={saving || !dirty} onClick={() => void save()}>
                {saving ? 'Saving…' : 'Save draft'}
              </button>
              <button type="button" className="wt-btn wt-btn--primary" disabled={publishing} onClick={() => void publish()}>
                {publishing ? 'Publishing…' : `Publish v${(draft.base_version ?? 0) + 1}`}
              </button>
              <span className="wt-mono text-[11px] text-[color:var(--wt-text-4)]">
                draft {draft.draft_id} · revision {draft.revision}
              </span>
              {notice !== null && (
                <span className={`wt-notice wt-notice--${notice.tone} !py-1.5 !px-2.5 text-[12px]`}>{notice.message}</span>
              )}
            </div>
            {changes.length > 0 && (
              <div className="border-t border-[color:var(--wt-border)] px-[18px] py-3">
                <p className="wt-field__label mb-1.5">Unpublished changes</p>
                <div className="flex flex-wrap gap-1.5">
                  {changes.map((change) => (
                    <span key={change.section} className="wt-chip">{change.section} {change.note}</span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {legacyDraft !== null && (
            <LegacyDraftOffer
              legacyDraft={legacyDraft}
              contractId={draft.contract_id}
              onLoad={(imported, droppedKeywordRanking) => {
                setDocumentState(imported);
                setNotice({
                  tone: 'warn',
                  message: droppedKeywordRanking.length === 0
                    ? 'Old draft loaded — review it, then Save draft. Nothing is saved yet.'
                    : `Old draft loaded — review it, then Save draft. Keyword ranking was removed from `
                      + `${droppedKeywordRanking.join(', ')}; selection is now by lowest price.`,
                });
              }}
              onDiscard={() => onDiscardLegacy?.()}
            />
          )}

          {handover !== null && (
            <div className="wt-notice wt-notice--warn text-[12.5px]">{handover}</div>
          )}

          {unconfirmed.length > 0 && (
            <div className="wt-notice wt-notice--error text-[12.5px]">
              <p>
                <strong>{unconfirmed.length} imported value(s) need review before you can publish.</strong>{' '}
                These were read from a website, not typed by you — publishing would assert them as your
                own prices and terms. Each is marked “Imported — review required” below; edit it, or
                confirm it as correct.
              </p>
              <p className="mt-1.5 text-[color:var(--wt-text-3)]">
                {unconfirmed.map((value) => `${value.typeLabel} · ${value.fieldLabel}`).join(' · ')}
              </p>
              <button
                type="button"
                className="wt-btn wt-btn--ghost mt-2"
                onClick={() => setDocument((previous) => confirmAllImportedValues(previous))}
              >
                I have reviewed all {unconfirmed.length} — confirm them
              </button>
            </div>
          )}

          {hasImportedStructure(document) && (
            <ImportedStructureReview
              document={document}
              onReview={() => setDocument((previous) =>
                reviewImportedStructure(previous, new Date().toISOString()))}
            />
          )}

          {readiness.ready && carriesImportReview(document) && !hasImportedStructure(document) && (
            <div className="wt-notice wt-notice--warn text-[12.5px]">
              This draft was compiled from an imported website. Every imported value has been
              confirmed by you — use Test Resolution below to see what a buyer would actually be
              quoted before publishing.
            </div>
          )}

          <BusinessProfileSection
            slug={slug}
            profile={profile}
            setProfile={setProfile}
            publishedVersion={published?.version ?? null}
            dirty={profileDirty}
            saving={savingProfile}
            onSave={() => void saveProfile()}
            adminPassword={adminPassword}
          />
          <OfferingTypeSection
            document={document}
            setDocument={setDocument}
            profile={profile}
            setProfile={setProfile}
            merchantId={slug}
            adminPassword={adminPassword}
          />
          <VariablesSection document={document} setDocument={setDocument} />
          <PricingSection document={document} setDocument={setDocument} />
          <RulesSection document={document} setDocument={setDocument} />
          <TaxSection document={document} setDocument={setDocument} />
          <SystemPolicySection />
          <TestResolutionSection merchantId={slug} draftId={draft.draft_id} document={document} adminPassword={adminPassword} />

          <p className="border-t border-[color:var(--wt-border)] pt-4 text-[11px] leading-relaxed text-[color:var(--wt-text-4)]">
            Contract lineage <span className="wt-mono">{draft.contract_id}</span>
            {draft.base_contract_hash !== null && <> · based on <span className="wt-mono">{draft.base_contract_hash}</span></>}
          </p>
        </div>
      )}
    </div>
  );
}
