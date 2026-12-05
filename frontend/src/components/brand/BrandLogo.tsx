import React, { useCallback, useRef, useState } from 'react';
import ElectricGlow from './ElectricGlow';

/** Single source of truth for the product name — change it here and every screen follows. */
export const BRAND = {
  name: 'Tablely',
  /** wordmark split: first part plain, second part in the brand gradient */
  wordA: 'Table',
  wordB: 'ly',
  tagline: 'Smart Dining',
  slogan: 'Great food, served at your table',
} as const;

/** The logo artwork (transparent PNG, tight crop, width ≈ 0.73 × height) */
export const BRAND_LOGO_SRC = '/brand/tablely-logo.png';
const LOGO_SMALL_SRC = '/brand/tablely-logo-160.png';
const LOGO_ASPECT = 467 / 640;
/** How much larger than the logo the glow canvas is, so strands and arcs can spill past the edge */
const GLOW_SPREAD = 1.9;

/**
 * The Tablely mark: the location-pin logo (rainbow pin, cloche, table and chairs).
 * With `electric`, living electric strands trace its outline and react to hover and tap
 * (WebGL; falls back to the plain image when WebGL2 is unavailable).
 */
export const BrandMark: React.FC<{
  size?: number;
  className?: string;
  title?: string;
  electric?: boolean;
  /** 'dark' = bright additive light for dark backgrounds; 'light' = inked strands for light ones */
  tone?: 'dark' | 'light';
}> = ({ size = 40, className = '', title, electric = false, tone = 'dark' }) => {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const [glowOk, setGlowOk] = useState(true);
  const handleUnsupported = useCallback(() => setGlowOk(false), []);
  const width = Math.round(size * LOGO_ASPECT);
  // Use the light 160px file for small marks (crisp up to ~80px on 2× screens)
  const src = size <= 80 ? LOGO_SMALL_SRC : BRAND_LOGO_SRC;
  const showGlow = electric && glowOk;
  const glowBox = size * GLOW_SPREAD;

  return (
    <span
      ref={wrapRef}
      className={`relative inline-block shrink-0 align-middle ${className}`}
      style={{ width, height: size }}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <img
        src={src}
        alt=""
        width={width}
        height={size}
        draggable={false}
        className="relative z-[1] block h-full w-full select-none object-contain drop-shadow-[0_4px_10px_rgba(249,115,22,0.3)]"
      />
      {showGlow && (
        <span
          aria-hidden
          className="pointer-events-none absolute"
          style={{ width: glowBox, height: glowBox, left: (width - glowBox) / 2, top: (size - glowBox) / 2, zIndex: 0 }}
        >
          <ElectricGlow
            src={src}
            scale={1 / GLOW_SPREAD}
            eventTarget={wrapRef}
            onUnsupported={handleUnsupported}
            theme={tone}
            color={tone === 'dark' ? '#fff1e0' : '#7c2d12'}
            glowColor={tone === 'dark' ? '#ff7a45' : '#f97316'}
            intensity={tone === 'dark' ? 0.8 : 0.7}
            glow={0.7}
            thickness={size < 36 ? 0.9 : 1.1}
            strands={3}
            bend={0.5}
            crackle={1}
            arcs={0.6}
            flicker={0.5}
            speed={2}
            cursorRadius={size * 0.7}
            style={{ overflow: 'visible' }}
          />
        </span>
      )}
    </span>
  );
};

type Size = 'xs' | 'sm' | 'md' | 'lg';
const SIZES: Record<Size, { mark: number; word: string; tag: string; gap: string }> = {
  // mark = logo height (the pin is taller than it is wide)
  xs: { mark: 30, word: 'text-sm', tag: 'text-[8px]', gap: 'gap-2' },
  sm: { mark: 36, word: 'text-base', tag: 'text-[9px]', gap: 'gap-2.5' },
  md: { mark: 46, word: 'text-lg sm:text-xl', tag: 'text-[9px] sm:text-[10px]', gap: 'gap-2.5 sm:gap-3' },
  lg: { mark: 60, word: 'text-2xl sm:text-3xl', tag: 'text-[10px] sm:text-xs', gap: 'gap-3' },
};

interface BrandLogoProps {
  size?: Size;
  /** 'dark' = on a dark background (white text); 'light' = on a light background */
  tone?: 'dark' | 'light';
  /** Show the tagline under the name. Pass a string to replace it (e.g. "Admin HQ"). */
  tagline?: boolean | string;
  /** Icon only (e.g. collapsed sidebar) */
  markOnly?: boolean;
  className?: string;
  /** Electric outline effect on the mark (default on) */
  electric?: boolean;
}

/** Mark + wordmark lockup. */
const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  tone = 'dark',
  tagline = false,
  markOnly = false,
  className = '',
  electric = true,
}) => {
  const s = SIZES[size];
  if (markOnly)
    return <BrandMark size={s.mark} electric={electric} tone={tone} className={className} title={BRAND.name} />;
  const tagText = typeof tagline === 'string' ? tagline : BRAND.tagline;
  return (
    <span className={`inline-flex items-center ${s.gap} ${className}`}>
      <BrandMark size={s.mark} electric={electric} tone={tone} />
      <span className="flex flex-col leading-none min-w-0">
        <span className={`${s.word} font-black tracking-tight ${tone === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          {BRAND.wordA}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-400 to-orange-500">{BRAND.wordB}</span>
        </span>
        {tagline && (
          <span
            className={`${s.tag} mt-1 font-bold uppercase tracking-[0.22em] ${tone === 'dark' ? 'text-amber-300/80' : 'text-orange-600/80'}`}
          >
            {tagText}
          </span>
        )}
      </span>
    </span>
  );
};

export default BrandLogo;
