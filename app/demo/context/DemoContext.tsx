'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { DEMO_PROPERTIES } from '../data/demoProperties';

export type DemoProof = Record<string, unknown>;

export type PropertyState = 'vacant' | 'occupied' | 'handled';

export type Issue = {
  id: string;
  propertyId?: string;
  property: string;
  summary: string;
  severity: 'high' | 'medium' | 'low';
  source: 'guest' | 'system';
  traceId?: string;
  mandateId?: string;
  dispatchId?: string;
  workOrderId?: string;
  amountAED?: number;
  currency?: string;
  state?: string;
  etaMinutes?: number;
  proof?: DemoProof;
};

export type PendingApproval = {
  id: string;
  propertyId: string;
  propertyName: string;
  summary: string;
  amountAED: number;
  mandateId: string | null;
  productId: string;
  variables: Record<string, number>;
};

export type WorkOrder = {
  id: string;
  propertyId: string;
  propertyName: string;
  summary: string;
  source: 'guest' | 'host' | 'system';
  state: string;
  amountAED?: number;
  currency?: string;
  traceId?: string;
  mandateId?: string;
  dispatchId?: string;
  etaMinutes?: number;
  providerName?: string;
  approvalSource?: 'explicit_user_confirmation' | 'standing_policy';
  proof?: DemoProof;
  createdAt: number;
};

type DemoContextValue = {
  issues: Issue[];
  addIssue: (issue: Omit<Issue, 'id'>) => Issue;
  pendingApprovals: PendingApproval[];
  addPendingApproval: (approval: Omit<PendingApproval, 'id'>) => void;
  resolvePendingApproval: (id: string) => void;
  workOrders: WorkOrder[];
  addWorkOrder: (
    workOrder: Omit<WorkOrder, 'id' | 'createdAt'> & Partial<Pick<WorkOrder, 'id' | 'createdAt'>>
  ) => WorkOrder;
  latestProof: DemoProof | null;
  setLatestProof: (proof: DemoProof | null) => void;
  propertyStates: Record<string, PropertyState>;
  setPropertyState: (propertyId: string, state: PropertyState) => void;
  checkInProperty: (propertyId: string) => void;
  checkOutProperty: (propertyId: string) => void;
  resetGuestArtifacts: () => void;
};

const DemoContext = createContext<DemoContextValue | null>(null);

const INITIAL_ISSUES: Issue[] = [
  { id: 'iss-1', property: 'Marina Heights 2304', summary: 'Guest reports AC not cooling', severity: 'high', source: 'system' },
  { id: 'iss-2', property: 'Palm Villa 17', summary: 'Pool maintenance overdue by 2 days', severity: 'medium', source: 'system' },
  { id: 'iss-3', property: 'Downtown Loft 1102', summary: 'Cleaning crew running late', severity: 'low', source: 'system' },
  { id: 'iss-4', property: 'JBR Beach Residence 805', summary: 'Plumber awaiting approval (AED 620)', severity: 'medium', source: 'system' },
];

let _issueCounter = 100;
let _approvalCounter = 0;
let _workOrderCounter = 0;

const INITIAL_PROPERTY_STATES: Record<string, PropertyState> = Object.fromEntries(
  DEMO_PROPERTIES.map((p) => [p.id, 'vacant' as PropertyState])
);

export function DemoProvider({ children }: { children: ReactNode }) {
  const [issues, setIssues] = useState<Issue[]>(INITIAL_ISSUES);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApproval[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [latestProof, setLatestProof] = useState<DemoProof | null>(null);
  const [propertyStates, setPropertyStates] = useState<Record<string, PropertyState>>(
    INITIAL_PROPERTY_STATES
  );

  function setPropertyState(propertyId: string, state: PropertyState) {
    setPropertyStates((prev) => ({ ...prev, [propertyId]: state }));
  }

  function checkInProperty(propertyId: string) {
    setPropertyStates((prev) => ({ ...prev, [propertyId]: 'occupied' }));
  }

  function checkOutProperty(propertyId: string) {
    setPropertyStates((prev) => ({ ...prev, [propertyId]: 'vacant' }));
  }

  // Clears the current guest's chat/proof artifacts (used on switch + checkout).
  function resetGuestArtifacts() {
    setWorkOrders([]);
    setLatestProof(null);
  }

  function addIssue(issue: Omit<Issue, 'id'>): Issue {
    const next = { ...issue, id: `iss-${++_issueCounter}` };
    setIssues((prev) => [next, ...prev]);
    return next;
  }

  function addPendingApproval(approval: Omit<PendingApproval, 'id'>) {
    setPendingApprovals((prev) => [
      ...prev,
      { ...approval, id: `apr-${++_approvalCounter}` },
    ]);
  }

  function resolvePendingApproval(id: string) {
    setPendingApprovals((prev) => prev.filter((a) => a.id !== id));
  }

  function addWorkOrder(
    workOrder: Omit<WorkOrder, 'id' | 'createdAt'> & Partial<Pick<WorkOrder, 'id' | 'createdAt'>>
  ): WorkOrder {
    const next: WorkOrder = {
      ...workOrder,
      id: workOrder.id ?? `wo-${++_workOrderCounter}`,
      createdAt: workOrder.createdAt ?? Date.now(),
    };
    setWorkOrders((prev) => [next, ...prev]);
    if (next.proof) setLatestProof(next.proof);
    // A dispatched work order marks its property as handled in HostOps.
    if (next.propertyId) {
      setPropertyStates((prev) => ({ ...prev, [next.propertyId]: 'handled' }));
    }
    return next;
  }

  // Restore work orders + proof + property states from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('zolofy_current_proof');
      if (saved) {
        const parsed = JSON.parse(saved) as WorkOrder[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setWorkOrders(parsed);
          if (parsed[0]?.proof) setLatestProof(parsed[0].proof);
        }
      }
      const savedStates = sessionStorage.getItem('zolofy_property_states');
      if (savedStates) {
        const parsed = JSON.parse(savedStates) as Record<string, PropertyState>;
        if (parsed && typeof parsed === 'object') {
          setPropertyStates({ ...INITIAL_PROPERTY_STATES, ...parsed });
        }
      }
    } catch {}
  }, []);

  // Persist work orders on change
  useEffect(() => {
    try {
      sessionStorage.setItem('zolofy_current_proof', JSON.stringify(workOrders));
    } catch {}
  }, [workOrders]);

  // Persist property states on change
  useEffect(() => {
    try {
      sessionStorage.setItem('zolofy_property_states', JSON.stringify(propertyStates));
    } catch {}
  }, [propertyStates]);

  return (
    <DemoContext.Provider
      value={{
        issues,
        addIssue,
        pendingApprovals,
        addPendingApproval,
        resolvePendingApproval,
        workOrders,
        addWorkOrder,
        latestProof,
        setLatestProof,
        propertyStates,
        setPropertyState,
        checkInProperty,
        checkOutProperty,
        resetGuestArtifacts,
      }}
    >
      {children}
    </DemoContext.Provider>
  );
}

export function useDemoContext(): DemoContextValue {
  const ctx = useContext(DemoContext);
  if (!ctx) throw new Error('useDemoContext must be used within DemoProvider');
  return ctx;
}
