'use client';

/* ------------------------------------------------------------------ */
/*  Merchant onboarding — generic 8-step flow at /opencommerce.        */
/*  Create merchant → website → import → review → configure →          */
/*  create draft workspace → preview pilot → publish later.            */
/*                                                                     */
/*  Curated sources (e.g. hospitality groups) are matched by domain    */
/*  inside the data layer; nothing merchant-specific lives here.       */
/* ------------------------------------------------------------------ */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { ImportResult, MerchantConfig } from '../_lib/types';
import { slugify } from '../_lib/types';
import { curatedDomainHints, runImport } from '../_lib/importers';
import { createMerchant, listMerchants, slugTaken } from '../_lib/store';

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

const INPUT =
  'w-full h-9 rounded-md border border-zinc-200 bg-white px-2.5 text-[13px] text-zinc-900 outline-none focus:border-zinc-400';

const STEPS = [
  'Create merchant',
  'Website',
  'Import offerings',
  'Review data',
  'Configure types',
  'Create workspace',
  'Preview & publish',
] as const;

export default function MerchantOnboarding() {
  const [merchants, setMerchants] = useState<MerchantConfig[]>([]);
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [url, setUrl] = useState('');
  const [imported, setImported] = useState<ImportResult | null>(null);
  const [enabledTypes, setEnabledTypes] = useState<Record<string, boolean>>({});
  const [created, setCreated] = useState<MerchantConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMerchants(listMerchants());
    setMounted(true);
  }, []);

  const hints = useMemo(() => curatedDomainHints(), []);
  const effectiveSlug = slugEdited ? slug : (imported?.suggestedSlug || slugify(name));

  function resetWizard() {
    setStep(0); setName(''); setSlug(''); setSlugEdited(false); setUrl('');
    setImported(null); setEnabledTypes({}); setCreated(null); setError(null);
  }

  function doImport() {
    setError(null);
    const result = runImport(url);
    setImported(result);
    if (result.name && !name) setName(result.name);
    const enabled: Record<string, boolean> = {};
    for (const t of result.offeringTypes) enabled[t.key] = true;
    setEnabledTypes(enabled);
    setStep(3);
  }

  function doCreate() {
    setError(null);
    if (!imported) return;
    const finalSlug = slugify(effectiveSlug);
    const finalName = name.trim() || imported.name || finalSlug;
    if (!finalSlug) { setError('A slug is required.'); return; }
    if (slugTaken(finalSlug)) { setError(`"${finalSlug}" already exists in this browser. Pick another slug.`); return; }

    const offeringTypes = imported.offeringTypes.filter((t) => enabledTypes[t.key]);
    const typeKeys = new Set(offeringTypes.map((t) => t.key));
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
      source: imported.kind === 'curated' ? 'curated_import' : 'starter_template',
      createdAt: new Date().toISOString(),
    };
    createMerchant(config, imported.offerings.filter((o) => typeKeys.has(o.type)));
    setCreated(config);
    setMerchants(listMerchants());
    setStep(6);
  }

  const importCounts = useMemo(() => {
    if (!imported) return [];
    return imported.offeringTypes.map((t) => ({
      key: t.key,
      label: t.label,
      count: imported.offerings.filter((o) => o.type === t.key).length,
      toConfirm: imported.offerings.filter((o) => o.type === t.key && o.needsConfirmation?.length).length,
      fields: t.fields.length,
    }));
  }, [imported]);

  return (
    <div>
      {/* existing merchants */}
      <div className="mb-5 overflow-hidden rounded-lg border border-zinc-200 bg-white">
        <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50/60 px-4 py-2">
          <span className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">
            Merchants · stored locally in this browser
          </span>
          <button type="button"
            onClick={() => { resetWizard(); setOpen(true); }}
            className="h-7 rounded-md bg-zinc-950 px-2.5 text-[12px] font-medium text-white hover:bg-zinc-800">
            Create merchant
          </button>
        </div>
        {!mounted || merchants.length === 0 ? (
          <p className="px-4 py-6 text-center text-[12.5px] text-zinc-400">
            No merchants yet. Create one — curated public data exists for{' '}
            {hints.map((h, i) => (
              <span key={h}>
                {i > 0 && ', '}
                <code className="font-mono text-[11.5px] text-zinc-600">{h}</code>
              </span>
            ))}
            ; any other website gets a starter schema.
          </p>
        ) : (
          <div className="divide-y divide-zinc-100">
            {merchants.map((m) => (
              <div key={m.slug} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div>
                  <span className="text-[13px] font-medium text-zinc-950">{m.name}</span>
                  <span className="ml-2 font-mono text-[11px] text-zinc-400">
                    /{m.slug} · {m.source === 'curated_import' ? 'curated import' : 'starter'}
                  </span>
                </div>
                <div className="flex gap-3 text-[12px] font-medium">
                  <Link href={`/opencommerce/${m.slug}`} className="text-zinc-600 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950">workspace</Link>
                  <Link href={`/opencommerce/${m.slug}/preview`} className="text-zinc-600 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950">preview</Link>
                  <Link href={`/pilot/${m.slug}`} className="text-zinc-600 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950">pilot</Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* wizard */}
      {open && (
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          {/* stepper */}
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-zinc-200 bg-zinc-50/60 px-4 py-2.5">
            {STEPS.map((s, i) => (
              <span key={s} className="flex items-center">
                <span className={cls(
                  'rounded px-2 py-0.5 font-mono text-[10.5px] font-medium',
                  i === step ? 'bg-zinc-950 text-white' : i < step ? 'text-zinc-600' : 'text-zinc-300'
                )}>
                  {i + 1} {s}
                </span>
                {i < STEPS.length - 1 && <span className="mx-0.5 text-zinc-200">›</span>}
              </span>
            ))}
            <button type="button" onClick={() => setOpen(false)}
              className="ml-auto text-[11px] text-zinc-400 hover:text-zinc-700">close</button>
          </div>

          <div className="p-5">
            {/* 1 · create merchant */}
            {step === 0 && (
              <div className="max-w-md">
                <h3 className="text-[15px] font-semibold text-zinc-950">Name the merchant</h3>
                <p className="mt-1 text-[12.5px] text-zinc-500">The slug becomes the workspace and pilot URL.</p>
                <div className="mt-4 space-y-3">
                  <label className="block">
                    <span className="mb-1 block text-[12px] font-medium text-zinc-700">Merchant name</span>
                    <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} placeholder="Merchant name" />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[12px] font-medium text-zinc-700">Slug</span>
                    <input className={INPUT} value={effectiveSlug}
                      onChange={(e) => { setSlug(slugify(e.target.value)); setSlugEdited(true); }}
                      placeholder="autogenerated from name" />
                    <span className="mt-1 block font-mono text-[11px] text-zinc-400">
                      /opencommerce/{effectiveSlug || '…'} · /pilot/{effectiveSlug || '…'}
                    </span>
                  </label>
                </div>
                <button type="button" disabled={!name.trim() && !effectiveSlug}
                  onClick={() => setStep(1)}
                  className="mt-4 h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800 disabled:bg-zinc-100 disabled:text-zinc-400">
                  Continue
                </button>
              </div>
            )}

            {/* 2 · website */}
            {step === 1 && (
              <div className="max-w-md">
                <h3 className="text-[15px] font-semibold text-zinc-950">Website or catalog URL</h3>
                <p className="mt-1 text-[12.5px] text-zinc-500">
                  The importer checks for curated public data for this domain. Unknown domains get a
                  starter schema — the flow is the same for every merchant.
                </p>
                <input className={cls(INPUT, 'mt-4')} value={url} onChange={(e) => setUrl(e.target.value)}
                  placeholder={`e.g. ${hints[0] ?? 'example.com'}`} />
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setStep(0)}
                    className="h-8 rounded-md border border-zinc-200 px-3 text-[12.5px] font-medium text-zinc-700">Back</button>
                  <button type="button" onClick={() => setStep(2)}
                    className="h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800">
                    Continue
                  </button>
                </div>
              </div>
            )}

            {/* 3 · import */}
            {step === 2 && (
              <div className="max-w-md">
                <h3 className="text-[15px] font-semibold text-zinc-950">Import public offerings</h3>
                <p className="mt-1 text-[12.5px] text-zinc-500">
                  Builds structured offering types and draft offerings from curated public data.
                  Uncertain pricing and availability are flagged for merchant confirmation.
                </p>
                <div className="mt-3 rounded-md bg-zinc-50 px-3 py-2 font-mono text-[11.5px] text-zinc-600">
                  {url.trim() || 'no URL — a starter schema will be created'}
                </div>
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setStep(1)}
                    className="h-8 rounded-md border border-zinc-200 px-3 text-[12.5px] font-medium text-zinc-700">Back</button>
                  <button type="button" onClick={doImport}
                    className="h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800">
                    Run import
                  </button>
                </div>
              </div>
            )}

            {/* 4 · review */}
            {step === 3 && imported && (
              <div>
                <h3 className="text-[15px] font-semibold text-zinc-950">Review structured data</h3>
                <p className="mt-1 text-[12.5px] text-zinc-500">
                  Source: <span className="font-mono text-[11.5px] text-zinc-600">{imported.sourceLabel}</span>
                </p>
                <div className="mt-4 overflow-hidden rounded-lg border border-zinc-200">
                  <table className="w-full text-left text-[12.5px]">
                    <thead>
                      <tr className="border-b border-zinc-200 bg-zinc-50/60">
                        {['Offering type', 'Fields', 'Imported', 'Needs confirmation'].map((h) => (
                          <th key={h} className="px-3.5 py-2 font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {importCounts.map((r) => (
                        <tr key={r.key} className="border-b border-zinc-100 last:border-b-0">
                          <td className="px-3.5 py-2 font-medium text-zinc-900">{r.label}</td>
                          <td className="px-3.5 py-2 font-mono text-[11.5px] text-zinc-500">{r.fields}</td>
                          <td className="px-3.5 py-2 font-mono text-[11.5px] text-zinc-500">{r.count}</td>
                          <td className="px-3.5 py-2">
                            {r.toConfirm > 0 ? (
                              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700">
                                {r.toConfirm} item(s)
                              </span>
                            ) : <span className="text-[11.5px] text-zinc-400">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2.5 text-[11.5px] text-amber-700">
                  Flagged pricing/availability values are estimates from public data and require
                  merchant confirmation in Merchant Lab before publishing.
                </p>
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setStep(2)}
                    className="h-8 rounded-md border border-zinc-200 px-3 text-[12.5px] font-medium text-zinc-700">Back</button>
                  <button type="button" onClick={() => setStep(4)}
                    className="h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800">Continue</button>
                </div>
              </div>
            )}

            {/* 5 · configure types */}
            {step === 4 && imported && (
              <div>
                <h3 className="text-[15px] font-semibold text-zinc-950">Configure offering types</h3>
                <p className="mt-1 text-[12.5px] text-zinc-500">
                  Enabled types become sections of this merchant&apos;s Merchant Lab. Fields are
                  editable later per offering.
                </p>
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {imported.offeringTypes.map((t) => (
                    <label key={t.key} className={cls(
                      'flex cursor-pointer items-start gap-2.5 rounded-md border p-3',
                      enabledTypes[t.key] ? 'border-zinc-300 bg-white' : 'border-zinc-200 bg-zinc-50 opacity-60'
                    )}>
                      <input type="checkbox" className="mt-0.5" checked={!!enabledTypes[t.key]}
                        onChange={(e) => setEnabledTypes({ ...enabledTypes, [t.key]: e.target.checked })} />
                      <span>
                        <span className="block text-[13px] font-medium text-zinc-900">{t.label}</span>
                        <span className="block font-mono text-[10.5px] text-zinc-400">
                          {t.key} · {t.fields.length} fields
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setStep(3)}
                    className="h-8 rounded-md border border-zinc-200 px-3 text-[12.5px] font-medium text-zinc-700">Back</button>
                  <button type="button" onClick={() => setStep(5)}
                    disabled={!Object.values(enabledTypes).some(Boolean)}
                    className="h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800 disabled:bg-zinc-100 disabled:text-zinc-400">
                    Continue
                  </button>
                </div>
              </div>
            )}

            {/* 6 · create workspace */}
            {step === 5 && imported && (
              <div className="max-w-md">
                <h3 className="text-[15px] font-semibold text-zinc-950">Create draft workspace</h3>
                <p className="mt-1 text-[12.5px] text-zinc-500">This generates, in one step:</p>
                <ul className="mt-3 space-y-1.5 text-[12.5px] text-zinc-600">
                  {[
                    `merchant workspace at /opencommerce/${slugify(effectiveSlug) || '…'}`,
                    'draft commerce contract v1',
                    'published contract placeholder (pilot stays in draft status)',
                    `schema-driven Merchant Lab (${Object.values(enabledTypes).filter(Boolean).length} offering types)`,
                    `pilot deployment at /pilot/${slugify(effectiveSlug) || '…'} — draft status`,
                    `session/trace namespaces: ocs_${slugify(effectiveSlug) || '…'}_*, trc_${slugify(effectiveSlug) || '…'}_*`,
                  ].map((li) => (
                    <li key={li} className="flex gap-2"><span className="text-zinc-300">→</span>{li}</li>
                  ))}
                </ul>
                {error && <p className="mt-3 text-[12px] text-red-600">{error}</p>}
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setStep(4)}
                    className="h-8 rounded-md border border-zinc-200 px-3 text-[12.5px] font-medium text-zinc-700">Back</button>
                  <button type="button" onClick={doCreate}
                    className="h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800">
                    Create workspace
                  </button>
                </div>
              </div>
            )}

            {/* 7 · preview & publish later */}
            {step === 6 && created && (
              <div className="max-w-lg">
                <h3 className="text-[15px] font-semibold text-zinc-950">{created.name} is ready.</h3>
                <p className="mt-1 text-[12.5px] text-zinc-500">
                  The draft contract powers the preview. The pilot stays in draft status until you
                  publish from the workspace — publish later, once flagged values are confirmed.
                </p>
                <div className="mt-4 grid gap-2">
                  {[
                    [`/opencommerce/${created.slug}`, 'Merchant workspace · Merchant Lab'],
                    [`/opencommerce/${created.slug}/preview`, 'Preview · renders the draft contract'],
                    [`/pilot/${created.slug}`, 'Pilot · draft status until published'],
                  ].map(([href, label]) => (
                    <Link key={href} href={href}
                      className="flex items-center justify-between rounded-md border border-zinc-200 bg-white px-3.5 py-2.5 hover:border-zinc-300">
                      <span className="font-mono text-[12px] text-zinc-900">{href}</span>
                      <span className="text-[11.5px] text-zinc-400">{label}</span>
                    </Link>
                  ))}
                </div>
                <button type="button" onClick={() => { setOpen(false); resetWizard(); }}
                  className="mt-4 h-8 rounded-md border border-zinc-200 px-3 text-[12.5px] font-medium text-zinc-700 hover:border-zinc-300">
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
