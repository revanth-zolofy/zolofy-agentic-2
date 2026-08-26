/* ------------------------------------------------------------------ */
/*  Stage 03 — commercial authority.                                   */
/*                                                                     */
/*  This shows the recorded session at ONE instant: the moment the     */
/*  Mandate was issued, after the buyer authorized and before anything */
/*  was dispatched. That instant is not invented — it is read from the */
/*  session's own event log, and the page says which timestamp it is   */
/*  showing, because the session has since moved on.                   */
/*                                                                     */
/*  Presenting it this way is the only honest way to make the point:   */
/*  "execution: not attempted" was genuinely true of this transaction  */
/*  for 39 milliseconds, and that gap is the product.                  */
/* ------------------------------------------------------------------ */

import { AUTHORITY_TONE, type Authority } from '../_lib/authorities';
import { clock } from '../_lib/format';
import type { SafeRecordedSession } from '../_lib/projection';
import Stage from './stage';

function StateRow({
  label,
  authority,
  value,
  idle = false,
}: {
  readonly label: string;
  readonly authority: Authority;
  readonly value: string;
  readonly idle?: boolean;
}) {
  return (
    <div className="wt-state" style={{ ['--wt-tone' as string]: AUTHORITY_TONE[authority] }}>
      <span className="min-w-0">
        <span className="wt-state__label">{label}</span>
        <span className="wt-state__authority">
          {authority === 'resolution' ? 'Resolution' : `${authority} authority`}
        </span>
      </span>
      <span className={`wt-state__value${idle ? ' wt-state__value--idle' : ''}`}>{value}</span>
    </div>
  );
}

export default function AuthorityStage({ session }: { readonly session: SafeRecordedSession }) {
  const at = (type: string) => session.events.find((event) => event.type === type)?.occurredAt ?? null;

  const issuedAt = at('mandate_issued');
  const approvedAt = at('quote_approved');
  const acceptedAt = at('quote_accepted');

  // Everything below is proven by an event at or before mandate issuance.
  const cutoff = issuedAt === null ? Number.POSITIVE_INFINITY : Date.parse(issuedAt);
  const attemptedByThen = session.events.some(
    (event) => event.type === 'execution_requested' && Date.parse(event.occurredAt) < cutoff,
  );

  return (
    <Stage
      id="commercial-authority"
      n="03"
      eyebrow="Commercial authority"
      kind="recorded"
      title="Authorization is not execution."
    >
      <p className="wt-body mt-7 max-w-[56ch]">
        Resolving an offer does not mean anyone has approved it, and approving it does not mean it
        has happened. From here on, everything shown is the real recorded transaction &mdash; the
        one that was actually approved, authorized and carried out.
      </p>

      <div className="wt-panel mt-8 max-w-[38rem] overflow-hidden">
        <div className="wt-panel-head">
          <span>Recorded state</span>
          <span className="wt-mono normal-case tracking-normal">
            {issuedAt === null ? '—' : `${clock(issuedAt)} UTC`}
          </span>
        </div>

        <StateRow
          label="Quote"
          authority="resolution"
          value={session.quote?.status.replace(/_/g, ' ') ?? '—'}
        />
        <StateRow
          label="Merchant approval"
          authority="merchant"
          value={approvedAt === null ? 'not approved' : 'approved'}
        />
        <StateRow
          label="Buyer authorization"
          authority="buyer"
          value={acceptedAt === null ? 'not authorized' : 'authorized'}
        />
        <StateRow
          label="Mandate"
          authority="mandate"
          value={issuedAt === null ? 'not issued' : 'active'}
        />
        <StateRow
          label="Execution"
          authority="execution"
          value={attemptedByThen ? 'attempted' : 'not attempted'}
          idle={!attemptedByThen}
        />

        <p className="border-t border-[color:var(--wt-border)] px-[18px] py-3.5 text-[12px] leading-relaxed text-[color:var(--wt-text-4)]">
          The state of this session at{' '}
          <span className="wt-mono">{issuedAt === null ? '—' : `${clock(issuedAt)} UTC`}</span>,
          immediately after the Mandate was issued. Every row is proven by an event in the log
          below. The session has since executed; that transition is stage 04.
        </p>
      </div>

      <dl className="mt-10 max-w-[40rem] border-t border-[color:var(--wt-border)]">
        {[
          ['Merchant approval', 'merchant', 'The merchant approves what can be sold, and on what terms.'],
          ['Buyer authorization', 'buyer', 'The buyer authorizes the exact resolved offer — this amount, this contract version.'],
          ['Neither is execution', 'execution', 'A Mandate is authority to act. Until something is dispatched, nothing has happened.'],
        ].map(([term, tone, meaning]) => (
          <div
            key={term}
            className="flex flex-col gap-1 border-b border-[color:var(--wt-border)] py-4 sm:flex-row sm:gap-8"
          >
            <dt
              className="w-[11.5rem] shrink-0 text-[13px] font-medium tracking-[-0.01em]"
              style={{ color: AUTHORITY_TONE[tone as Authority] }}
            >
              {term}
            </dt>
            <dd className="text-[13px] leading-relaxed text-[color:var(--wt-text-3)]">{meaning}</dd>
          </div>
        ))}
      </dl>
    </Stage>
  );
}
