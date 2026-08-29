'use client';

/* ------------------------------------------------------------------ */
/*  Merchant onboarding — generic import pipeline v1.                  */
/*                                                                     */
/*  URL → map pages → select pages → crawl (server) → extract →        */
/*  review → create draft workspace.                                   */
/*                                                                     */
/*  Every merchant goes through the same server-side pipeline; saved   */
/*  example data is offered only as an explicit fallback when the      */
/*  live import fails. No merchant-specific logic lives here.          */
/* ------------------------------------------------------------------ */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type {
  CommerceContract, CrawlJobStatus, ImportResult, MappedPage, MerchantConfig, Offering, ProvenanceConfidence,
} from '../_lib/types';
import { slugify } from '../_lib/types';
import { curatedFallbackFor, starterImport } from '../_lib/importers';
import { draftDocumentFromLegacyContract, isEmptyDocument } from '../_lib/draft-import';
import { CoreAdapterError } from '../_lib/core-adapter';
import {
  CoreApiError,
  getMerchantLabWorkspace,
  saveMerchantLabDraft,
  saveMerchantProfile,
} from '../_lib/core-api-client';
import {
  VERTICAL_DEFINITIONS,
  defaultCapabilityPacks,
} from '../_lib/vertical-registry';
import ResolutionPreview from './resolution-preview';

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

const INPUT =
  'w-full h-9 rounded-md border border-zinc-200 bg-white px-2.5 text-[13.5px] text-zinc-900 outline-none focus:border-zinc-400 focus:ring-1 focus:ring-zinc-400';
const BTN_PRIMARY =
  'h-9 rounded-md bg-emerald-700 px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-emerald-800 disabled:bg-zinc-100 disabled:text-zinc-400';
const BTN_SECONDARY =
  'h-9 rounded-md border border-zinc-200 bg-white px-3.5 text-[13px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50';

const STEPS = ['Merchant', 'Website', 'Pages', 'Import', 'Review', 'Workspace'] as const;

const PRODUCT_FLOW = [
  ['Import', 'Bring your website, pricing and business rules.'],
  ['Review', 'Confirm what Zolofy is allowed to use.'],
  ['Deploy', 'Put your Zolofy agent on your website.'],
  ['Resolve', 'Customer requests become structured, merchant-controlled offers.'],
  ['Hand off / Close', 'Send qualified opportunities to your team or continue into booking and checkout.'],
] as const;

const WEBSITE_AGENT_BENEFITS = [
  'Respond instantly',
  'Ask only the missing questions',
  'Apply merchant rules consistently',
  'Qualify high-intent buyers',
  'Resolve eligible requests',
  'Escalate exceptions to staff',
] as const;

const MAX_PAGES = 10;
const KEY_STORAGE = 'oc_import_key';
/** One-shot handover note for the Merchant Lab, read and cleared on arrival. */
export const IMPORT_NOTE_STORAGE = 'oc_import_note';

/* ── API client (auth key travels in a header; responses carry no markdown) ── */

class ImportRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

async function importApi<T>(path: string, key: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/opencommerce/import/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', 'x-oc-import-key': key },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!res.ok) throw new ImportRequestError(data.message || `Request failed (${res.status})`, data.error);
  return data as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ── page relevance heuristic for pre-selection ── */

const RELEVANT_PATH =
  /room|stay|accommodat|suite|villa|rate|price|pricing|tariff|menu|service|package|experience|excursion|transfer|tour|activit|dive|spa|offer|book|about|polic|faq/i;

function autoSelect(pages: MappedPage[]): Record<string, boolean> {
  const scored = pages.map((p) => {
    let s = 1;
    try {
      const path = new URL(p.url).pathname;
      if (path === '/' || path === '') s += 5;
      if (RELEVANT_PATH.test(path)) s += 3;
      s -= Math.min(path.split('/').filter(Boolean).length, 4) * 0.5;
    } catch { s = 0; }
    return { p, s };
  });
  scored.sort((a, b) => b.s - a.s);
  const out: Record<string, boolean> = {};
  for (const { p } of scored.slice(0, MAX_PAGES)) out[p.url] = true;
  return out;
}

const CONF_ORDER: ProvenanceConfidence[] = ['low', 'medium', 'high'];

function minConfidence(o: Offering): ProvenanceConfidence | null {
  if (!o.provenance) return null;
  const vals = Object.values(o.provenance);
  if (vals.length === 0) return null;
  return vals.reduce<ProvenanceConfidence>(
    (m, p) => (CONF_ORDER.indexOf(p.confidence) < CONF_ORDER.indexOf(m) ? p.confidence : m),
    'high',
  );
}

function ConfidenceChip({ level }: { level: ProvenanceConfidence }) {
  const tone =
    level === 'high' ? 'bg-emerald-50 text-emerald-700' :
    level === 'medium' ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-700';
  return <span className={cls('rounded px-1.5 py-0.5 text-[10.5px] font-medium', tone)}>{level}</span>;
}

/* ── component ── */

export default function MerchantOnboarding() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [primaryVertical, setPrimaryVertical] = useState('');
  const [capabilityPacks, setCapabilityPacks] = useState<readonly string[]>([]);

  const [url, setUrl] = useState('');
  const [importKey, setImportKey] = useState('');

  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [pages, setPages] = useState<MappedPage[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});

  const [phase, setPhase] = useState<'idle' | 'crawling' | 'extracting' | 'failed'>('idle');
  const [crawl, setCrawl] = useState<CrawlJobStatus | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  /* which stage failed — an extraction failure keeps the crawled pages, so the
   * retry re-runs compilation only and never re-reads the website */
  const [failedStage, setFailedStage] = useState<'crawl' | 'extract' | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [imported, setImported] = useState<ImportResult | null>(null);
  const [enabledTypes, setEnabledTypes] = useState<Record<string, boolean>>({});
  const [excluded, setExcluded] = useState<Record<string, boolean>>({});

  const [error, setError] = useState<string | null>(null);
  /* Writing the compiled import into the merchant's server-side draft is a
   * merchant-control mutation, so it uses the same administrator gate every
   * other draft write does. Held in component state only — never persisted. */
  const [adminPassword, setAdminPassword] = useState('');
  const [createFlowKey, setCreateFlowKey] = useState('');
  const [creating, setCreating] = useState(false);
  const cancelled = useRef(false);
  const router = useRouter();

  useEffect(() => {
    try { setImportKey(window.sessionStorage.getItem(KEY_STORAGE) ?? ''); } catch { /* ignore */ }
    return () => { cancelled.current = true; };
  }, []);

  const effectiveSlug = slugEdited ? slug : (imported?.suggestedSlug || slugify(name));
  const selectedUrls = useMemo(() => Object.keys(selected).filter((u) => selected[u]), [selected]);
  const fallbackAvailable = useMemo(() => curatedFallbackFor(url) !== null, [url]);

  function resetWizard() {
    setStep(0); setName(''); setSlug(''); setSlugEdited(false);
    setPrimaryVertical(''); setCapabilityPacks([]); setUrl('');
    setMapLoading(false); setMapError(null); setPages([]); setSelected({});
    setPhase('idle'); setCrawl(null); setJobId(null); setFailedStage(null); setImportError(null);
    setImported(null); setEnabledTypes({}); setExcluded({}); setError(null);
  }

  function saveKey(v: string) {
    setImportKey(v);
    try { window.sessionStorage.setItem(KEY_STORAGE, v); } catch { /* ignore */ }
  }

  function acceptResult(result: ImportResult) {
    setImported(result);
    if (result.name && !name) setName(result.name);
    const enabled: Record<string, boolean> = {};
    for (const t of result.offeringTypes) enabled[t.key] = true;
    setEnabledTypes(enabled);
    setExcluded({});
    setStep(4);
  }

  async function doMap() {
    setMapError(null); setMapLoading(true);
    try {
      const res = await importApi<{ domain: string; pages: MappedPage[] }>('map', importKey, { url });
      setPages(res.pages);
      setSelected(autoSelect(res.pages));
      setStep(2);
    } catch (e) {
      setMapError(e instanceof Error ? e.message : 'We could not read that website.');
    } finally {
      setMapLoading(false);
    }
  }

  /* Hero entry point — opens the existing flow at the website step with the
   * pasted URL, and starts analysing immediately when access is already set up. */
  function startAnalysis() {
    if (!url.trim()) return;
    setMapError(null);
    setOpen(true);
    setStep(1);
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    if (importKey) void doMap();
  }

  /* Compilation only — reuses the completed crawl job, so retrying after a
   * failed or timed-out extraction never re-reads the website. */
  async function runCompile(id: string) {
    setPhase('extracting'); setImportError(null); setFailedStage(null);
    try {
      const result = await importApi<ImportResult>('extract', importKey, { jobId: id });
      acceptResult(result);
      setPhase('idle');
    } catch (e) {
      setPhase('failed');
      setFailedStage('extract');
      setImportError(
        e instanceof ImportRequestError && e.code === 'extraction_timeout'
          ? 'Compiling took longer than expected and was stopped. Your pages are still saved — try compiling again.'
          : e instanceof Error ? e.message : 'The Commerce Contract could not be compiled.'
      );
    }
  }

  async function runImport() {
    setStep(3); setPhase('crawling'); setImportError(null); setCrawl(null);
    setJobId(null); setFailedStage(null);
    let id: string;
    try {
      const started = await importApi<{ jobId: string }>('crawl', importKey, { url, pages: selectedUrls });
      id = started.jobId;
      setJobId(id);
      let status: CrawlJobStatus;
      do {
        await sleep(1500);
        if (cancelled.current) return;
        status = await importApi<CrawlJobStatus>(`crawl/${id}`, importKey);
        setCrawl(status);
      } while (status.status === 'running');
      if (status.status === 'failed') throw new Error(status.error || 'We could not read the selected pages.');
    } catch (e) {
      setPhase('failed');
      setFailedStage('crawl');
      setImportError(e instanceof Error ? e.message : 'We could not read the selected pages.');
      return;
    }
    await runCompile(id);
  }

  function useCachedFallback() {
    const fb = curatedFallbackFor(url);
    if (fb) acceptResult(fb);
  }

  function useStarter() {
    acceptResult(starterImport(url));
  }

  function chooseVertical(verticalId: string) {
    setPrimaryVertical(verticalId);
    setCapabilityPacks(defaultCapabilityPacks(verticalId));
  }

  /**
   * Land the onboarding result in the SERVER-BACKED authoring draft.
   *
   * Website import and manual setup now finish the same way: the merchant
   * ends up in the persisted Merchant Lab at /opencommerce/[slug], with
   * nothing published and nothing stored in this browser. The compiled
   * import is written into the merchant's draft through the same
   * PUT /draft the Lab itself uses, so there is exactly one authoring
   * model and exactly one place a draft lives.
   */
  async function doCreate() {
    setError(null);
    if (!imported || creating) return;
    const finalSlug = slugify(effectiveSlug);
    if (!finalSlug) { setError('A workspace address is required.'); return; }

    const flowKey = createFlowKey || (imported.flows?.length === 1 ? imported.flows[0]!.key : '');
    if (imported.kind !== 'starter' && !flowKey) {
      setError('Select which buyer flow this import defines.'); return;
    }
    if (!primaryVertical) { setError('Select the business type for this workspace.'); return; }
    if (!adminPassword) {
      setError('The server administrator password is required to save this workspace.'); return;
    }

    const offeringTypes = imported.offeringTypes.filter((t) => enabledTypes[t.key]);
    const typeKeys = new Set(offeringTypes.map((t) => t.key));
    const offerings = imported.offerings.filter((o) => typeKeys.has(o.type) && !excluded[o.id]);
    const now = new Date().toISOString();
    const config: MerchantConfig = {
      slug: finalSlug,
      name: name.trim() || imported.name || finalSlug,
      websiteUrl: url.trim() || undefined,
      location: imported.location,
      currency: imported.currency,
      tagline: imported.tagline,
      disclaimer: imported.disclaimer,
      offeringTypes,
      namespaces: { sessions: `ocs_${finalSlug}`, traces: `trc_${finalSlug}` },
      source: imported.kind === 'curated_fallback' ? 'curated_import' : 'website_import',
      createdAt: now,
      theme: imported.theme,
      flows: imported.flows,
      provenance: imported.merchantProvenance,
    };
    /* Built in memory only, purely as the adapter's input shape. Nothing
     * here is written to localStorage. */
    const legacyContract: CommerceContract = {
      merchantSlug: finalSlug,
      channel: 'draft',
      version: 1,
      updatedAt: now,
      merchant: config,
      offerings,
    };

    setCreating(true);
    try {
      const workspace = await getMerchantLabWorkspace(finalSlug, adminPassword);
      if (!isEmptyDocument(workspace.draft.document)) {
        setError(
          `A workspace already exists at “${finalSlug}” and has content. `
            + 'Open it instead, or choose another address — this import will not overwrite it.',
        );
        return;
      }
      /* Vertical and capability packs are mutable authoring metadata. They
       * live in the profile row and are deliberately absent from the draft
       * compiler, contract hash, resolver and publication path. */
      await saveMerchantProfile(
        finalSlug,
        {
          ...workspace.profile.document,
          primary_vertical: primaryVertical,
          capability_packs: capabilityPacks,
          display_name: name.trim() || imported.name || finalSlug,
          ...(url.trim() === '' ? {} : { website_url: url.trim() }),
          ...(imported.location === undefined ? {} : { location: imported.location }),
        },
        adminPassword,
        { idempotencyKey: `onboarding-profile:${workspace.draft.draft_id}:${workspace.draft.revision}` },
      );
      if (imported.kind === 'starter') {
        router.push(`/app/${finalSlug}`);
        return;
      }
      const projected = await draftDocumentFromLegacyContract(legacyContract, {
        flowKey,
        contractId: workspace.draft.contract_id,
      });
      await saveMerchantLabDraft(
        finalSlug,
        workspace.draft.draft_id,
        workspace.draft.revision,
        projected.document,
        adminPassword,
        { idempotencyKey: `onboarding:${workspace.draft.draft_id}:${workspace.draft.revision}` },
      );
      if (projected.droppedKeywordRanking.length > 0) {
        /* Told, not hidden: the merchant sees this before they ever reach
         * the Publish button, and can set selection explicitly in the Lab. */
        try {
          window.sessionStorage.setItem(
            IMPORT_NOTE_STORAGE,
            `Keyword ranking was removed from ${projected.droppedKeywordRanking.join(', ')}. `
              + 'Your contract selects the lowest matching price instead — buyer wording cannot '
              + 'influence which offering wins.',
          );
        } catch { /* a note is not worth failing the import over */ }
      }
      router.push(`/app/${finalSlug}`);
    } catch (failure) {
      setError(
        failure instanceof CoreAdapterError
          ? `This import uses commerce Core cannot represent exactly: ${failure.message}`
          : failure instanceof CoreApiError
            ? failure.message
            : failure instanceof Error ? failure.message : 'The workspace could not be created.',
      );
    } finally {
      setCreating(false);
    }
  }

  const importCounts = useMemo(() => {
    if (!imported) return [];
    return imported.offeringTypes.map((t) => {
      const rows = imported.offerings.filter((o) => o.type === t.key);
      return {
        key: t.key,
        label: t.label,
        count: rows.length,
        toConfirm: rows.filter((o) => o.needsConfirmation?.length).length,
      };
    });
  }, [imported]);

  /* ── hero ── */

  if (!open) {
    return (
      <div>
        {/* Hero */}
        <section className="px-5 pb-20 pt-20 sm:px-8 sm:pb-28 sm:pt-28 lg:px-10 lg:pb-32 lg:pt-32">
          <div className="mx-auto max-w-5xl text-center">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
              AI commerce for businesses that quote
            </p>
            <h1 className="mx-auto mt-5 max-w-5xl text-[40px] font-semibold leading-[1.06] tracking-[-0.048em] text-zinc-950 sm:text-[58px] lg:text-[72px]">
              Turn complex customer enquiries into merchant‑approved offers.
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-[17px] leading-[1.55] tracking-[-0.015em] text-zinc-600 sm:text-[19px]">
              Zolofy understands what customers need, applies your approved pricing and rules,
              and helps turn enquiries into sales.
            </p>

            <div className="mx-auto mt-10 max-w-3xl sm:mt-12">
              <form
                className="flex flex-col gap-2 sm:flex-row"
                onSubmit={(e) => { e.preventDefault(); startAnalysis(); }}
              >
                <label htmlFor="oc-site" className="sr-only">Your business website</label>
                <input
                  id="oc-site"
                  type="url"
                  inputMode="url"
                  autoComplete="url"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://yourbusiness.com"
                  className="h-14 min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-4 text-[16px] text-zinc-950 outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-950 focus:ring-1 focus:ring-zinc-950"
                />
                <button
                  type="submit"
                  className="h-14 shrink-0 rounded-xl bg-zinc-950 px-6 text-[15px] font-medium text-white transition-colors hover:bg-black"
                >
                  Build from my business
                </button>
              </form>
              <p className="mt-3 text-[13px] text-zinc-500">
                We read your public pages once. Nothing goes live until you review it.
              </p>
            </div>
          </div>
        </section>

        {/* Transformation */}
        <section id="product" className="scroll-mt-20 border-y border-zinc-200 bg-[#f5f5f7] px-5 py-20 sm:px-8 sm:py-28 lg:px-10">
          <div className="mx-auto max-w-7xl">
            <div className="mb-10 max-w-3xl sm:mb-14">
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-zinc-500">From intent to commerce</p>
              <h2 className="mt-4 text-[34px] font-semibold leading-[1.12] tracking-[-0.04em] text-zinc-950 sm:text-[46px]">
                Turn customer intent into something your business can act on.
              </h2>
            </div>
            <ResolutionPreview />
            <p className="mt-6 text-center text-[14px] font-medium text-zinc-600">
              The agent can sell, but it cannot invent commerce.
            </p>
          </div>
        </section>

        {/* Product flow */}
        <section className="px-5 py-20 sm:px-8 sm:py-28 lg:px-10">
          <div className="mx-auto max-w-7xl">
            <div className="max-w-2xl">
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-zinc-500">How it works</p>
              <h2 className="mt-4 text-[34px] font-semibold leading-[1.12] tracking-[-0.04em] text-zinc-950 sm:text-[46px]">
                Start with the business you already run.
              </h2>
            </div>

            <ol className="mt-12 grid gap-8 lg:grid-cols-5 lg:gap-5">
              {PRODUCT_FLOW.map(([title, body], index) => (
                <li key={title} className="border-l border-zinc-200 pl-5 lg:border-l-0 lg:border-t lg:pl-0 lg:pt-5">
                  <span className="font-zolofy-mono text-[11px] tabular-nums text-zinc-400">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <h3 className="mt-3 text-[16px] font-semibold tracking-[-0.02em] text-zinc-950">{title}</h3>
                  <p className="mt-2 text-[13.5px] leading-[1.55] text-zinc-600">{body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Website agent value */}
        <section className="border-y border-zinc-200 bg-[#f5f5f7] px-5 py-20 sm:px-8 sm:py-28 lg:px-10">
          <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-start lg:gap-20">
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-zinc-500">On your website</p>
              <h2 className="mt-4 text-[34px] font-semibold leading-[1.12] tracking-[-0.04em] text-zinc-950 sm:text-[46px]">
                Your website should do more than collect quote requests.
              </h2>
              <p className="mt-5 max-w-lg text-[16px] leading-[1.6] text-zinc-600 sm:text-[17px]">
                Zolofy continues the commercial conversation—qualifying the buyer, applying your
                rules, and moving eligible requests towards an offer or a useful handoff.
              </p>
            </div>

            <div>
              <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
                <div className="grid gap-4 border-b border-zinc-200 p-6 sm:grid-cols-[140px_1fr] sm:items-center sm:p-7">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-zinc-400">Typical website</p>
                  <p className="text-[18px] font-medium tracking-[-0.02em] text-zinc-500">Request a quote <span className="mx-2 text-zinc-300">→</span> wait</p>
                </div>
                <div className="grid gap-4 p-6 sm:grid-cols-[140px_1fr] sm:items-center sm:p-7">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-zinc-950">With Zolofy</p>
                  <p className="text-[18px] font-semibold leading-[1.5] tracking-[-0.025em] text-zinc-950">
                    Conversation <span className="mx-1 text-zinc-300">→</span> qualification <span className="mx-1 text-zinc-300">→</span> resolution <span className="mx-1 text-zinc-300">→</span> offer or handoff
                  </p>
                </div>
              </div>

              <ul className="mt-8 grid gap-x-8 gap-y-4 sm:grid-cols-2">
                {WEBSITE_AGENT_BENEFITS.map((benefit) => (
                  <li key={benefit} className="flex items-center gap-3 text-[14px] text-zinc-700">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-[11px] text-white" aria-hidden="true">✓</span>
                    {benefit}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Open Commerce */}
        <section id="open-commerce" className="scroll-mt-16 bg-zinc-950 px-5 py-20 text-white sm:px-8 sm:py-28 lg:px-10">
          <div className="mx-auto max-w-7xl">
            <div className="max-w-3xl">
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-zinc-500">The authority underneath</p>
              <h2 className="mt-4 text-[34px] font-semibold leading-[1.12] tracking-[-0.04em] sm:text-[46px]">
                Powered by Open Commerce
              </h2>
              <p className="mt-5 max-w-2xl text-[16px] leading-[1.65] text-zinc-400 sm:text-[17px]">
                Open Commerce is the merchant-authority layer underneath Zolofy. It turns buyer
                requirements and merchant-approved rules into controlled commercial outcomes.
              </p>
            </div>

            <ol className="mt-12 grid overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 lg:grid-cols-4 lg:divide-x lg:divide-zinc-800">
              {[
                ['Buyer intent', 'A customer explains what they need.'],
                ['Zolofy', 'Understands, qualifies and structures the request.'],
                ['Open Commerce', 'Applies approved pricing, rules and terms.'],
                ['Outcome', 'Merchant-approved offer or qualified handoff.'],
              ].map(([title, body], index) => (
                <li key={title} className="border-b border-zinc-800 p-6 last:border-b-0 lg:border-b-0 sm:p-7">
                  <span className="font-zolofy-mono text-[10px] text-zinc-600">{String(index + 1).padStart(2, '0')}</span>
                  <h3 className="mt-4 text-[16px] font-semibold tracking-[-0.02em] text-white">
                    {title}
                    {index < 3 && <span className="ml-2 hidden text-zinc-600 lg:inline" aria-hidden="true">→</span>}
                  </h3>
                  <p className="mt-2 text-[13.5px] leading-[1.55] text-zinc-400">{body}</p>
                </li>
              ))}
            </ol>

            <p className="mt-6 max-w-3xl text-[13px] leading-[1.6] text-zinc-500">
              The same merchant definition can support the website, APIs and compatible agent
              channels without giving any agent permission to invent price or policy.
            </p>
          </div>
        </section>

        {/* Final CTA */}
        <section className="px-5 py-20 sm:px-8 sm:py-28 lg:px-10">
          <div className="mx-auto max-w-4xl text-center">
            <h2 className="text-[36px] font-semibold leading-[1.08] tracking-[-0.045em] text-zinc-950 sm:text-[52px]">
              Turn your quote flow into a sales flow.
            </h2>
            <p className="mx-auto mt-5 max-w-xl text-[16px] leading-[1.6] text-zinc-600">
              Start from your existing website, then decide exactly what Zolofy is allowed to use.
            </p>

            <form
              className="mx-auto mt-9 flex max-w-3xl flex-col gap-2 sm:flex-row"
              onSubmit={(e) => { e.preventDefault(); startAnalysis(); }}
            >
              <label htmlFor="oc-site-final" className="sr-only">Your business website</label>
              <input
                id="oc-site-final"
                type="url"
                inputMode="url"
                autoComplete="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://yourbusiness.com"
                className="h-14 min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-4 text-[16px] text-zinc-950 outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-950 focus:ring-1 focus:ring-zinc-950"
              />
              <button
                type="submit"
                className="h-14 shrink-0 rounded-xl bg-zinc-950 px-6 text-[15px] font-medium text-white transition-colors hover:bg-black"
              >
                Build from my business
              </button>
            </form>
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="mt-6 inline-flex min-h-11 items-center text-[14px] font-medium text-zinc-600 underline decoration-zinc-300 underline-offset-4 transition-colors hover:text-zinc-950 hover:decoration-zinc-950"
            >
              Set up manually
            </button>
          </div>
        </section>
      </div>
    );
  }

  /* ── guided flow ── */

  return (
    <div className="mx-auto max-w-6xl px-5 py-8">
      <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-zinc-200 bg-zinc-50/60 px-4 py-2.5">
          {STEPS.map((s, i) => (
            <span key={s} className="flex items-center">
              <span className={cls(
                'rounded px-2 py-0.5 text-[11px] font-medium',
                i === step ? 'bg-zinc-950 text-white' : i < step ? 'text-zinc-600' : 'text-zinc-300'
              )}>
                {i + 1} {s}
              </span>
              {i < STEPS.length - 1 && <span className="mx-0.5 text-zinc-200">›</span>}
            </span>
          ))}
          <button type="button" onClick={() => setOpen(false)}
            className="ml-auto text-[11.5px] text-zinc-400 hover:text-zinc-700">close</button>
        </div>

        <div className="p-5">
          {/* 1 · merchant */}
          {step === 0 && (
            <div className="max-w-md">
              <h3 className="text-[15px] font-semibold text-zinc-950">Name this business</h3>
              <p className="mt-1 text-[12.5px] text-zinc-500">
                Choose the closest business type, then name the workspace. This only shapes
                setup metadata; it never changes how Core resolves commerce.
              </p>
              <div className="mt-4 space-y-3">
                <fieldset>
                  <legend className="mb-1.5 text-[12px] font-medium text-zinc-700">Business type</legend>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {VERTICAL_DEFINITIONS.map((definition) => (
                      <label key={definition.id} className={cls(
                        'cursor-pointer rounded-md border p-2.5',
                        primaryVertical === definition.id
                          ? 'border-emerald-600 bg-emerald-50/60'
                          : 'border-zinc-200 bg-white hover:border-zinc-300',
                      )}>
                        <span className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="primary-vertical"
                            value={definition.id}
                            checked={primaryVertical === definition.id}
                            onChange={() => chooseVertical(definition.id)}
                          />
                          <span className="text-[12.5px] font-medium text-zinc-900">{definition.label}</span>
                        </span>
                        <span className="mt-1.5 block text-[11px] leading-relaxed text-zinc-500">
                          {definition.onboarding.example}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-zinc-700">Business name</span>
                  <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)}
                    placeholder="Optional — we can read it from your site" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-zinc-700">Workspace address</span>
                  <input className={INPUT} value={effectiveSlug}
                    onChange={(e) => { setSlug(slugify(e.target.value)); setSlugEdited(true); }}
                    placeholder="autogenerated" />
                </label>
              </div>
              <button type="button" onClick={() => setStep(1)} disabled={!primaryVertical}
                className={cls('mt-4', BTN_PRIMARY)}>
                Continue
              </button>
            </div>
          )}

          {/* 2 · website + access */}
          {step === 1 && (
            <div className="max-w-md">
              <h3 className="text-[15px] font-semibold text-zinc-950">Website</h3>
              <p className="mt-1 text-[12.5px] text-zinc-500">
                We read up to {MAX_PAGES} pages you choose to compile a first-draft Commerce
                Contract. Public websites only.
              </p>
              <div className="mt-4 space-y-3">
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-zinc-700">Website address</span>
                  <input className={INPUT} value={url} onChange={(e) => setUrl(e.target.value)}
                    placeholder="yourbusiness.com" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-zinc-700">Access key</span>
                  <input className={INPUT} type="password" value={importKey} onChange={(e) => saveKey(e.target.value)}
                    placeholder="Your OpenCommerce access key" />
                </label>
              </div>
              {mapError && (
                <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">
                  {mapError}
                  {fallbackAvailable && (
                    <button type="button" onClick={useCachedFallback}
                      className="ml-2 font-medium underline underline-offset-2">Continue with saved data</button>
                  )}
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => setStep(0)} className={BTN_SECONDARY}>Back</button>
                <button type="button" onClick={doMap} disabled={!url.trim() || mapLoading} className={BTN_PRIMARY}>
                  {mapLoading ? 'Mapping website…' : 'Map website'}
                </button>
                <button type="button" onClick={useStarter} className={BTN_SECONDARY}>
                  Set up manually instead
                </button>
              </div>
              <p className="mt-2 text-[11.5px] text-zinc-400">
                No access key required to set up manually.
              </p>
            </div>
          )}

          {/* 3 · select pages */}
          {step === 2 && (
            <div className="max-w-2xl">
              <h3 className="text-[15px] font-semibold text-zinc-950">Choose pages to read</h3>
              <p className="mt-1 text-[12.5px] text-zinc-500">
                We found {pages.length} page(s) and pre-selected the ones most likely to describe what
                you sell. Up to {MAX_PAGES} pages.
              </p>
              <div className="mt-3 max-h-72 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200">
                {pages.map((p) => {
                  const checked = !!selected[p.url];
                  const capped = !checked && selectedUrls.length >= MAX_PAGES;
                  let path = p.url;
                  try { const u = new URL(p.url); path = u.pathname + u.search || '/'; } catch { /* keep raw */ }
                  return (
                    <label key={p.url} className={cls(
                      'flex cursor-pointer items-center gap-2.5 px-3 py-2',
                      capped && 'cursor-not-allowed opacity-40'
                    )}>
                      <input type="checkbox" checked={checked} disabled={capped}
                        onChange={(e) => setSelected({ ...selected, [p.url]: e.target.checked })} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] text-zinc-800">{path}</span>
                        {p.title && <span className="block truncate text-[11px] text-zinc-400">{p.title}</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
              <p className="mt-2 text-[11.5px] text-zinc-400">{selectedUrls.length} of {MAX_PAGES} selected</p>
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={() => setStep(1)} className={BTN_SECONDARY}>Back</button>
                <button type="button" onClick={runImport} disabled={selectedUrls.length === 0} className={BTN_PRIMARY}>
                  Start import
                </button>
              </div>
            </div>
          )}

          {/* 4 · import progress */}
          {step === 3 && (
            <div className="max-w-xl">
              <h3 className="text-[15px] font-semibold text-zinc-950">
                {phase === 'crawling' && 'Reading selected pages'}
                {phase === 'extracting' && 'Compiling Commerce Contract'}
                {phase === 'failed' && (failedStage === 'extract'
                  ? 'Compiling did not finish'
                  : 'We could not read the selected pages')}
              </h3>
              {phase === 'crawling' && (
                <p className="mt-1 text-[12.5px] text-zinc-500">
                  You review every offering, price and rule before anything resolves for a buyer.
                </p>
              )}
              {phase === 'extracting' && (
                <p className="mt-1 text-[12.5px] text-zinc-500">
                  Compiling Commerce Contract. This can take up to a minute.
                </p>
              )}
              {crawl && (
                <div className="mt-4 overflow-hidden rounded-lg border border-zinc-200">
                  <div className="border-b border-zinc-200 bg-zinc-50/60 px-3.5 py-2 text-[11.5px] text-zinc-500">
                    {crawl.completed} of {crawl.total} selected pages read
                  </div>
                  <div className="max-h-56 divide-y divide-zinc-100 overflow-y-auto">
                    {crawl.pages.map((p) => (
                      <div key={p.url} className="flex items-center gap-2 px-3.5 py-1.5 text-[12px]">
                        <span className={cls('h-1.5 w-1.5 rounded-full', p.ok ? 'bg-emerald-500' : 'bg-red-500')} />
                        <span className="min-w-0 flex-1 truncate text-zinc-700">{p.url}</span>
                        <span className="text-[11px] text-zinc-400">{p.ok ? 'read' : 'skipped'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {phase === 'extracting' && (
                <p className="mt-3 animate-pulse text-[12.5px] text-zinc-500">
                  Structuring offerings, rules and policies…
                </p>
              )}
              {phase === 'failed' && (
                <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">
                  {importError}
                </div>
              )}
              {phase === 'failed' && (
                <>
                  {failedStage === 'extract' && crawl && (
                    <p className="mt-2 text-[11.5px] text-zinc-500">
                      {crawl.pages.filter((p) => p.ok).length} page(s) are still saved — trying again
                      compiles them without re-reading your website.
                    </p>
                  )}
                  <div className="mt-4 flex flex-wrap gap-2">
                    {failedStage === 'extract' && jobId ? (
                      <button type="button" onClick={() => runCompile(jobId)} className={BTN_PRIMARY}>
                        Try again
                      </button>
                    ) : (
                      <button type="button" onClick={runImport} className={BTN_PRIMARY}>Try again</button>
                    )}
                    <button type="button" onClick={() => setStep(2)} className={BTN_SECONDARY}>Choose other pages</button>
                    {fallbackAvailable && (
                      <button type="button" onClick={useCachedFallback} className={BTN_SECONDARY}>
                        Continue with saved data
                      </button>
                    )}
                    <button type="button" onClick={useStarter} className={BTN_SECONDARY}>Set up manually</button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* 5 · review */}
          {step === 4 && imported && (
            <div>
              <h3 className="text-[15px] font-semibold text-zinc-950">Review your draft contract</h3>
              <p className="mt-1 text-[12.5px] text-zinc-500">
                Uncheck anything that is wrong or not for sale. You can edit every detail afterwards.
                {imported.kind === 'curated_fallback' && (
                  <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700">
                    saved example data
                  </span>
                )}
              </p>

              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {importCounts.map((t) => (
                  <label key={t.key} className={cls(
                    'flex cursor-pointer items-start gap-2.5 rounded-md border p-3',
                    enabledTypes[t.key] ? 'border-zinc-300 bg-white' : 'border-zinc-200 bg-zinc-50 opacity-60'
                  )}>
                    <input type="checkbox" className="mt-0.5" checked={!!enabledTypes[t.key]}
                      onChange={(e) => setEnabledTypes({ ...enabledTypes, [t.key]: e.target.checked })} />
                    <span>
                      <span className="block text-[13px] font-medium text-zinc-900">{t.label}</span>
                      <span className="block text-[11.5px] text-zinc-400">
                        {t.count} found{t.toConfirm > 0 ? ` · ${t.toConfirm} to check` : ''}
                      </span>
                    </span>
                  </label>
                ))}
              </div>

              {imported.offerings.length > 0 && (
                <div className="mt-4 max-h-80 overflow-y-auto rounded-lg border border-zinc-200">
                  <table className="w-full text-left text-[12.5px]">
                    <thead>
                      <tr className="border-b border-zinc-200 bg-zinc-50/60">
                        {['Include', 'Item', 'Category', 'Confidence', 'Found on'].map((h) => (
                          <th key={h} className="px-3 py-2 text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {imported.offerings.filter((o) => enabledTypes[o.type]).map((o) => {
                        const conf = minConfidence(o);
                        const src = o.provenance ? Object.values(o.provenance)[0] : null;
                        return (
                          <tr key={o.id} className="border-b border-zinc-100 last:border-b-0">
                            <td className="px-3 py-2">
                              <input type="checkbox" checked={!excluded[o.id]}
                                onChange={(e) => setExcluded({ ...excluded, [o.id]: !e.target.checked })} />
                            </td>
                            <td className="px-3 py-2 font-medium text-zinc-900">{String(o.values.name ?? o.id)}</td>
                            <td className="px-3 py-2 text-[12px] text-zinc-500">{o.type}</td>
                            <td className="px-3 py-2">{conf ? <ConfidenceChip level={conf} /> : <span className="text-zinc-300">—</span>}</td>
                            <td className="px-3 py-2">
                              {src ? (
                                <a href={src.sourceUrl} target="_blank" rel="noreferrer"
                                  title={src.sourceExcerpt}
                                  className="text-[12px] text-zinc-500 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-900">
                                  page ↗
                                </a>
                              ) : <span className="text-zinc-300">—</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="mt-2.5 text-[11.5px] text-amber-700">
                Prices, schedules and availability stay unresolved until you confirm them — agents
                cannot quote them to a buyer before that.
              </p>
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={() => setStep(1)} className={BTN_SECONDARY}>Back</button>
                <button type="button" onClick={() => setStep(5)}
                  disabled={!Object.values(enabledTypes).some(Boolean)} className={BTN_PRIMARY}>
                  Continue
                </button>
              </div>
            </div>
          )}

          {/* 6 · create workspace */}
          {step === 5 && imported && (
            <div className="max-w-md">
              <h3 className="text-[15px] font-semibold text-zinc-950">Create your workspace</h3>
              <p className="mt-1 text-[12.5px] text-zinc-500">We will set up, in one step:</p>
              <ul className="mt-3 space-y-1.5 text-[12.5px] text-zinc-600">
                {[
                  'a saved draft Commerce Contract, stored on the server',
                  `${Object.values(enabledTypes).filter(Boolean).length} offering categories you can edit and extend`,
                  `${capabilityPacks.length} capability pack${capabilityPacks.length === 1 ? '' : 's'} enabled as configuration metadata`,
                  'the same workspace on every browser and device',
                  'nothing published until you review it and approve it',
                ].map((li) => (
                  <li key={li} className="flex gap-2"><span className="text-zinc-300">→</span>{li}</li>
                ))}
              </ul>

              <div className="mt-4 space-y-3">
                {imported.kind !== 'starter' && (
                  <>
                  {(imported.flows?.length ?? 0) !== 1 && (
                    <label className="block">
                      <span className="mb-1 block text-[12px] font-medium text-zinc-700">Buyer flow</span>
                      <select className={INPUT} value={createFlowKey}
                        onChange={(e) => setCreateFlowKey(e.target.value)}>
                        <option value="">Select the exact flow…</option>
                        {(imported.flows ?? []).map((f) => (
                          <option key={f.key} value={f.key}>{f.label}</option>
                        ))}
                      </select>
                      <span className="mt-1 block text-[11.5px] text-zinc-400">
                        A contract is defined per buyer flow. This is never guessed.
                      </span>
                    </label>
                  )}
                  </>
                )}
                <label className="block">
                    <span className="mb-1 block text-[12px] font-medium text-zinc-700">
                      Server administrator password
                    </span>
                    <input className={INPUT} type="password" autoComplete="current-password"
                      value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Required to save the workspace" />
                    <span className="mt-1 block text-[11.5px] text-zinc-400">
                      Saving onboarding metadata is a merchant-control action, so it uses the
                      same authorization as every other workspace change.
                    </span>
                </label>
              </div>

              {error && <p className="mt-3 text-[12px] text-red-600">{error}</p>}
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={() => setStep(4)} className={BTN_SECONDARY} disabled={creating}>
                  Back
                </button>
                <button type="button" onClick={() => void doCreate()} className={BTN_PRIMARY} disabled={creating}>
                  {creating ? 'Creating workspace…' : 'Create workspace'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
