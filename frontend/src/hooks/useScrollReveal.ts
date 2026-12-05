import { useEffect, type RefObject } from 'react';
import './scrollReveal.css';

/**
 * Spring "pop into view" for rows in a normally scrolling page (the AnimatedList effect from
 * React Bits, re-done for page scroll so it works with infinite loading and doesn't need an
 * inner scroll box).
 *
 * Mark rows with `data-reveal` inside the element `rootRef` points to. Each row is:
 *   - hidden just below/above the viewport edge it is on ("below" / "above")
 *   - popped in with a spring when at least ~35% of it is visible ("in"), staggered when several
 *     arrive together (first paint, a new page of results, a filter change)
 *   - hidden again once it leaves, so scrolling back re-plays it (set `once` to keep rows shown)
 * Rows added later (infinite scroll) are picked up automatically. Reduced motion → plain fade.
 */
export function useScrollReveal(
  rootRef: RefObject<HTMLElement | null>,
  { stagger = 0.05, maxStaggered = 8, once = false }: { stagger?: number; maxStaggered?: number; once?: boolean } = {}
) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) root.setAttribute('data-reveal-reduced', '');

    const rows = () => Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));

    if (typeof IntersectionObserver === 'undefined') {
      rows().forEach((el) => el.setAttribute('data-reveal', 'in'));
      return undefined;
    }

    const observed = new WeakSet<Element>();

    const io = new IntersectionObserver(
      (entries) => {
        let order = 0;
        // Reveal top-to-bottom so the stagger reads naturally
        entries
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
          .forEach((entry) => {
            const el = entry.target as HTMLElement;
            const visible = entry.isIntersecting && entry.intersectionRatio >= 0.35;
            if (visible) {
              if (el.dataset.reveal === 'in') return;
              const delay = entries.length > 1 && order < maxStaggered ? order++ * stagger : 0;
              el.style.transitionDelay = delay ? `${delay}s` : '';
              el.dataset.reveal = 'in';
              if (once) io.unobserve(el);
              return;
            }
            if (entry.isIntersecting) return; // partly visible: keep its current state
            const viewportMid = (entry.rootBounds?.height ?? window.innerHeight) / 2;
            el.style.transitionDelay = '';
            el.dataset.reveal = entry.boundingClientRect.top < viewportMid ? 'above' : 'below';
          });
      },
      { threshold: [0, 0.35], rootMargin: '0px 0px -4% 0px' }
    );

    const watch = () => {
      rows().forEach((el) => {
        if (observed.has(el)) return;
        observed.add(el);
        io.observe(el);
      });
    };
    watch();

    // New rows from infinite scroll / filters
    const mo = new MutationObserver(watch);
    mo.observe(root, { childList: true, subtree: true });

    return () => {
      mo.disconnect();
      io.disconnect();
    };
  }, [rootRef, stagger, maxStaggered, once]);
}
