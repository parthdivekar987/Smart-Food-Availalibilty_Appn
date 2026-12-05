import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MousePointer2, Hand, ChefHat, UtensilsCrossed, ArrowRight, Armchair } from 'lucide-react';
import DriftWall, { type DriftWallItem } from '../common/DriftWall';
import { guestApi } from '../../api/guestApi';
import { getPhotoUrl } from '../../utils/photoUrl';
import { formatCurrency } from '../../utils/formatCurrency';
import type { MenuItem } from '../../types';

/** Smaller, cheaper image for tiles (Unsplash supports width params; other hosts are untouched) */
export const tileImage = (url: string, width = 480) =>
  url.includes('images.unsplash.com') ? url.replace(/([?&])w=\d+/, `$1w=${width}`) : url;

export const primaryPhoto = (d: MenuItem) => d.photos?.find((p) => p.isPrimary)?.url || d.photos?.[0]?.url;

// One request shared by every showcase on the page (hero wall + chef's picks)
let menuRequest: Promise<MenuItem[]> | null = null;
const loadMenu = () => {
  if (!menuRequest) {
    menuRequest = guestApi
      .getMenuItems({ page: 1, limit: 60 })
      .then((res) => ((res as any).data || []) as MenuItem[])
      .catch((err) => {
        menuRequest = null; // allow a retry on the next mount
        throw err;
      });
  }
  return menuRequest;
};

/** Available dishes that have a photo, chef's picks first. null while loading. */
export const useShowcaseDishes = () => {
  const [dishes, setDishes] = useState<MenuItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadMenu()
      .then((all) => {
        if (cancelled) return;
        setDishes(
          all
            .filter((d) => d.status === 'AVAILABLE' && !!primaryPhoto(d))
            .sort((a, b) => Number(b.isChefRecommended) - Number(a.isChefRecommended))
        );
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);
  return { dishes, failed };
};

type Variant = 'hero' | 'section';

const useWallLayout = (variant: Variant) => {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth));
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const touch = width < 1024;
  if (variant === 'hero') {
    // The hero card is the right half of the page on desktop, full width below lg
    if (width < 640) return { columns: 4, tileWidth: 118, tileHeight: 86, gap: 10, lift: 36, speed: 26, touch };
    if (width < 1024) return { columns: 5, tileWidth: 150, tileHeight: 104, gap: 14, lift: 46, speed: 32, touch };
    return { columns: 5, tileWidth: 170, tileHeight: 118, gap: 16, lift: 56, speed: 36, touch };
  }
  if (width < 640) return { columns: 4, tileWidth: 132, tileHeight: 96, gap: 12, lift: 40, speed: 30, touch };
  if (width < 1024) return { columns: 5, tileWidth: 170, tileHeight: 118, gap: 16, lift: 52, speed: 36, touch };
  return { columns: 6, tileWidth: 210, tileHeight: 140, gap: 18, lift: 64, speed: 40, touch };
};

interface MenuDriftWallProps {
  variant?: Variant;
  /** hero: primary CTA ("Get seated") */
  onGetSeated?: () => void;
  /** hero: secondary CTA ("View tables") */
  onViewTables?: () => void;
  className?: string;
}

/**
 * The real menu as a drifting 3D wall of dish photos. Hover (or tap on phones) to see a
 * dish's name and price; click to open it on the menu page.
 */
const MenuDriftWall: React.FC<MenuDriftWallProps> = ({ variant = 'section', onGetSeated, onViewTables, className = '' }) => {
  const navigate = useNavigate();
  const layout = useWallLayout(variant);
  const { dishes, failed } = useShowcaseDishes();
  const isHero = variant === 'hero';

  const tiles: DriftWallItem[] = useMemo(
    () =>
      (dishes || []).map((d) => ({
        id: d.id,
        image: tileImage(getPhotoUrl(primaryPhoto(d))),
        title: d.name,
        subtitle: [formatCurrency(d.price), d.category?.name].filter(Boolean).join(' · '),
        badge: d.isChefRecommended ? "Chef's pick" : undefined,
      })),
    [dishes]
  );
  const chefPicks = dishes?.filter((d) => d.isChefRecommended).length ?? 0;
  const openDish = (tile: DriftWallItem) => navigate(`/menu?item=${encodeURIComponent(tile.id)}`);

  const frame = isHero
    ? 'h-[380px] sm:h-[440px] lg:h-[560px] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]'
    : 'h-[380px] sm:h-[460px] lg:h-[540px]';

  return (
    <div className={`relative w-full rounded-3xl border border-white/10 bg-[#07080d] overflow-hidden ${frame} ${className}`}>
      {tiles.length > 0 ? (
        <DriftWall
          items={tiles}
          onSelect={openDish}
          ariaLabel="Our menu. Select a dish to open it."
          columns={layout.columns}
          tileWidth={layout.tileWidth}
          tileHeight={layout.tileHeight}
          gap={layout.gap}
          lift={layout.lift}
          speed={layout.speed}
          tilt={16}
          turn={-14}
          perspective={1200}
          depth={120}
          direction="up"
          variance={0.45}
          parallax={0.6}
          fade={0.45}
          dim={0.94}
          style={{ '--dw-overlay-opacity': 0.1, '--dw-saturate': 1.08, '--dw-brightness': 1.08 } as React.CSSProperties}
          radius={14}
          overlayColor="#07080d"
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center px-6">
          {failed || (dishes && !tiles.length) ? (
            <>
              <UtensilsCrossed className="text-amber-400" size={28} />
              <p className="text-gray-300 text-sm font-semibold">The menu gallery couldn't load right now.</p>
              <button
                onClick={() => navigate('/menu')}
                className="px-4 py-2 rounded-xl bg-amber-500 text-black text-xs font-extrabold active:scale-95"
              >
                Open the menu
              </button>
            </>
          ) : (
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-3 w-full max-w-3xl opacity-60" aria-label="Loading menu">
              {Array.from({ length: 15 }).map((_, i) => (
                <div key={i} className="h-16 sm:h-24 rounded-xl bg-white/5 animate-pulse" />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Top chip: live counts */}
      {tiles.length > 0 && (
        <div className="pointer-events-none absolute top-3 left-3 right-3 sm:top-4 sm:left-4 flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-amber-500/30 text-[11px] sm:text-xs font-bold text-amber-200">
            <ChefHat size={13} className="text-amber-400" />
            {tiles.length} dishes · {chefPicks} chef's picks
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-white/10 text-[11px] sm:text-xs font-bold text-gray-200">
            {layout.touch ? <Hand size={13} className="text-amber-400" /> : <MousePointer2 size={13} className="text-amber-400" />}
            {layout.touch ? 'Tap a dish, tap again to open' : 'Hover a dish, click to open'}
          </span>
        </div>
      )}

      {/* Hero: headline + CTAs over the wall. Only the buttons take clicks; the wall stays interactive. */}
      {isHero && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 p-5 sm:p-7 bg-gradient-to-t from-[#07080d]/95 via-[#07080d]/55 to-transparent">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-300/90">Today's menu</p>
          <h3 className="mt-1.5 text-xl sm:text-2xl lg:text-[28px] font-bold text-white leading-tight tracking-tight">
            Fresh from our kitchen
          </h3>
          <p className="mt-1.5 text-sm text-white/70 leading-relaxed max-w-md">
            Every dish here is on the menu right now. Pick one to see the price and details.
          </p>
          {(onGetSeated || onViewTables) && (
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              {onGetSeated && (
                <button
                  onClick={onGetSeated}
                  className="pointer-events-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-neutral-900 text-sm font-semibold hover:bg-amber-50 active:scale-[0.98] transition"
                >
                  Get seated <ArrowRight size={16} />
                </button>
              )}
              {onViewTables && (
                <button
                  onClick={onViewTables}
                  className="pointer-events-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/25 backdrop-blur text-white text-sm font-semibold active:scale-[0.98] transition"
                >
                  <Armchair size={16} /> View tables
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default MenuDriftWall;
