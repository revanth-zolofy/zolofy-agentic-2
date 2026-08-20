/* ------------------------------------------------------------------ */
/*  Scoped typography for the Zolofy commerce-resolution surfaces:     */
/*  /opencommerce, /c/[slug], /q/[id].                                 */
/*                                                                     */
/*  Deliberately NOT applied at the root layout — the rest of the app  */
/*  (the consumer chat assistant at "/") keeps its own Inter stack.    */
/*  Geist Sans for UI and prose; Geist Mono for money, ids and the     */
/*  "how this was calculated" line-item math, so numbers always align. */
/* ------------------------------------------------------------------ */

import { Geist, Geist_Mono } from 'next/font/google';

export const geistSans = Geist({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-zolofy-sans',
});

export const geistMono = Geist_Mono({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-zolofy-mono',
});

/** Apply to a top-level wrapper in each surface's layout.tsx. */
export const zolofyFontVars = `${geistSans.variable} ${geistMono.variable}`;
