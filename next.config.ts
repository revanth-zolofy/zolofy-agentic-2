import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,

  /**
   * Route moves from the launch journey reorganisation.
   *
   * The Merchant Lab moved from /opencommerce/[merchantSlug] to
   * /app/[merchantSlug] so that /opencommerce can be what it says it is —
   * the public explanation of the runtime — and the merchant area has its
   * own namespace. Anything already linking to the old workspace URL
   * (bookmarks, the walkthrough, seed-script output) keeps working.
   *
   * Deliberately NOT permanent (308): these are weeks old, and a permanent
   * redirect is cached by browsers indefinitely, which makes it expensive
   * to reverse if the naming changes again before launch.
   */
  async redirects() {
    return [
      {
        // Single segment only, so /opencommerce/[slug]/preview — a frozen
        // legacy surface — is untouched by this rule.
        source: '/opencommerce/:merchantSlug',
        destination: '/app/:merchantSlug',
        permanent: false,
      },
    ];
  },
};

export default config;
