/**
 * Real captures of the product surfaces.
 *
 * These are SCREENSHOTS OF THE RUNNING PRODUCT, never illustrations of it.
 * The page used to show the same surfaces as hand-built arrangements of
 * divs -- a fake state table, a fake event list, a fake topology. Those
 * are gone, and nothing here is allowed to replace them with another one:
 * a slot with no capture renders as an explicitly empty frame that says
 * what belongs in it, which is honest, rather than as a drawing that
 * implies a screenshot.
 *
 * To fill a slot: capture the route below at the stated size, save it to
 * `public/shots/`, and replace that entry's `null` with the file. No other
 * code changes.
 *
 *   vibe             /vibe/<showcase slug>  1280x720  a resolved offer on screen
 *   vibeConversation /vibe/<showcase slug>  1280x720  mid-conversation, before it resolves
 *   merchantLab      /app/<showcase slug>   1280x720  pricing or rules editor open
 *   trace            /q/<session id>        1280x720  the Commerce Trace timeline
 *
 * `vibe` and `vibeConversation` are the same route at DIFFERENT MOMENTS and
 * must not be the same file: the hero shows the answer, the product section
 * shows the surface arriving at it. Shooting one image twice would make the
 * page argue that Vibe Shopping has one screen.
 */

export type Shot = {
  readonly src: string;
  readonly width: number;
  readonly height: number;
  /**
   * Show only part of the capture.
   *
   * A crop of a real screenshot is still a real screenshot: no pixel here
   * is drawn, only framed. It is used for two honest reasons and no others
   * -- to hold sibling frames to a shared shape so a grid of them does not
   * read as ragged, and to point a frame at the half of a wide surface the
   * surrounding copy is actually talking about.
   */
  readonly crop?: {
    /** CSS aspect-ratio for the frame. */
    readonly ratio: string;
    /** Which part of the capture survives the crop. */
    readonly position: string;
  };
};

export type ShotName = 'vibe' | 'vibeConversation' | 'merchantLab' | 'trace';

/** Route plus the moment to catch it at, both shown in the empty frame. */
export const SHOT_ROUTES: Readonly<Record<ShotName, string>> = {
  vibe: '/vibe/[merchant]',
  vibeConversation: '/vibe/[merchant]',
  merchantLab: '/app/[merchant]',
  trace: '/q/[session]',
};

export const SHOT_MOMENTS: Readonly<Record<ShotName, string>> = {
  vibe: 'resolved offer',
  vibeConversation: 'mid-conversation',
  merchantLab: 'pricing rules',
  trace: 'trace timeline',
};

/*  NOTE: `vibe` and `vibeConversation` are currently the SAME FILE, and the
    page only tells them apart by cropping to different halves of it -- the
    resolved offer on the right for the hero, the conversation on the left
    for the product card. That works, and it is honest, but it is a
    stopgap: replacing `vibe-conversation.png` with a genuine capture of the
    surface mid-conversation, before anything has resolved, is strictly
    better and needs no code change beyond dropping the crop. */
export const SHOTS: Readonly<Record<ShotName, Shot | null>> = {
  vibe: {
    src: '/shots/vibe-resolved.png',
    width: 1574,
    height: 1257,
    /* Wider than the capture (1.45 against 1.25), so `cover` scales to the
       frame's width and trims from the bottom. Both panes survive at full
       width, which is what the hero wants, and the frame stays short
       enough that the headline and both buttons keep the fold. */
    crop: { ratio: '16 / 11', position: 'center top' },
  },
  vibeConversation: {
    src: '/shots/vibe-conversation.png',
    width: 1574,
    height: 1257,
    /* Squarer than the capture, so here `cover` scales to the frame's
       HEIGHT and trims from the side instead -- which is the point: anchored
       left, the frame keeps the conversation and drops most of the canvas.
       A 4:3 frame would have been wider than the source and cropped
       vertically like the hero, leaving two near-identical pictures on one
       page. */
    crop: { ratio: '1 / 1', position: 'left top' },
  },
  merchantLab: {
    src: '/shots/merchant-lab.png',
    width: 1140,
    height: 982,
  },
  trace: {
    src: '/shots/commerce-trace.png',
    width: 730,
    height: 767,
    /* Held to its neighbour's shape so the pair sits level. The capture is
       already nearly square, so this costs about 28px off the bottom and
       nothing at the sides, where the timestamps live. */
    crop: { ratio: '1 / 1', position: 'center top' },
  },
};
