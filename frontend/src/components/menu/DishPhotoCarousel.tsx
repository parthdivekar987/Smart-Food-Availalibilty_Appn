import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getPhotoUrl } from '../../utils/photoUrl';

type Photo = { id?: string; url: string; isPrimary?: boolean };

interface DishPhotoCarouselProps {
  photos?: Photo[];
  alt: string;
  /** Greys the photos out (sold out / unavailable) */
  dimmed?: boolean;
  /** Time each slide stays on screen */
  intervalMs?: number;
  className?: string;
}

type Slide = { key: string; url: string; label?: string; origin: string; zoom: number };

/**
 * Auto-playing photo carousel for a dish: every gallery photo (primary first), crossfading
 * with a slow zoom. Swipe, arrows, dots and keyboard work; autoplay pauses while the guest
 * interacts and when the tab is hidden.
 *
 * Dishes with a single photo get "detail" framings of that same photo (full plate, then
 * close-ups) so the header still feels alive. Upload more photos in Admin > Menu to show
 * real angles.
 */
export default function DishPhotoCarousel({ photos = [], alt, dimmed = false, intervalMs = 3500, className = '' }: DishPhotoCarouselProps) {
  const slides = useMemo<Slide[]>(() => {
    const sorted = [...photos].filter((p) => p?.url).sort((a, b) => Number(!!b.isPrimary) - Number(!!a.isPrimary));
    if (sorted.length > 1) {
      return sorted.map((p, i) => ({ key: p.id || `${i}`, url: getPhotoUrl(p.url), origin: i % 2 ? '70% 40%' : '30% 60%', zoom: 1.08 }));
    }
    if (sorted.length === 1) {
      const url = getPhotoUrl(sorted[0].url);
      return [
        { key: 'full', url, origin: '50% 50%', zoom: 1.06 },
        { key: 'close-a', url, label: 'Close-up', origin: '35% 55%', zoom: 1.55 },
        { key: 'close-b', url, label: 'Close-up', origin: '68% 42%', zoom: 1.5 },
      ];
    }
    return [];
  }, [photos]);

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const reducedMotion = useMemo(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);
  const resumeTimer = useRef<ReturnType<typeof setTimeout>>();
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const count = slides.length;

  // New dish (e.g. a related item was opened): start from its main photo
  useEffect(() => setIndex(0), [slides]);

  const go = useCallback((next: number) => setIndex(((next % count) + count) % count), [count]);

  /** Pause autoplay briefly after the guest takes control */
  const interact = useCallback(() => {
    setPaused(true);
    clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setPaused(false), 6000);
  }, []);
  useEffect(() => () => clearTimeout(resumeTimer.current), []);

  useEffect(() => {
    if (count < 2 || paused || reducedMotion) return undefined;
    const id = setInterval(() => {
      if (!document.hidden) setIndex((i) => (i + 1) % count);
    }, intervalMs);
    return () => clearInterval(id);
  }, [count, paused, reducedMotion, intervalMs]);

  if (count === 0) {
    return <div className={`w-full h-full flex items-center justify-center text-gray-400 text-sm ${className}`}>No photo yet</div>;
  }

  const onPointerDown = (e: React.PointerEvent) => {
    swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || start.id !== e.pointerId || count < 2) return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - start.y)) {
      interact();
      go(index + (dx < 0 ? 1 : -1));
    }
  };

  const current = slides[index];

  return (
    <div
      className={`relative w-full h-full overflow-hidden select-none touch-pan-y ${className}`}
      role="region"
      aria-roledescription="carousel"
      aria-label={`${alt} photos`}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') { interact(); go(index + 1); }
        if (e.key === 'ArrowLeft') { interact(); go(index - 1); }
      }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (swipe.current = null)}
    >
      {slides.map((s, i) => {
        const active = i === index;
        return (
          <div
            key={s.key}
            aria-hidden={!active}
            className="absolute inset-0 transition-opacity duration-700 ease-out"
            style={{ opacity: active ? 1 : 0 }}
          >
            {broken[s.url] ? (
              <div className="w-full h-full flex items-center justify-center bg-gray-800 text-gray-400 text-sm">Photo unavailable</div>
            ) : (
              <img
                src={s.url}
                alt={active ? alt : ''}
                draggable={false}
                loading={i === 0 ? 'eager' : 'lazy'}
                onError={() => setBroken((b) => ({ ...b, [s.url]: true }))}
                className={`w-full h-full object-cover ${dimmed ? 'grayscale opacity-80' : ''}`}
                style={{
                  transformOrigin: s.origin,
                  // Slow zoom while visible; settles back while hidden so the next pass starts fresh
                  transform: `scale(${active && !reducedMotion ? s.zoom : s.zoom > 1.2 ? s.zoom - 0.12 : 1})`,
                  transition: `transform ${active ? intervalMs + 1200 : 700}ms ease-out`,
                }}
              />
            )}
          </div>
        );
      })}

      {/* Soft bottom fade so dots and badges stay readable */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/45 to-transparent" />

      {current.label && (
        <span className="pointer-events-none absolute top-3 left-3 px-2 py-0.5 rounded-full bg-black/50 backdrop-blur text-[10px] font-bold uppercase tracking-wider text-white/90">
          {current.label}
        </span>
      )}

      {count > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous photo"
            onClick={(e) => { e.stopPropagation(); interact(); go(index - 1); }}
            className="absolute left-2 top-1/2 -translate-y-1/2 z-10 p-1.5 rounded-full bg-black/40 text-white backdrop-blur hover:bg-black/60 active:scale-90 transition"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            aria-label="Next photo"
            onClick={(e) => { e.stopPropagation(); interact(); go(index + 1); }}
            className="absolute right-2 top-1/2 -translate-y-1/2 z-10 p-1.5 rounded-full bg-black/40 text-white backdrop-blur hover:bg-black/60 active:scale-90 transition"
          >
            <ChevronRight size={18} />
          </button>

          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1.5">
            {slides.map((s, i) => (
              <button
                key={s.key}
                type="button"
                aria-label={`Photo ${i + 1} of ${count}`}
                aria-current={i === index}
                onClick={(e) => { e.stopPropagation(); interact(); go(i); }}
                className="relative h-1.5 rounded-full bg-white/40 overflow-hidden transition-all duration-300"
                style={{ width: i === index ? 22 : 6 }}
              >
                {/* Progress fill shows when the next photo will appear */}
                {i === index && (
                  <span
                    key={`${index}-${paused}`}
                    className="absolute inset-y-0 left-0 bg-white rounded-full"
                    style={{
                      width: paused || reducedMotion ? '100%' : undefined,
                      animation: paused || reducedMotion ? undefined : `dish-carousel-progress ${intervalMs}ms linear forwards`,
                    }}
                  />
                )}
              </button>
            ))}
          </div>
          <style>{`@keyframes dish-carousel-progress { from { width: 0% } to { width: 100% } }`}</style>
        </>
      )}
    </div>
  );
}
