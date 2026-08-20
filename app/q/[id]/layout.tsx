import type { Metadata } from 'next';
import { zolofyFontVars } from '../../opencommerce/_lib/fonts';

export const metadata: Metadata = {
  title: 'Your offer',
  robots: { index: false },
};

export default function QuoteLayout({ children }: { children: React.ReactNode }) {
  return <div className={`zolofy-surface ${zolofyFontVars}`}>{children}</div>;
}
