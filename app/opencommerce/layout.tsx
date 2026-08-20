import type { Metadata } from 'next';
import { zolofyFontVars } from './_lib/fonts';

export const metadata: Metadata = {
  title: 'Zolofy — turn buyer intent into merchant-authorized offers',
  description:
    'Your business quotes instead of listing a price. Zolofy connects AI agents to your real rules: import your pricing, review the facts, and let every request resolve to an exact, merchant-authorized offer.',
  alternates: {
    canonical: 'https://zolofy.co/opencommerce',
  },
};

export default function OpenCommerceLayout({ children }: { children: React.ReactNode }) {
  return <div className={`zolofy-surface ${zolofyFontVars}`}>{children}</div>;
}
