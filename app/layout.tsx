import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

/**
 * Site-wide metadata, and the FALLBACK for every route that does not
 * declare its own.
 *
 * That fallback is the reason this block matters more than it looks: the
 * homepage overrides `title` and `description` in `app/page.tsx`, so a
 * stale value here stays invisible on `/` while still being served on
 * every route without a metadata block of its own. Positioning is stated
 * once, here, and page-specific titles override it deliberately rather
 * than by accident.
 *
 * Product surfaces (Merchant Lab, OpenCommerce, the walkthrough, the buyer
 * offer page) keep their own more precise descriptions. This is the
 * company statement, not a template to paste over them.
 */
const TITLE = 'Zolofy — commerce infrastructure for the agentic era';
const DESCRIPTION =
  'Merchants define pricing, options and constraints. Zolofy resolves buyer requests into '
  + 'offers their business can stand behind.';

export const metadata: Metadata = {
  /* Absolute URLs for social cards are resolved against this. */
  metadataBase: new URL('https://www.zolofy.co'),
  title: TITLE,
  description: DESCRIPTION,
  icons: { icon: '/Z_ICON.png' },
  /* Text-only on purpose: there is no 1200x630 card artwork in the repo
   * yet, and pointing `images` at the square app icon would ship a worse
   * unfurl than shipping none. Add the artwork, then add `images` here. */
  openGraph: {
    type: 'website',
    siteName: 'Zolofy',
    url: 'https://www.zolofy.co',
    title: TITLE,
    description: DESCRIPTION,
  },
  twitter: {
    card: 'summary',
    title: TITLE,
    description: DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={inter.variable}>
      <body
        className="antialiased"
        style={{
          fontFamily: 'var(--font-inter), -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
          background: '#F2F2F7',
          color: '#000000',
        }}
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
