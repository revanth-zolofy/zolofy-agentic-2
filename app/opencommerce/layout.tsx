import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'OpenCommerce — offer-resolution infrastructure for agentic commerce | Zolofy',
  description:
    'A merchant-controlled runtime for AI agents: compile your commerce into a Commerce Contract, resolve buyer intent into exact offers under your pricing and rules, and hand approved E-SKUs to your existing checkout with a preserved Commerce Trace.',
  alternates: {
    canonical: 'https://zolofy.co/opencommerce',
  },
};

export default function OpenCommerceLayout({ children }: { children: React.ReactNode }) {
  return children;
}
