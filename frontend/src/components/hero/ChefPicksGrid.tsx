import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { ChefHat, Clock, ArrowRight } from 'lucide-react';
import { useShowcaseDishes, primaryPhoto, tileImage } from './MenuDriftWall';
import { useScrollReveal } from '../../hooks/useScrollReveal';
import { getPhotoUrl } from '../../utils/photoUrl';
import { formatCurrency } from '../../utils/formatCurrency';

/** Real chef's-pick dishes as cards that spring into view while scrolling. */
const ChefPicksGrid: React.FC<{ limit?: number }> = ({ limit = 6 }) => {
  const { dishes, failed } = useShowcaseDishes();
  const gridRef = useRef<HTMLDivElement>(null);
  useScrollReveal(gridRef);

  const picks = (dishes || []).filter((d) => d.isChefRecommended).slice(0, limit);

  if (failed) return null;

  return (
    <div ref={gridRef} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
      {!dishes &&
        Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-72 rounded-3xl bg-white/5 animate-pulse" />)}
      {picks.map((d) => (
        <Link
          key={d.id}
          to={`/menu?item=${encodeURIComponent(d.id)}`}
          data-reveal=""
          className="group rounded-3xl bg-[#12151f]/90 border border-white/10 hover:border-amber-500/40 overflow-hidden flex flex-col"
        >
          <div className="relative h-44 sm:h-48 overflow-hidden bg-black/40">
            <img
              src={tileImage(getPhotoUrl(primaryPhoto(d)), 640)}
              alt={d.name}
              loading="lazy"
              className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
            <span className="absolute top-3 left-3 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/70 backdrop-blur-md text-[10px] font-black text-amber-300 border border-amber-500/30">
              <ChefHat size={11} /> Chef's pick
            </span>
          </div>
          <div className="p-4 sm:p-5 flex flex-col flex-1">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">{d.category?.name}</p>
            <h3 className="mt-0.5 text-base sm:text-lg font-black text-white leading-snug">{d.name}</h3>
            {d.description && <p className="text-gray-400 text-xs mt-1 leading-relaxed line-clamp-2">{d.description}</p>}
            <div className="mt-auto pt-3.5 flex items-center justify-between border-t border-white/10">
              <span className="text-sm sm:text-base font-black text-amber-400">{formatCurrency(d.price)}</span>
              <span className="inline-flex items-center gap-3 text-xs font-bold text-gray-400">
                {d.prepTime ? (
                  <span className="inline-flex items-center gap-1">
                    <Clock size={12} /> {d.prepTime} min
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1 text-amber-300 group-hover:text-amber-200">
                  View <ArrowRight size={12} />
                </span>
              </span>
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
};

export default ChefPicksGrid;
