'use client';

/* ------------------------------------------------------------------ */
/*  Entrance reveal.                                                   */
/*                                                                     */
/*  One IntersectionObserver per element, disconnected on first sight, */
/*  so nothing keeps observing after it has been shown. Content is     */
/*  present in the server-rendered HTML either way; this only moves    */
/*  opacity and 14px of translate, and prefers-reduced-motion resolves */
/*  it to the finished state in CSS rather than here.                  */
/* ------------------------------------------------------------------ */

import { useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from 'react';

export default function Reveal({
  children,
  as: Tag = 'div',
  delay = 0,
  className = '',
  style,
}: {
  readonly children: ReactNode;
  readonly as?: ElementType;
  /** Stagger, in ms. Kept small — this is entrance, not choreography. */
  readonly delay?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
}) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (node === null) return;

    // Anything already in view on load should not wait for a scroll event.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setShown(true);
            observer.disconnect();
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.06 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      className={`zl-reveal ${className}`}
      data-shown={shown ? 'true' : 'false'}
      style={{ ...style, ...({ '--zl-delay': `${delay}ms` } as CSSProperties) }}
    >
      {children}
    </Tag>
  );
}
