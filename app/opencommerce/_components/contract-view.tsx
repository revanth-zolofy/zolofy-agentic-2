'use client';

/* Generic renderer for a CommerceContract — used by both the draft
 * preview and the published pilot. Everything shown here comes from
 * the contract itself; no merchant-specific rendering. */

import type { CommerceContract, Offering, OfferingTypeSchema } from '../_lib/types';
import { fieldByKey, fmtMoney } from '../_lib/types';

function cls(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ');
}

function displayValue(
  contract: CommerceContract,
  schema: OfferingTypeSchema,
  offering: Offering,
  key: string
): string {
  const raw = offering.values[key];
  if (raw === undefined || raw === null || raw === '') return '—';
  if (schema.relation && schema.relation.fieldKey === key) {
    const target = contract.offerings.find((o) => o.id === raw);
    return target ? String(target.values.name ?? target.id) : String(raw);
  }
  const field = fieldByKey(schema, key);
  if (field?.type === 'money') return fmtMoney(raw as number, contract.merchant.currency);
  if (field?.type === 'boolean') return raw ? 'yes' : 'no';
  if (Array.isArray(raw)) return raw.join(', ');
  return String(raw);
}

export default function ContractView({ contract, mode }: { contract: CommerceContract; mode: 'preview' | 'pilot' }) {
  const m = contract.merchant;
  const typesWithOfferings = m.offeringTypes.filter((t) =>
    contract.offerings.some((o) => o.type === t.key && o.status === 'active')
  );

  return (
    <div>
      {/* channel banner */}
      <div
        className={cls(
          'mb-6 flex flex-wrap items-center justify-between gap-2 rounded-md border px-4 py-2.5 text-[12px]',
          mode === 'preview'
            ? 'border-amber-200 bg-amber-50 text-amber-800'
            : 'border-zinc-200 bg-white text-zinc-600'
        )}
      >
        {mode === 'preview' ? (
          <span className="font-medium">
            Draft contract v{contract.version} · unpublished — changes here are not visible on the pilot.
          </span>
        ) : (
          <span className="font-medium">
            Published contract v{contract.version}
            {contract.publishedAt ? ` · published ${new Date(contract.publishedAt).toLocaleString()}` : ''}
          </span>
        )}
        <span className="font-mono text-[11px] opacity-70">
          {mode === 'preview' ? 'channel: draft' : 'channel: published'}
        </span>
      </div>

      {/* merchant header */}
      <header className="mb-8">
        <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-zinc-950 sm:text-[28px]">{m.name}</h1>
        {m.tagline && <p className="mt-1.5 text-[14px] text-zinc-500">{m.tagline}</p>}
        <p className="mt-1 font-mono text-[11.5px] text-zinc-400">
          {[m.location, m.currency, m.websiteUrl].filter(Boolean).join(' · ')}
        </p>
      </header>

      {/* offerings by type */}
      {typesWithOfferings.length === 0 && (
        <div className="rounded-lg border border-dashed border-zinc-300 bg-white p-8 text-center text-[13px] text-zinc-400">
          No active offerings in this contract yet.
        </div>
      )}

      <div className="space-y-8">
        {typesWithOfferings.map((schema) => {
          const items = contract.offerings.filter((o) => o.type === schema.key && o.status === 'active');
          return (
            <section key={schema.key}>
              <h2 className="mb-1 text-[16px] font-semibold tracking-[-0.01em] text-zinc-950">{schema.label}</h2>
              {schema.description && <p className="mb-3 text-[12.5px] text-zinc-500">{schema.description}</p>}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((o) => {
                  const title = String(o.values.name ?? o.id);
                  const detailKeys = schema.listColumns.filter((k) => k !== 'name');
                  const desc = typeof o.values.description === 'string' ? o.values.description
                    : typeof o.values.summary === 'string' ? o.values.summary : null;
                  return (
                    <div key={o.id} className="rounded-lg border border-zinc-200 bg-white p-4">
                      <h3 className="text-[13.5px] font-semibold tracking-[-0.01em] text-zinc-950">{title}</h3>
                      {desc && <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-zinc-500">{desc}</p>}
                      <dl className="mt-2.5 space-y-1">
                        {detailKeys.map((k) => (
                          <div key={k} className="flex items-baseline justify-between gap-3 text-[12px]">
                            <dt className="text-zinc-400">{fieldByKey(schema, k)?.label ?? k}</dt>
                            <dd className="flex items-center gap-1.5 text-right font-medium text-zinc-800">
                              {displayValue(contract, schema, o, k)}
                              {o.needsConfirmation?.includes(k) && (
                                <span
                                  className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700"
                                  title="Imported from public data — requires merchant confirmation"
                                >
                                  to confirm
                                </span>
                              )}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* disclaimer */}
      <p className="mt-10 border-t border-zinc-200 pt-4 text-[11.5px] leading-relaxed text-zinc-400">
        {m.disclaimer} Amounts marked “to confirm” were imported from public sources and require
        merchant confirmation before any agent may quote them.
      </p>
    </div>
  );
}
