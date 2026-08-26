import Image from 'next/image';

import { SHOT_MOMENTS, SHOT_ROUTES, SHOTS, type ShotName } from './shots';

/**
 * A frame around a capture of the running product.
 *
 * Two states, and the empty one is deliberate rather than a defect. A
 * marketing page that draws its own product is making a claim it has not
 * earned; an empty frame naming the route it wants is simply an asset that
 * has not been taken yet. The difference matters here more than most
 * places, because the thing being sold is that the numbers on screen are
 * real.
 */
export default function ProductShot({
  name, alt, priority = false,
}: {
  readonly name: ShotName;
  readonly alt: string;
  readonly priority?: boolean;
}) {
  const shot = SHOTS[name];

  if (shot === null) {
    return (
      <div className="zl-shot zl-shot--empty">
        <span className="zl-mono zl-shot__route">{SHOT_ROUTES[name]}</span>
        <span className="zl-shot__note">{SHOT_MOMENTS[name]}</span>
      </div>
    );
  }

  return (
    <div
      className={`zl-shot${shot.crop === undefined ? '' : ' zl-shot--crop'}`}
      style={shot.crop === undefined ? undefined : {
        ['--zl-shot-ratio' as string]: shot.crop.ratio,
        ['--zl-shot-pos' as string]: shot.crop.position,
      }}
    >
      <Image
        src={shot.src}
        alt={alt}
        width={shot.width}
        height={shot.height}
        priority={priority}
        sizes="(max-width: 1024px) 100vw, 620px"
      />
    </div>
  );
}
