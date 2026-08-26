import Image from 'next/image';
import Link from 'next/link';

import { GITHUB_HREF } from '../../_landing/links';

export default function WalkthroughFooter() {
  return (
    <footer className="wt-footer">
      <div className="wt-wrap flex flex-col gap-6 py-9 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <Image src="/Z_ICON.png" alt="" width={18} height={18} className="rounded-[4px] opacity-70" />
          <span className="text-[12.5px] text-[color:var(--wt-text-3)]">&copy; 2026 Zolofy</span>
        </div>

        <nav className="flex flex-wrap items-center gap-x-7 gap-y-2" aria-label="Footer">
          <Link href="/" className="wt-link text-[12.5px]">Overview</Link>
          <Link href="/#architecture" className="wt-link text-[12.5px]">Architecture</Link>
          <Link href="/app/walkthrough-inn" className="wt-link text-[12.5px]">Merchant Lab</Link>
          <a href={GITHUB_HREF} target="_blank" rel="noopener noreferrer" className="wt-link text-[12.5px]">
            GitHub
          </a>
        </nav>

        <p className="text-[12.5px] text-[color:var(--wt-text-4)]">
          The agent can sell. It cannot invent commerce.
        </p>
      </div>
    </footer>
  );
}
