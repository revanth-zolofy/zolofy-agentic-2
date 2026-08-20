'use client';

/* ------------------------------------------------------------------ */
/*  Merchant Lab — Test Resolution and merchant approval.              */
/*                                                                     */
/*  Schema-driven from the selected flow's declared variables, like    */
/*  the rest of the workspace. Every number shown is returned by Core; */
/*  nothing is priced here.                                            */
/*                                                                     */
/*  This panel is a renderer. The behaviour it exercises lives in      */
/*  _lib/merchant-lab-resolution.ts and is tested there.               */
/* ------------------------------------------------------------------ */

import { useMemo, useState } from 'react';
import type { PilotFlow } from '../_lib/types';
import {
  approveTestQuote,
  coerceFlowInputs,
  formatMinor,
  runTestResolution,
  summarizeQuote,
  type TestResolutionOutcome,
} from '../_lib/merchant-lab-resolution';

const INPUT =
  'w-full h-9 rounded-md border border-zinc-200 bg-white px-2.5 text-[13px] text-zinc-900 outline-none focus:border-zinc-400';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11.5px] font-medium text-zinc-500">{label}</span>
      {children}
    </label>
  );
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-[12.5px]">
      <dt className="shrink-0 text-zinc-500">{label}</dt>
      <dd className={`min-w-0 truncate text-right ${mono ? 'font-mono text-[11.5px] text-zinc-600' : 'font-medium text-zinc-900'}`}>
        {value}
      </dd>
    </div>
  );
}

export default function TestResolutionPanel({
  merchantSlug,
  flow,
  adminPassword,
  published,
}: {
  readonly merchantSlug: string;
  readonly flow: PilotFlow | undefined;
  readonly adminPassword: string;
  readonly published: boolean;
}) {
  const variables = useMemo(() => flow?.variables ?? [], [flow]);
  const [form, setForm] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<TestResolutionOutcome | null>(null);
  const [running, setRunning] = useState(false);
  const [approving, setApproving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  function set(key: string, value: string) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  async function run() {
    if (flow === undefined || running) return;
    setRunning(true);
    setNotice(null);
    setOutcome(null);
    try {
      const result = await runTestResolution(
        merchantSlug,
        coerceFlowInputs(variables, form),
        { idempotencyKey: `lab:resolve:${crypto.randomUUID()}` },
      );
      setOutcome(result);
    } finally {
      setRunning(false);
    }
  }

  async function approve() {
    if (outcome?.kind !== 'resolved' || approving) return;
    setApproving(true);
    setNotice(null);
    try {
      const result = await approveTestQuote(
        merchantSlug,
        outcome.quote.quote_id,
        adminPassword,
        { idempotencyKey: `lab:approve:${outcome.quote.quote_id}` },
      );
      if (result.kind === 'approved') {
        setOutcome({ kind: 'resolved', quote: result.quote });
        setNotice(result.replayed
          ? 'Already approved. This offer is issued and can be authorized by a buyer.'
          : 'Approved. This offer is issued and can now be authorized by a buyer.');
      } else {
        setNotice(result.message);
      }
    } finally {
      setApproving(false);
    }
  }

  const summary = outcome?.kind === 'resolved' ? summarizeQuote(outcome.quote) : null;

  return (
    <section className="mb-5 rounded-lg border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[13.5px] font-semibold text-zinc-950">Test resolution</h2>
          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-zinc-500">
            Run sample buyer requirements through the real resolver against your published
            contract. The price comes back from your own pricing rules — nothing is estimated
            here, and no buyer session or authorization is created.
          </p>
        </div>
        {!published && (
          <span className="rounded bg-amber-50 px-2 py-1 font-mono text-[10.5px] text-amber-700">
            publish first
          </span>
        )}
      </div>

      {flow === undefined ? (
        <p className="mt-3 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-[12px] text-zinc-500">
          Select the exact buyer flow above to test its resolution.
        </p>
      ) : (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {variables.map((variable) => (
              <Field key={variable.key} label={`${variable.label}${variable.required ? ' *' : ''}`}>
                {variable.type === 'boolean' ? (
                  <select className={INPUT} value={form[variable.key] ?? ''} onChange={(e) => set(variable.key, e.target.value)}>
                    <option value="">Not specified</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                ) : variable.type === 'select' ? (
                  <select className={INPUT} value={form[variable.key] ?? ''} onChange={(e) => set(variable.key, e.target.value)}>
                    <option value="">Not specified</option>
                    {(variable.options ?? []).map((option) => (
                      <option key={option} value={option}>{option}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    className={INPUT}
                    inputMode="numeric"
                    value={form[variable.key] ?? ''}
                    onChange={(e) => set(variable.key, e.target.value)}
                    placeholder={variable.question}
                  />
                )}
              </Field>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void run()}
            disabled={running}
            className="mt-3 h-8 rounded-md bg-zinc-950 px-3 text-[12.5px] font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {running ? 'Resolving…' : 'Run test resolution'}
          </button>
        </>
      )}

      {notice !== null && (
        <p className="mt-3 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-[12px] text-zinc-700">{notice}</p>
      )}

      {outcome?.kind === 'failed' && (
        <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          {outcome.message}
        </p>
      )}

      {outcome?.kind === 'missing_inputs' && (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          <p className="font-medium">Required requirements are missing.</p>
          <ul className="mt-1 list-inside list-disc">
            {outcome.missing.map((input) => (
              <li key={input.key}>{input.label ?? input.key}</li>
            ))}
          </ul>
        </div>
      )}

      {outcome?.kind === 'unresolvable' && (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          <p className="font-medium">These requirements cannot be resolved against your contract.</p>
          <ul className="mt-1 list-inside list-disc">
            {outcome.reasons.map((reason, index) => (
              <li key={`${reason.code}:${index}`}>
                {reason.detail}
                <span className="ml-1 font-mono text-[10.5px] text-amber-700/70">{reason.path}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {summary !== null && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-400">Offer</p>
            <dl className="mt-1.5 divide-y divide-zinc-200">
              <Row label="Quote" value={summary.quote_id} mono />
              <Row label="Contract" value={summary.contract_id} mono />
              <Row label="Contract version" value={String(summary.contract_version)} mono />
              <Row
                label="Approval state"
                value={summary.approval_state === 'needs_merchant_review' ? 'Needs merchant review' : summary.approval_state}
              />
              <Row label="Approval required" value={summary.approval_required ? 'Yes' : 'No — issued'} />
              <Row label="Expires" value={new Date(summary.expires_at).toLocaleString()} />
              <Row label="Total" value={formatMinor(summary.total_amount_minor, summary.currency)} />
            </dl>
          </div>

          <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-400">
              Structured requirements
            </p>
            <dl className="mt-1.5 divide-y divide-zinc-200">
              {summary.requirements.length === 0
                ? <p className="py-1.5 text-[12.5px] text-zinc-400">No requirements were supplied.</p>
                : summary.requirements.map(([key, value]) => (
                    <Row key={key} label={key.replace(/_/g, ' ')} value={value} />
                  ))}
            </dl>
          </div>

          <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 lg:col-span-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-400">
              Resolved configuration and rules applied
            </p>
            <div className="mt-2 divide-y divide-zinc-200">
              {summary.lines.map((line) => (
                <div key={line.line_id} className="py-2">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium text-zinc-900">{line.name}</span>
                      <span className="block font-mono text-[11px] text-zinc-400">
                        {line.offering_id}{line.unit_note === undefined ? '' : ` · ${line.unit_note}`}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[13px] tabular-nums text-zinc-900">
                      {formatMinor(line.amount_minor, line.currency)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {line.applied_rules.map((rule) => (
                      <span key={rule} className="rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-600 ring-1 ring-zinc-200">
                        {rule}
                      </span>
                    ))}
                    {line.quantity_inputs.map((input) => (
                      <span key={`q:${input}`} className="rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] text-sky-700 ring-1 ring-sky-200">
                        × {input}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── merchant approval ── */}
      {summary !== null && summary.approval_required && (
        <div className="mt-4 rounded-md border border-zinc-200 bg-white p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[12.5px] font-semibold text-zinc-950">Approve this offer</p>
              <p className="mt-1 max-w-2xl text-[11.5px] leading-relaxed text-zinc-500">
                Approving states that you stand behind these exact terms. It does not authorize
                anything on a buyer&apos;s behalf and does not issue a mandate — a buyer must still
                authorize the offer before transaction authority exists.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void approve()}
              disabled={approving}
              className="h-8 shrink-0 rounded-md bg-emerald-700 px-3 text-[12.5px] font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {approving ? 'Approving…' : 'Approve offer'}
            </button>
          </div>
        </div>
      )}

      {summary !== null && !summary.approval_required && summary.approval_state === 'issued' && (
        <p className="mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12px] text-emerald-800">
          Issued. A buyer can now authorize these exact terms; the mandate is created at that point,
          not this one.
        </p>
      )}
    </section>
  );
}
