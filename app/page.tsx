import Image from 'next/image';
import Link from 'next/link';

import MerchantOnboarding from './opencommerce/_components/onboarding';
import { zolofyFontVars } from './opencommerce/_lib/fonts';

export default function HomePage() {
  return (
    <div className={`zolofy-surface ${zolofyFontVars} min-h-screen bg-white text-zinc-950`}>
      <header className="sticky top-0 z-50 border-b border-zinc-200/80 bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8 lg:px-10">
          <Link href="/" className="flex items-center gap-2.5" aria-label="Zolofy home">
            <Image
              src="/Z_ICON.png"
              alt=""
              width={28}
              height={28}
              priority
              className="rounded-[7px]"
            />
            <span className="text-[15px] font-semibold tracking-[-0.025em]">Zolofy</span>
          </Link>

          <nav className="flex items-center gap-5 text-[13px] text-zinc-600 sm:gap-7" aria-label="Main navigation">
            <a href="#product" className="hidden transition-colors hover:text-zinc-950 sm:inline">Product</a>
            <a href="#open-commerce" className="hidden transition-colors hover:text-zinc-950 md:inline">Open Commerce</a>
            <Link href="/merchant-lab" className="font-medium text-zinc-900 transition-colors hover:text-black">
              Merchant Lab
            </Link>
            <a
              href="https://github.com/zolofy/zolofy-agentic"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden transition-colors hover:text-zinc-950 sm:inline"
            >
              GitHub
            </a>
          </nav>
        </div>
      </header>

      <main>
        <MerchantOnboarding />
      </main>

      <footer className="border-t border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-5 py-8 text-[12px] text-zinc-500 sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-10">
          <span>© 2026 Zolofy. Merchant-approved commerce.</span>
          <span>The agent can sell, but it cannot invent commerce.</span>
        </div>
      </footer>
    </div>
  );
}
