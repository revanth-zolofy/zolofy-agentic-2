import { zolofyFontVars } from '../../opencommerce/_lib/fonts';

export default function CommerceLinkLayout({ children }: { children: React.ReactNode }) {
  return <div className={`zolofy-surface ${zolofyFontVars}`}>{children}</div>;
}
