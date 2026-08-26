import type { Metadata } from 'next';

import './_landing/landing.css';
import SiteFooter from './_landing/footer';
import Hero from './_landing/hero';
import SiteNav from './_landing/nav';
import Architecture from './_landing/sections/architecture';
import FinalCta from './_landing/sections/final-cta';
import Product from './_landing/sections/product';
import WhatZolofyDoes from './_landing/sections/what-zolofy-does';
import { zolofyFontVars } from './opencommerce/_lib/fonts';

export const metadata: Metadata = {
  title: 'Zolofy — commerce infrastructure for the agentic era',
  description:
    'Merchants define pricing, options and constraints. Zolofy resolves buyer requests into '
    + 'offers their business can stand behind.',
};

/**
 * The public site.
 *
 * One idea per section, stated once: what Zolofy is, what it does, what
 * you work with, what it is made of, and where to start. The page used to
 * make the same argument in five places under five headings; the reader
 * had to notice they were the same argument, which is work the page should
 * have done itself.
 *
 * Everything on it is either a fact about the implementation or a picture
 * of the running product. There is no section that exists to restate a
 * principle, and no claim here about protocols the repository does not
 * contain.
 */
export default function HomePage() {
  return (
    <div className={`zl ${zolofyFontVars} min-h-screen`}>
      <SiteNav />
      <main>
        <Hero />
        <WhatZolofyDoes />
        <Product />
        <Architecture />
        <FinalCta />
      </main>
      <SiteFooter />
    </div>
  );
}
