'use client';

/* ------------------------------------------------------------------ */
/*  Merchant workspace — the control plane at                          */
/*  /opencommerce/[merchantSlug].                                      */
/*                                                                     */
/*  Entirely schema-driven: navigation, tables, and forms render from  */
/*  the merchant's OfferingTypeSchema list. No merchant-specific code. */
/* ------------------------------------------------------------------ */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type {
  CommerceContract, FieldSchema, Offering, OfferingTypeSchema, OfferingValues,
} from '../_lib/types';
import { fieldByKey, fmtMoney, hexId } from '../_lib/types';
import { loadDraft, loadPublished, publish, saveDraft } from '../_lib/store';

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

const INPUT =
  'w-full h-9 rounded-md border border-zinc-200 bg-white px-2.5 text-[13px] text-zinc-900 outline-none focus:border-zinc-400';

/* ── schema-driven form ── */

function toFormState(schema: OfferingTypeSchema, offering: Offering | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of schema.fields) {
    const raw = offering?.values[f.key];
    if (raw === undefined || raw === null) out[f.key] = f.type === 'boolean' ? 'false' : '';
    else if (Array.isArray(raw)) out[f.key] = raw.join(', ');
    else out[f.key] = String(raw);
  }
  return out;
}

function fromFormState(schema: OfferingTypeSchema, form: Record<string, string>): OfferingValues {
  const values: OfferingValues = {};
  for (const f of schema.fields) {
    const raw = form[f.key] ?? '';
    if (f.type === 'number' || f.type === 'money') {
      if (raw.trim() !== '') values[f.key] = Number(raw) || 0;
    } else if (f.type === 'boolean') {
      values[f.key] = raw === 'true';
    } else if (f.type === 'tags') {
      values[f.key] = raw.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (raw.trim() !== '') {
      values[f.key] = raw;
    }
  }
  return values;
}

function OfferingForm({
  contract, schema, offering, onSave, onDelete, onCancel,
}: {
  contract: CommerceContract;
  schema: OfferingTypeSchema;
  offering: Offering | null; // null = create
  onSave: (values: OfferingValues, clearedConfirmations: string[]) => void;
  onDelete?: () => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<Record<string, string>>(() => toFormState(schema, offering));
  const [error, setError] = useState<string | null>(null);

  const relationOptions = useMemo(() => {
    if (!schema.relation) return null;
    return contract.offerings
      .filter((o) => o.type === schema.relation!.targetType)
      .map((o) => ({ id: o.id, label: String(o.values.name ?? o.id) }));
  }, [contract.offerings, schema.relation]);

  function set(key: string, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function renderField(f: FieldSchema) {
    const isRelation = schema.relation?.fieldKey === f.key;
    const flagged = offering?.needsConfirmation?.includes(f.key);
    return (
      <label key={f.key} className={cls('block', f.type === 'textarea' && 'sm:col-span-2')}>
        <span className="mb-1 flex items-center gap-2 text-[12px] font-medium text-zinc-700">
          {f.label}
          {f.required && <span className="text-zinc-400">required</span>}
          {flagged && (
            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
              imported — confirm
            </span>
          )}
        </span>
        {isRelation && relationOptions ? (
          <select className={INPUT} value={form[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}>
            <option value="">Select…</option>
            {relationOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        ) : f.type === 'select' ? (
          <select className={INPUT} value={form[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}>
            <option value="">Select…</option>
            {(f.options ?? []).map((o) => <option key={o}>{o}</option>)}
          </select>
        ) : f.type === 'textarea' ? (
          <textarea
            className="min-h-[72px] w-full rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-[13px] text-zinc-900 outline-none focus:border-zinc-400"
            value={form[f.key] ?? ''}
            onChange={(e) => set(f.key, e.target.value)}
          />
        ) : f.type === 'boolean' ? (
          <select className={INPUT} value={form[f.key] ?? 'false'} onChange={(e) => set(f.key, e.target.value)}>
            <option value="false">no</option>
            <option value="true">yes</option>
          </select>
        ) : (
          <input
            className={INPUT}
            type={f.type === 'number' || f.type === 'money' ? 'number' : 'text'}
            min={f.min} max={f.max}
            value={form[f.key] ?? ''}
            placeholder={f.type === 'tags' ? 'comma, separated, tags' : f.help}
            onChange={(e) => set(f.key, e.target.value)}
          />
        )}
        {f.help && f.type !== 'tags' && <span className="mt-1 block text-[11px] text-zinc-400">{f.help}</span>}
      </label>
    );
  }

  function handleSave() {
    for (const f of schema.fields) {
      if (f.required && !(form[f.key] ?? '').trim()) {
        setError(`"${f.label}" is required.`);
        return;
      }
    }
    // Editing a flagged field counts as merchant confirmation of it.
    const cleared = (offering?.needsConfirmation ?? []).filter((k) => {
      const before = toFormState(schema, offering)[k];
      return form[k] !== before;
    });
    onSave(fromFormState(schema, form), cleared);
  }

  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-[13.5px] font-semibold text-zinc-950">
          {offering ? `Edit ${schema.labelSingular.toLowerCase()}` : `New ${schema.labelSingular.toLowerCase()}`}
        </h3>
        {offering?.needsConfirmation?.length ? (
          <span className="text-[11px] text-amber-700">
            {offering.needsConfirmation.length} field(s) imported from public data — edit to confirm
          </span>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">{schema.fields.map(renderField)}</div>
      {error && <p className="mt-3 text-[12px] text-red-600">{error}</p>}
      <div className="mt-4 flex items-center gap-2">
        <button type="button" onClick={handleSave}
          className="h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800">
          Save to draft
        </button>
        <button type="button" onClick={onCancel}
          className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-[12.5px] font-medium text-zinc-700 hover:border-zinc-300">
          Cancel
        </button>
        {offering && onDelete && (
          <button type="button" onClick={onDelete}
            className="ml-auto h-8 rounded-md border border-red-200 bg-white px-3 text-[12.5px] font-medium text-red-700 hover:border-red-300">
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

/* ── workspace ── */

export default function MerchantWorkspace({ slug }: { slug: string }) {
  const [contract, setContract] = useState<CommerceContract | null>(null);
  const [published, setPublished] = useState<CommerceContract | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [activeType, setActiveType] = useState<string | null>(null);
  const [editing, setEditing] = useState<Offering | null | 'new'>(null);

  useEffect(() => {
    const d = loadDraft(slug);
    setContract(d);
    setPublished(loadPublished(slug));
    setActiveType(d?.merchant.offeringTypes[0]?.key ?? null);
    setLoaded(true);
  }, [slug]);

  if (!loaded) {
    return <div className="p-10 text-center font-mono text-[12px] text-zinc-400">loading workspace…</div>;
  }

  if (!contract) {
    return (
      <div className="mx-auto max-w-xl px-5 py-16 text-center">
        <p className="font-mono text-[12px] text-zinc-400">merchant not found</p>
        <h1 className="mt-2 text-[20px] font-semibold text-zinc-950">No workspace for “{slug}” in this browser.</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-zinc-500">
          Merchants are created through onboarding, and this demo stores them locally in your browser.
        </p>
        <Link href="/opencommerce#merchants"
          className="mt-5 inline-flex h-9 items-center rounded-md bg-zinc-950 px-4 text-[13px] font-medium text-white hover:bg-zinc-800">
          Go to onboarding
        </Link>
      </div>
    );
  }

  const m = contract.merchant;
  const schema = m.offeringTypes.find((t) => t.key === activeType) ?? m.offeringTypes[0];
  const rows = contract.offerings.filter((o) => o.type === schema?.key);
  const toConfirm = contract.offerings.reduce((n, o) => n + (o.needsConfirmation?.length ?? 0), 0);

  function mutate(next: CommerceContract) {
    const saved = saveDraft(next);
    setContract(saved);
  }

  function upsertOffering(values: OfferingValues, cleared: string[]) {
    if (!contract || !schema) return;
    if (editing === 'new') {
      const off: Offering = { id: `off_${schema.key}_${hexId(6)}`, type: schema.key, status: 'active', values };
      mutate({ ...contract, offerings: [...contract.offerings, off] });
    } else if (editing) {
      const nc = (editing.needsConfirmation ?? []).filter((k) => !cleared.includes(k));
      mutate({
        ...contract,
        offerings: contract.offerings.map((o) =>
          o.id === editing.id ? { ...o, values, needsConfirmation: nc.length ? nc : undefined } : o
        ),
      });
    }
    setEditing(null);
  }

  function removeOffering() {
    if (!contract || editing === 'new' || !editing) return;
    mutate({ ...contract, offerings: contract.offerings.filter((o) => o.id !== editing.id) });
    setEditing(null);
  }

  function doPublish() {
    const pub = publish(slug);
    if (pub) setPublished(pub);
  }

  return (
    <div className="mx-auto max-w-6xl px-5 py-8">
      {/* workspace header */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] text-zinc-400">
            merchant workspace · <span className="text-zinc-600">{slug}</span>
          </p>
          <h1 className="mt-1 text-[22px] font-semibold tracking-[-0.02em] text-zinc-950">{m.name}</h1>
          <p className="mt-1 font-mono text-[11px] text-zinc-400">
            sessions: {m.namespaces.sessions}_* · traces: {m.namespaces.traces}_*
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-zinc-100 px-2 py-1 font-mono text-[11px] text-zinc-600">
            draft v{contract.version}
          </span>
          <span className={cls('rounded px-2 py-1 font-mono text-[11px]',
            published ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700')}>
            {published ? `published v${published.version}` : 'pilot: draft status — not published'}
          </span>
          <Link href={`/opencommerce/${slug}/preview`}
            className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-[12.5px] font-medium leading-8 text-zinc-700 hover:border-zinc-300">
            Preview draft
          </Link>
          <Link href={`/pilot/${slug}`}
            className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-[12.5px] font-medium leading-8 text-zinc-700 hover:border-zinc-300">
            Open pilot
          </Link>
          <button type="button" onClick={doPublish}
            className="h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800">
            Publish contract
          </button>
        </div>
      </div>

      {toConfirm > 0 && (
        <div className="mb-5 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12px] text-amber-800">
          {toConfirm} imported value(s) still need merchant confirmation. Edit and save the flagged
          fields to confirm them before publishing.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[200px_1fr]">
        {/* offering-type rail — generated from the merchant schema */}
        <aside>
          <div className="mb-1.5 font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">
            Merchant Lab
          </div>
          <div className="space-y-px">
            {m.offeringTypes.map((t) => {
              const count = contract.offerings.filter((o) => o.type === t.key).length;
              const active = t.key === schema?.key;
              return (
                <button key={t.key} type="button"
                  onClick={() => { setActiveType(t.key); setEditing(null); }}
                  className={cls(
                    'flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-[12.5px]',
                    active ? 'bg-white font-medium text-zinc-950 shadow-sm ring-1 ring-zinc-200' : 'text-zinc-500 hover:text-zinc-800'
                  )}>
                  <span>{t.label}</span>
                  <span className="font-mono text-[11px] text-zinc-400">{count}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* table + form */}
        <section className="min-w-0">
          {schema && (
            <>
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-[15px] font-semibold text-zinc-950">{schema.label}</h2>
                  {schema.description && <p className="text-[12px] text-zinc-500">{schema.description}</p>}
                </div>
                <button type="button" onClick={() => setEditing('new')}
                  className="h-8 rounded-md border border-zinc-200 bg-white px-3 text-[12.5px] font-medium text-zinc-700 hover:border-zinc-300">
                  Add {schema.labelSingular.toLowerCase()}
                </button>
              </div>

              {editing !== null && (
                <div className="mb-4">
                  <OfferingForm
                    contract={contract}
                    schema={schema}
                    offering={editing === 'new' ? null : editing}
                    onSave={upsertOffering}
                    onDelete={editing !== 'new' ? removeOffering : undefined}
                    onCancel={() => setEditing(null)}
                  />
                </div>
              )}

              <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
                <table className="w-full text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-zinc-200 bg-zinc-50/60">
                      {schema.listColumns.map((k) => (
                        <th key={k} className="px-3.5 py-2 font-mono text-[10.5px] font-medium uppercase tracking-wider text-zinc-400">
                          {fieldByKey(schema, k)?.label ?? k}
                        </th>
                      ))}
                      <th className="w-16 px-3.5 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={schema.listColumns.length + 1} className="px-3.5 py-8 text-center text-[12px] text-zinc-400">
                          No {schema.label.toLowerCase()} yet.
                        </td>
                      </tr>
                    )}
                    {rows.map((o) => (
                      <tr key={o.id} className="border-b border-zinc-100 last:border-b-0 hover:bg-zinc-50/50">
                        {schema.listColumns.map((k) => {
                          const raw = o.values[k];
                          const field = fieldByKey(schema, k);
                          let text: string;
                          if (raw === undefined || raw === '') text = '—';
                          else if (schema.relation?.fieldKey === k) {
                            const target = contract.offerings.find((x) => x.id === raw);
                            text = target ? String(target.values.name ?? raw) : String(raw);
                          } else if (field?.type === 'money') text = fmtMoney(raw as number, m.currency);
                          else if (field?.type === 'boolean') text = raw ? 'yes' : 'no';
                          else if (Array.isArray(raw)) text = raw.join(', ');
                          else text = String(raw);
                          return (
                            <td key={k} className="px-3.5 py-2.5 text-zinc-800">
                              <span className="inline-flex items-center gap-1.5">
                                {text}
                                {o.needsConfirmation?.includes(k) && (
                                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                                    confirm
                                  </span>
                                )}
                              </span>
                            </td>
                          );
                        })}
                        <td className="px-3.5 py-2.5 text-right">
                          <button type="button" onClick={() => setEditing(o)}
                            className="text-[12px] font-medium text-zinc-500 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950">
                            edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>

      <p className="mt-8 border-t border-zinc-200 pt-4 text-[11.5px] leading-relaxed text-zinc-400">
        {m.disclaimer}
      </p>
    </div>
  );
}
