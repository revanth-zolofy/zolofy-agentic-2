/* ------------------------------------------------------------------ */
/*  Technical inspection.                                              */
/*                                                                     */
/*  Collapsed by default: a founder should never have to scroll past   */
/*  a wall of identifiers, and an engineer should never have to take   */
/*  the narrative on trust. Every value below already passed through   */
/*  the safe projection, so nothing here can be a signed authorization */
/*  or a grant even by accident.                                       */
/*                                                                     */
/*  Uses <details>, so it needs no JavaScript and is keyboard-operable */
/*  and screen-reader-legible for free.                                */
/* ------------------------------------------------------------------ */

import { clock, day, money } from '../_lib/format';
import type { SafeRecordedSession } from '../_lib/projection';

function Group({ title, rows }: { readonly title: string; readonly rows: readonly (readonly [string, string])[] }) {
  return (
    <div className="border-t border-[color:var(--wt-border)] first:border-t-0">
      <p className="px-5 pb-1 pt-4 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[color:var(--wt-text-4)]">
        {title}
      </p>
      <dl className="pb-2">
        {rows.map(([key, value]) => (
          <div key={key} className="wt-kv !border-t-0 !px-5 !py-[7px]">
            <dt>{key}</dt>
            <dd className="wt-mono min-w-0 break-all text-right text-[11.5px]">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function Inspect({ session }: { readonly session: SafeRecordedSession }) {
  const { quote, mandate, execution } = session;

  return (
    <details className="wt-inspect mt-4">
      <summary>
        <span>Inspect transaction</span>
        <span className="flex items-center gap-3">
          <span className="text-[11.5px] font-normal text-[color:var(--wt-text-4)]">
            identifiers, hashes and timestamps
          </span>
          <svg
            className="wt-inspect__chevron"
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            aria-hidden
          >
            <path d="M4.5 2.5 8 6l-3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </summary>

      <Group
        title="Session"
        rows={[
          ['Merchant', session.merchantId],
          ['Session id', session.sessionId],
          ['Intent', session.intent],
          ['Inputs', Object.entries(session.inputs).map(([k, v]) => `${k}: ${String(v)}`).join(', ')],
        ]}
      />

      <Group
        title="Contract"
        rows={[
          ['Contract id', session.contractId],
          ['Version', String(session.contractVersion)],
          ['Contract hash', session.contractHash],
        ]}
      />

      {quote !== null && (
        <Group
          title="Quote"
          rows={[
            ['Quote id', quote.quoteId],
            ['Status', quote.status],
            ['Amount', `${money(quote.total)} ${quote.total.currency}`],
            ...quote.lineItems.map(
              (line) => [`Line · ${line.name}`, `${line.lineId} · ${money(line.amount)}`] as const,
            ),
            ['Created', `${day(quote.createdAt)} ${clock(quote.createdAt)} UTC`],
            ['Valid until', `${day(quote.expiresAt)} ${clock(quote.expiresAt)} UTC`],
          ]}
        />
      )}

      {mandate !== null && (
        <Group
          title="Mandate"
          rows={[
            ['Mandate id', mandate.mandateId],
            ['Effective status', mandate.status],
            ['Body digest', mandate.bodyDigest],
            ['Issued', `${day(mandate.issuedAt)} ${clock(mandate.issuedAt)} UTC`],
            ['Expires', `${day(mandate.expiresAt)} ${clock(mandate.expiresAt)} UTC`],
          ]}
        />
      )}

      {execution !== null && (
        <Group
          title="Execution"
          rows={[
            ['Attempt id', execution.attemptId],
            ['State', execution.state],
            ['Adapter', execution.adapterId],
            ['Provider reference', execution.providerReference ?? '—'],
            ...(execution.failureCode === null
              ? []
              : ([['Failure code', execution.failureCode]] as const)),
            ['Updated', `${day(execution.updatedAt)} ${clock(execution.updatedAt)} UTC`],
          ]}
        />
      )}

      <Group
        title="Events"
        rows={session.events.map(
          (event) => [event.type, `${clock(event.occurredAt)} UTC`] as const,
        )}
      />

      <p className="border-t border-[color:var(--wt-border)] px-5 py-3.5 text-[11.5px] leading-relaxed text-[color:var(--wt-text-4)]">
        The Mandate&rsquo;s signed merchant authorization is deliberately not shown. This page proves
        the Mandate through its body digest and lifecycle status; the authorization itself is not
        something a public surface should carry.
      </p>
    </details>
  );
}
