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
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type {
  CrawlJobStatus, ImportResult, MappedPage, MerchantConfig, Offering, ProvenanceConfidence,
} from '../_lib/types';
import { slugify } from '../_lib/types';
import { curatedFallbackFor, starterImport } from '../_lib/importers';
import { createMerchant, listMerchants, loadPublished, slugTaken } from '../_lib/store';
import ResolutionPreview from './resolution-preview';

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

const INPUT =
  'w-full h-9 rounded-md border border-zinc-200 bg-white px-2.5 text-[13px] text-zinc-900 outline-none focus:border-zinc-400';
const BTN_PRIMARY =
  'h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800 disabled:bg-zinc-100 disabled:text-zinc-400';
const BTN_SECONDARY =
  'h-8 rounded-md border border-zinc-200 bg-white px-3 text-[12.5px] font-medium text-zinc-700 hover:border-zinc-300';

const STEPS = ['Merchant', 'Website', 'Pages', 'Import', 'Review', 'Workspace'] as const;

const HOW_IT_WORKS = [
  ['Compile', 'Turn existing commerce into a structured Commerce Contract.'],
  ['Resolve', 'AI agents apply merchant rules and turn intent into exact offers.'],
  ['Hand off', 'Send approved E-SKUs to existing checkout and preserve the Commerce Trace.'],
] as const;

const MAX_PAGES = 10;
const KEY_STORAGE = 'oc_import_key';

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
  const [merchants, setMerchants] = useState<MerchantConfig[]>([]);
  const [liveSlugs, setLiveSlugs] = useState<Record<string, boolean>>({});
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);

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
  const cancelled = useRef(false);
  const router = useRouter();

  function refreshMerchants() {
    const list = listMerchants();
    setMerchants(list);
    const live: Record<string, boolean> = {};
    for (const m of list) live[m.slug] = loadPublished(m.slug) !== null;
    setLiveSlugs(live);
  }

  useEffect(() => {
    refreshMerchants();
    setMounted(true);
    try { setImportKey(window.sessionStorage.getItem(KEY_STORAGE) ?? ''); } catch { /* ignore */ }
    return () => { cancelled.current = true; };
  }, []);

  const effectiveSlug = slugEdited ? slug : (imported?.suggestedSlug || slugify(name));
  const selectedUrls = useMemo(() => Object.keys(selected).filter((u) => selected[u]), [selected]);
  const fallbackAvailable = useMemo(() => curatedFallbackFor(url) !== null, [url]);

  function resetWizard() {
    setStep(0); setName(''); setSlug(''); setSlugEdited(false); setUrl('');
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

  function doCreate() {
    setError(null);
    if (!imported) return;
    const finalSlug = slugify(effectiveSlug);
    const finalName = name.trim() || imported.name || finalSlug;
    if (!finalSlug) { setError('A workspace address is required.'); return; }
    if (slugTaken(finalSlug)) { setError(`A workspace named “${finalSlug}” already exists. Choose another name.`); return; }

    const offeringTypes = imported.offeringTypes.filter((t) => enabledTypes[t.key]);
    const typeKeys = new Set(offeringTypes.map((t) => t.key));
    const offerings = imported.offerings.filter((o) => typeKeys.has(o.type) && !excluded[o.id]);
    const config: MerchantConfig = {
      slug: finalSlug,
      name: finalName,
      websiteUrl: url.trim() || undefined,
      location: imported.location,
      currency: imported.currency,
      tagline: imported.tagline,
      disclaimer: imported.disclaimer,
      offeringTypes,
      namespaces: { sessions: `ocs_${finalSlug}`, traces: `trc_${finalSlug}` },
      source:
        imported.kind === 'starter' ? 'starter_template' :
        imported.kind === 'curated_fallback' ? 'curated_import' : 'website_import',
      createdAt: new Date().toISOString(),
      theme: imported.theme,
      flows: imported.flows,
      provenance: imported.merchantProvenance,
    };
    createMerchant(config, offerings);
    /* the draft runtime shares the slug — it resolves the moment the merchant
     * record exists, and stays unpublished until explicitly approved */
    router.push(`/opencommerce/${finalSlug}`);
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
        <section className="mx-auto max-w-6xl px-5 pb-14 pt-12 sm:pt-16">
          <div className="grid items-start gap-10 lg:grid-cols-[1.05fr_1fr] lg:gap-14">
            <div>
              <h1 className="max-w-xl text-[30px] font-semibold leading-[1.12] tracking-[-0.025em] text-zinc-950 sm:text-[38px]">
                Turn buyer intent into checkout-ready offers.
              </h1>
              <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-zinc-600">
                OpenCommerce gives AI agents a merchant-controlled runtime to understand products,
                apply pricing and rules, resolve exact offers, and safely hand buyers to your
                existing checkout.
              </p>

              <div className="mt-8 max-w-xl border-t border-zinc-200 pt-6">
                <label htmlFor="oc-site" className="block text-[13px] font-medium text-zinc-900">
                  Start with your website
                </label>
                <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">
                  We read your public pages once to compile a first-draft Commerce Contract. From
                  there the contract — not the crawl — runs your commerce.
                </p>
                <form
                  className="mt-3 flex flex-col gap-2 sm:flex-row"
                  onSubmit={(e) => { e.preventDefault(); startAnalysis(); }}
                >
                  <input
                    id="oc-site"
                    type="text"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="yourbusiness.com"
                    className="h-11 w-full rounded-md border border-zinc-300 bg-white px-3.5 text-[14px] text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-zinc-900"
                  />
                  <button
                    type="submit"
                    disabled={!url.trim()}
                    className="h-11 shrink-0 rounded-md bg-zinc-950 px-5 text-[14px] font-medium text-white hover:bg-zinc-800 disabled:bg-zinc-200 disabled:text-zinc-400"
                  >
                    Build Commerce Contract
                  </button>
                </form>
                <p className="mt-2.5 text-[12.5px] text-zinc-500">
                  Nothing is published until you review and approve it.
                </p>
              </div>
            </div>

            <div className="lg:pt-1">
              <ResolutionPreview />
            </div>
          </div>
        </section>

        {/* how it works */}
        <section className="border-t border-zinc-200">
          <div className="mx-auto grid max-w-6xl gap-8 px-5 py-10 sm:grid-cols-3 sm:gap-10">
            {HOW_IT_WORKS.map(([title, body], i) => (
              <div key={title}>
                <span className="text-[11.5px] font-medium tabular-nums text-zinc-400">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <h2 className="mt-1.5 text-[14px] font-semibold tracking-[-0.01em] text-zinc-950">{title}</h2>
                <p className="mt-1 text-[13px] leading-relaxed text-zinc-600">{body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* recent workspaces */}
        {mounted && merchants.length > 0 && (
          <section className="border-t border-zinc-200">
            <div className="mx-auto max-w-6xl px-5 py-9">
              <h2 className="text-[12px] font-medium uppercase tracking-wider text-zinc-400">
                Recent workspaces
              </h2>
              <ul className="mt-3 divide-y divide-zinc-100 border-t border-zinc-100">
                {merchants.map((m) => (
                  <li key={m.slug}>
                    <Link
                      href={`/opencommerce/${m.slug}`}
                      className="group flex items-center justify-between gap-4 py-3"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13.5px] font-medium text-zinc-900 group-hover:text-zinc-950">
                          {m.name}
                        </span>
                        {m.websiteUrl && (
                          <span className="block truncate text-[12px] text-zinc-400">{m.websiteUrl}</span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-3">
                        <span className={cls(
                          'rounded px-1.5 py-0.5 text-[10.5px] font-medium',
                          liveSlugs[m.slug] ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-500'
                        )}>
                          {liveSlugs[m.slug] ? 'Live' : 'Draft'}
                        </span>
                        <span className="text-[12.5px] text-zinc-400 group-hover:text-zinc-700">Open</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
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
                Both fields can be filled in from your website — you can change them later.
              </p>
              <div className="mt-4 space-y-3">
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
              <button type="button" onClick={() => setStep(1)} className={cls('mt-4', BTN_PRIMARY)}>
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
                  'a draft Commerce Contract with everything we compiled',
                  `${Object.values(enabledTypes).filter(Boolean).length} offering categories you can edit and extend`,
                  'a private runtime to resolve buyer intent against your rules',
                  'nothing published until you approve it',
                ].map((li) => (
                  <li key={li} className="flex gap-2"><span className="text-zinc-300">→</span>{li}</li>
                ))}
              </ul>
              {error && <p className="mt-3 text-[12px] text-red-600">{error}</p>}
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={() => setStep(4)} className={BTN_SECONDARY}>Back</button>
                <button type="button" onClick={doCreate} className={BTN_PRIMARY}>Create workspace</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
