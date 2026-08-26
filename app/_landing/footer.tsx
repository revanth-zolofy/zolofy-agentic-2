import Image from 'next/image';
import Link from 'next/link';

import {
  BUILD_HREF,
  BUILD_LABEL,
  EXPERIENCE_VIBE_HREF,
  EXPERIENCE_VIBE_LABEL,
  GITHUB_HREF,
} from './links';

export default function SiteFooter() {
  return (
    <footer className="border-t border-[color:var(--z-line)]">
      <div className="zl-wrap flex flex-col gap-6 py-9 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <Image src="/Z_ICON.png" alt="" width={18} height={18} className="rounded-[4px] opacity-70" />
          <span className="text-[12.5px] text-[color:var(--z-text-3)]">
            &copy; 2026 Zolofy
          </span>
        </div>

        <nav className="flex flex-wrap items-center gap-x-7 gap-y-2" aria-label="Footer">
          <a href="#product" className="zl-link text-[12.5px]">Product</a>
          <a href="#architecture" className="zl-link text-[12.5px]">Architecture</a>
          {EXPERIENCE_VIBE_HREF !== null && (
            <Link href={EXPERIENCE_VIBE_HREF} className="zl-link text-[12.5px]">
              {EXPERIENCE_VIBE_LABEL}
            </Link>
          )}
          <Link href={BUILD_HREF} className="zl-link text-[12.5px]">{BUILD_LABEL}</Link>
          <a
            href={GITHUB_HREF}
            target="_blank"
            rel="noopener noreferrer"
            className="zl-link text-[12.5px]"
          >
            GitHub
          </a>
        </nav>

      </div>
    </footer>
  );
}
