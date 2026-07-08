import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'OpenCommerce — the session-of-record and trace ledger for agentic commerce | Zolofy',
  description:
    'Track intent, cart state, mandates, approval, payment readiness, execution, failures, recovery, and traces across MCP agents and commerce backends. No agent-triggered payment or execution without an OpenCommerce Session, active mandate, and traceable user-approved boundary.',
  alternates: {
    canonical: 'https://zolofy.co/opencommerce',
  },
};

export default function OpenCommerceLayout({ children }: { children: React.ReactNode }) {
  return children;
}
