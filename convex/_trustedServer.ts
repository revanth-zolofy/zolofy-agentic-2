/* ------------------------------------------------------------------ */
/*  Trusted-server guard for authoritative Convex writes.              */
/*                                                                     */
/*  WHY THIS EXISTS                                                     */
/*                                                                     */
/*  `NEXT_PUBLIC_CONVEX_URL` is public by definition -- it is inlined   */
/*  into the client bundle so the browser can reach Convex at all.      */
/*  That means every PUBLIC Convex function is reachable by anyone who  */
/*  views source, using nothing but the Convex client SDK. For queries  */
/*  that is intended: the catalog is meant to be readable. For writes   */
/*  to authoritative commerce data it is not, and until now nothing     */
/*  stopped it.                                                         */
/*                                                                     */
/*  WHY A SHARED SECRET RATHER THAN `internalMutation`                  */
/*                                                                     */
/*  `internalMutation` is the right tool when the only callers are      */
/*  other Convex functions, and it IS used that way for the ephemeral   */
/*  SKU insert. It cannot be used here: these writes are invoked from   */
/*  Next.js route handlers through `ConvexHttpClient`, which can only   */
/*  address public functions. Convex Auth would be the other answer,    */
/*  but this deployment has no identity provider configured and adding  */
/*  one is a product decision, not a security patch.                    */
/*                                                                     */
/*  So the boundary is a secret that only a server can hold:            */
/*  `CONVEX_ADMIN_KEY`, set in the Convex deployment environment and in */
/*  the Next.js server environment. It is deliberately NOT prefixed     */
/*  `NEXT_PUBLIC_`, so it is never inlined into a bundle and a browser  */
/*  has no way to obtain it.                                            */
/* ------------------------------------------------------------------ */

/** Long enough that guessing is not a strategy. */
const MINIMUM_KEY_LENGTH = 24;

/**
 * Constant-time string comparison.
 *
 * Convex's runtime has no `node:crypto`, so `timingSafeEqual` is not
 * available and this is written out. Length is compared separately and
 * leaks only the length, which is not the secret; every character is then
 * compared with no early exit, so the time taken does not depend on how
 * many leading characters happened to match.
 */
function constantTimeEquals(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

/**
 * Refuse the call unless it carries the server-only administrator key.
 *
 * Fails closed in both directions: an unconfigured deployment refuses
 * every authoritative write rather than defaulting to open, and a
 * configured one refuses anything that cannot present the key.
 */
export function assertTrustedServer(presentedKey: unknown): void {
  const expected = process.env.CONVEX_ADMIN_KEY;

  if (typeof expected !== 'string' || expected.length === 0) {
    throw new Error(
      'CONVEX_ADMIN_KEY is not configured on this Convex deployment. '
      + 'Authoritative catalog writes are refused until it is set.',
    );
  }
  if (expected.length < MINIMUM_KEY_LENGTH) {
    throw new Error(
      `CONVEX_ADMIN_KEY must be at least ${MINIMUM_KEY_LENGTH} characters.`,
    );
  }
  if (typeof presentedKey !== 'string' || !constantTimeEquals(presentedKey, expected)) {
    /* One message for "absent" and for "wrong". Distinguishing them tells
     * an anonymous caller whether they are close to something. */
    throw new Error('Unauthorized: this operation requires trusted server authorization.');
  }
}
