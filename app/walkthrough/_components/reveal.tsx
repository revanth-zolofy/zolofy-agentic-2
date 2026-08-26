'use client';

/* ------------------------------------------------------------------ */
/*  Entrance reveal for the walkthrough.                                */
/*                                                                     */
/*  A small independent copy of the homepage's Reveal rather than a     */
/*  shared import: this pass must not touch homepage files, and the     */
/*  two pages' animations are allowed to drift independently in the     */
/*  future without one edit risking the other.                         */
/*                                                                     */
/*  One IntersectionObserver per element, disconnected on first sight.  */
/*  Content is present in the server-rendered HTML either way — this    */
/*  only moves opacity and 14px of translate, and prefers-reduced-      */
/*  motion resolves it to the finished state in CSS rather than here.   */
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
  readonly delay?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
}) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (node === null) return;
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
      className={`wt-reveal ${className}`}
      data-shown={shown ? 'true' : 'false'}
      style={{ ...style, ...({ '--wt-delay': `${delay}ms` } as CSSProperties) }}
    >
      {children}
    </Tag>
  );
}
