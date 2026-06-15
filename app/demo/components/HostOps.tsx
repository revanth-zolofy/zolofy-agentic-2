'use client';

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { BarChart2, CheckCircle, Shield } from 'lucide-react';
import { type ChatMessage } from './AgentChat';
import SiriInput from './SiriInput';
import WorkOrderProofCard from './WorkOrderProofCard';
import { DEMO_PROPERTIES, type DemoProperty } from '../data/demoProperties';
import { useDemoContext, type PropertyState } from '../context/DemoContext';
import { useZolofyMCP } from '../hooks/useZolofyMCP';
import { classifyHostIntent, clampToVariable, matchPropertyName } from '../lib/classifyIntent';

const SUGGESTION_PILLS: { icon: ReactNode; label: string }[] = [
  { icon: <BarChart2 className="h-3.5 w-3.5" />, label: 'Portfolio status' },
  { icon: <CheckCircle className="h-3.5 w-3.5" />, label: 'Approve pending' },
];

let msgCounter = 0;
function mkId() {
  return `hmsg-${++msgCounter}`;
}

type RowStatus = { dot: string; glow: boolean; label: string; labelColor: string; handled?: boolean };

function rowStatus(
  p: DemoProperty,
  state: PropertyState,
  pendingApprovals: { propertyId?: string; propertyName?: string }[]
): RowStatus {
  const matches = (pid?: string, pname?: string) =>
    (pid != null && pid === p.id) || pname === p.name;
  // A dispatched work order wins — the property is handled.
  if (state === 'handled') {
    return { dot: '#1DB954', glow: true, label: 'Handled', labelColor: '#1DB954', handled: true };
  }
  // An open approval the host still needs to action.
  if (pendingApprovals.some((a) => matches(a.propertyId, a.propertyName))) {
    return { dot: '#F5A623', glow: true, label: 'Active issue', labelColor: '#F5A623' };
  }
  if (state === 'occupied') {
    return { dot: '#C7C7CC', glow: false, label: 'Occupied', labelColor: '#8E8E93' };
  }
  return { dot: '#C7C7CC', glow: false, label: 'Vacant', labelColor: '#8E8E93' };
}

function isValidProof(p: Record<string, unknown> | null | undefined): boolean {
  if (!p) return false;
  // A signed trace (maintenance) or a signed checkout mandate (bookings) both
  // count as real proof.
  const id = (p.trace_id ?? p.mandate_id) as string | undefined;
  if (!id || id.includes('demo-unsigned-mandate')) return false;
  const price = ((p.price ?? p.amount ?? p.amountAED) as number | undefined) ?? 0;
  return price > 0;
}

export default function HostOps() {
  const mcp = useZolofyMCP();
  const { issues, addIssue, pendingApprovals, addPendingApproval, resolvePendingApproval, workOrders, latestProof, propertyStates } =
    useDemoContext();

  const property = DEMO_PROPERTIES[0];
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [proof, setProof] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const announcedWorkOrderId = useRef<string | null>(null);

  const latestWorkOrder = workOrders[0];
  const displayProof = proof ?? latestWorkOrder?.proof ?? latestProof;

  useEffect(() => {
    if (!latestWorkOrder || announcedWorkOrderId.current === latestWorkOrder.id) return;
    announcedWorkOrderId.current = latestWorkOrder.id;
    setMessages((prev) => [
      ...prev,
      {
        id: mkId(),
        role: 'agent',
        text:
          `New work order received from GuestOps.\n` +
          `Property: ${latestWorkOrder.propertyName}\n` +
          `Issue: ${latestWorkOrder.summary}\n` +
          `State: ${latestWorkOrder.state.replace(/_/g, ' ')}\n` +
          `ETA: ${latestWorkOrder.etaMinutes ?? 25} min`,
      },
    ]);
  }, [latestWorkOrder]);

  function addAgent(text: string) {
    setMessages((prev) => [...prev, { id: mkId(), role: 'agent', text }]);
  }

  const handleMessage = useCallback(
    async (text: string) => {
      setMessages((prev) => [...prev, { id: mkId(), role: 'user', text }]);

      setBusy(true);

      try {
        const intent = classifyHostIntent(text);

        if (intent === 'status' || intent === null) {
          const total = issues.length;
          const high = issues.filter((i) => i.severity === 'high').length;
          const pending = pendingApprovals.length;
          addAgent(
            `Portfolio summary:\n• ${total} open issue${total !== 1 ? 's' : ''} (${high} high)\n• ${pending} pending approval${pending !== 1 ? 's' : ''}\n\nSay "dispatch" to schedule a service or "approve" to approve a pending order.`
          );
          return;
        }

        if (intent === 'approve') {
          if (pendingApprovals.length === 0) {
            addAgent('No pending approvals at the moment.');
            return;
          }

          const approval = pendingApprovals[0];
          addAgent(
            `Approving: ${approval.summary}\nProperty: ${approval.propertyName}\nAmount: AED ${approval.amountAED.toFixed(2)}\n\nCreating mandate…`
          );

          let mandateId = approval.mandateId ?? 'demo-unsigned-mandate';
          let mandate: Record<string, unknown> | null = null;

          if (approval.productId && !approval.mandateId) {
            mandate = await mcp.createMandate(approval.productId, approval.variables);
            if (mandate) {
              mandateId = (mandate.mandate_id as string | undefined) ?? 'demo-unsigned-mandate';
            }
          }

          addAgent('Dispatching work order…');
          const dispatch = await mcp.dispatchWorkOrder({
            mandate_id: mandateId,
            property_id: approval.propertyId,
            approval_source: 'explicit_user_confirmation',
            provider_channel: 'hostops_mock',
            issue_summary: approval.summary,
            scheduled_window: 'next available window',
          });

          if (!dispatch) {
            addAgent('Dispatch failed. Please try again.');
            return;
          }

          resolvePendingApproval(approval.id);
          addAgent(
            `Dispatched\nProvider: HostOps Dubai\nDispatch ID: ${String(dispatch.dispatch_id ?? 'N/A')}\nState: ${String(dispatch.current_state ?? 'PROVIDER_ACCEPTED')}`
          );
          setProof({
            product: approval.summary,
            price: approval.amountAED,
            currency: 'AED',
            approval_source: 'explicit_user_confirmation',
            ...(mandate ?? {}),
            ...dispatch,
          });
          return;
        }

        const propertyNames = DEMO_PROPERTIES.map((p) => p.name);
        const matchedName = matchPropertyName(text, propertyNames);
        const matchedProperty =
          DEMO_PROPERTIES.find((p) => p.name === matchedName) ?? property;

        addAgent(`Looking up services for ${matchedProperty.name}…`);

        const catalog = await mcp.listProducts();
        let productMatch = null;
        let priceResult = null;
        let variables: Record<string, number> = {};

        if (catalog) {
          const allProducts = Object.values(catalog).flat();
          const lower = text.toLowerCase();
          productMatch = allProducts.find(
            (p) =>
              lower.includes(p.productCategory.toLowerCase()) ||
              lower.includes(p.productName.toLowerCase()) ||
              (p.subCategory ? lower.includes(p.subCategory.toLowerCase()) : false)
          );

          if (productMatch) {
            for (const v of productMatch.variables) {
              variables[v.name] = clampToVariable((v.min + v.max) / 2, v);
            }
            priceResult = await mcp.resolvePrice(productMatch._id, variables);
          }
        }

        const amountAED = priceResult?.price ?? 0;
        const currency = priceResult?.currency ?? 'AED';
        const summary = productMatch
          ? `${productMatch.productName} at ${matchedProperty.name}`
          : `Service request: "${text.slice(0, 60)}" at ${matchedProperty.name}`;

        if (priceResult) {
          addAgent(`Found: ${productMatch!.productName} · ${currency} ${amountAED.toFixed(2)}`);
        } else {
          addAgent(`No priced service found — will use demo dispatch.`);
        }

        const limit = matchedProperty.autoApproveUnderAED;
        const autoApprove = amountAED <= limit;

        if (!autoApprove) {
          addAgent(
            `Amount AED ${amountAED.toFixed(2)} exceeds standing policy limit of AED ${limit}.\nAdding to pending approvals — switch to HostOps chat and say "approve" to authorise.`
          );
          addPendingApproval({
            propertyId: matchedProperty.id,
            propertyName: matchedProperty.name,
            summary,
            amountAED,
            mandateId: null,
            productId: productMatch?._id ?? '',
            variables,
          });
          addIssue({
            property: matchedProperty.name,
            summary: `Pending approval: ${summary} (AED ${amountAED.toFixed(2)})`,
            severity: 'medium',
            source: 'system',
          });
          return;
        }

        addAgent(
          `AED ${amountAED.toFixed(2)} is within standing policy (limit AED ${limit}). Auto-approving…`
        );

        let mandateId = 'demo-unsigned-mandate';
        let mandate: Record<string, unknown> | null = null;
        if (productMatch) {
          mandate = await mcp.createMandate(productMatch._id, variables);
          if (mandate) {
            mandateId = (mandate.mandate_id as string | undefined) ?? 'demo-unsigned-mandate';
          }
        }

        addAgent('Dispatching work order…');
        const dispatch = await mcp.dispatchWorkOrder({
          mandate_id: mandateId,
          property_id: matchedProperty.id,
          approval_source: 'standing_policy',
          provider_channel: 'hostops_mock',
          issue_summary: summary,
          scheduled_window: 'next available window',
        });

        if (!dispatch) {
          addAgent('Dispatch failed. Please try again.');
          return;
        }

        addAgent(
          `Dispatched (standing policy)\nProvider: HostOps Dubai\nDispatch ID: ${String(dispatch.dispatch_id ?? 'N/A')}\nState: ${String(dispatch.current_state ?? 'PROVIDER_ACCEPTED')}`
        );
        setProof({
          product: productMatch?.productName ?? summary,
          vendor: productMatch?.storeName,
          price: amountAED,
          currency,
          approval_source: 'standing_policy',
          ...(mandate ?? {}),
          ...dispatch,
        });
      } finally {
        setBusy(false);
      }
    },
    [mcp, issues, pendingApprovals, addIssue, addPendingApproval, resolvePendingApproval, property]
  );

  const policyLimit = property.autoApproveUnderAED;
  const lastAgentMessage = [...messages].reverse().find((m) => m.role === 'agent');

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-4 pt-1">
        {/* Property list */}
        <div className="overflow-hidden rounded-2xl bg-white shadow-[0_2px_12px_rgba(0,0,0,0.05)]">
          {DEMO_PROPERTIES.map((p, idx) => {
            const status = rowStatus(p, propertyStates[p.id] ?? 'vacant', pendingApprovals);
            return (
              <div
                key={p.id}
                className={`flex h-[52px] items-center gap-3 px-4 transition duration-200 ease-out ${
                  idx > 0 ? 'border-t border-[#F0F0F0]' : ''
                }`}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{
                    background: status.dot,
                    boxShadow: status.glow ? `0 0 6px ${status.dot}` : undefined,
                  }}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[#1C1C1E]">
                  {p.name}
                </span>
                <span
                  className="flex shrink-0 items-center gap-1 text-[11px] font-medium"
                  style={{ color: status.labelColor }}
                >
                  {status.label}
                  {status.handled && (
                    <svg viewBox="0 0 24 24" fill="none" stroke="#1DB954" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
                      <path d="m5 12.5 4.2 4.2L19 6.5" />
                    </svg>
                  )}
                </span>
                <svg viewBox="0 0 24 24" fill="none" stroke="#C7C7CC" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden>
                  <path d="m9 5 7 7-7 7" />
                </svg>
              </div>
            );
          })}
        </div>

        {/* Processing dots */}
        {busy && (
          <div className="flex items-center justify-center gap-1.5 py-1" aria-label="Working">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="z-dot inline-block h-2 w-2 rounded-full bg-[#C7C7CC]"
                style={{ animationDelay: `${i * 0.16}s` }}
              />
            ))}
          </div>
        )}

        {/* FIX 2 — only show proof card when trace_id is real and price > 0 */}
        {isValidProof(displayProof) ? (
          <WorkOrderProofCard proof={displayProof!} standingPolicyLimit={policyLimit} />
        ) : (
          <p className="py-6 text-center text-[13px] text-[#AEAEB2]">
            Signed proof will appear after an agent action.
          </p>
        )}

        {/* Ambient status line (errors / non-card replies) */}
        {!isValidProof(displayProof) && lastAgentMessage && !busy && (
          <p className="px-2 text-center text-[13px] leading-relaxed text-[#8E8E93]">
            {lastAgentMessage.text.split('\n')[0]}
          </p>
        )}

        {/* Standing policy — subtle, no border */}
        <div className="flex items-center gap-2.5 px-1 pt-1">
          <Shield className="h-4 w-4 shrink-0 text-[#8E8E93]" strokeWidth={1.7} aria-hidden />
          <span className="text-[12px] text-[#8E8E93]">
            Auto-approved under AED {policyLimit}
          </span>
        </div>
      </div>

      {/* Bottom — Siri input */}
      <SiriInput
        onSend={handleMessage}
        busy={busy}
        suggestions={SUGGESTION_PILLS}
        placeholder="Ask about any property…"
        idleGlow="warm"
      />
    </div>
  );
}
