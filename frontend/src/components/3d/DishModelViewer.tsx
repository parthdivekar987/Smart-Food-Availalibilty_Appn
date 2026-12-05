import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { ChevronLeft, ChevronRight, Loader2, Move3d, RotateCcw, UtensilsCrossed, GalleryHorizontal } from 'lucide-react';
import ModelViewer from './ModelViewer';
import type { MenuItem } from '../../types';
import { getPhotoUrl } from '../../utils/photoUrl';
import { formatCurrency } from '../../utils/formatCurrency';
import { BRAND } from '../brand/BrandLogo';

type Mode = 'plate' | 'card';

// ── Textures ────────────────────────────────────────────────────────────────
const loader = new THREE.TextureLoader();
loader.setCrossOrigin('anonymous');

const loadTexture = (url: string) =>
  new Promise<THREE.Texture>((resolve, reject) => {
    loader.load(
      url,
      (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        resolve(t);
      },
      undefined,
      reject
    );
  });

const aspectOf = (t: THREE.Texture) => {
  const img = t.image as { width?: number; height?: number } | undefined;
  return img?.width && img?.height ? img.width / img.height : 1;
};

/** Branded back of the photo card (used when the dish has only one photo) */
const makeCardBack = (item: MenuItem, aspect: number) => {
  const h = 1024;
  const w = Math.round(h * aspect);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#fbbf24');
  grad.addColorStop(0.55, '#f97316');
  grad.addColorStop(1, '#c2410c');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,255,255,0.12)';
  g.beginPath();
  g.arc(w * 0.85, h * 0.12, h * 0.35, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.font = `900 ${Math.round(h * 0.07)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  g.fillText(BRAND.name, w / 2, h * 0.2);
  g.font = `700 ${Math.round(h * 0.03)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  g.fillText(BRAND.tagline.toUpperCase(), w / 2, h * 0.26);
  // wrap dish name
  g.font = `800 ${Math.round(h * 0.075)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const words = item.name.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (g.measureText(test).width > w * 0.84 && line) {
      lines.push(line);
      line = word;
    } else line = test;
  }
  lines.push(line);
  const startY = h * 0.52 - ((lines.length - 1) * h * 0.09) / 2;
  lines.slice(0, 4).forEach((l, i) => g.fillText(l, w / 2, startY + i * h * 0.09));
  g.font = `900 ${Math.round(h * 0.09)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  g.fillText(formatCurrency(item.price), w / 2, h * 0.84);
  if (item.category?.name) {
    g.font = `700 ${Math.round(h * 0.034)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fillText(item.category.name.toUpperCase(), w / 2, h * 0.92);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

/** Square, centred crop of a photo for round surfaces */
const squareCrop = (t: THREE.Texture) => {
  const copy = t.clone();
  copy.needsUpdate = true;
  const a = aspectOf(t);
  if (a > 1) {
    copy.repeat.set(1 / a, 1);
    copy.offset.set((1 - 1 / a) / 2, 0);
  } else if (a < 1) {
    copy.repeat.set(1, a);
    copy.offset.set(0, (1 - a) / 2);
  }
  return copy;
};

// ── Builders ────────────────────────────────────────────────────────────────
/** Glazed ceramic plate with a gold rim and the dish photo wrapped over a soft food mound */
const buildPlate = (photo: THREE.Texture) => {
  const group = new THREE.Group();

  const profile = [
    [0, 0.0],
    [0.68, 0.0],
    [0.78, 0.012],
    [0.9, 0.05],
    [1.0, 0.085],
    [1.035, 0.092],
    [1.05, 0.084],
    [1.03, 0.066],
    [0.92, 0.03],
    [0.8, -0.012],
    [0.62, -0.03],
    [0.6, -0.055],
    [0.52, -0.055],
    [0.5, -0.036],
    [0, -0.036],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const plate = new THREE.Mesh(
    new THREE.LatheGeometry(profile, 128),
    new THREE.MeshPhysicalMaterial({ color: 0xf7f4ee, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide })
  );
  group.add(plate);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(1.036, 0.007, 12, 160),
    new THREE.MeshStandardMaterial({ color: 0xd4a24c, metalness: 1, roughness: 0.25 })
  );
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.093;
  group.add(rim);

  // Food: a flattened dome with the photo projected from above
  const dome = new THREE.SphereGeometry(1, 128, 48, 0, Math.PI * 2, 0, Math.PI / 2);
  const pos = dome.attributes.position;
  const uv = dome.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) * 0.5 + 0.5, 0.5 - pos.getZ(i) * 0.5);
  }
  uv.needsUpdate = true;
  const food = new THREE.Mesh(
    dome,
    new THREE.MeshPhysicalMaterial({ map: squareCrop(photo), roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.4 })
  );
  food.scale.set(0.74, 0.2, 0.74);
  food.position.y = 0.004;
  group.add(food);

  return group;
};

const roundedRect = (w: number, h: number, r: number) => {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
};

/** Face geometry with UVs normalised to 0..1 across the card */
const faceGeometry = (shape: THREE.Shape, w: number, h: number) => {
  const geo = new THREE.ShapeGeometry(shape, 24);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  uv.needsUpdate = true;
  return geo;
};

/** A glossy photo card: real photo on the front, next photo (or a branded card) on the back */
const buildCard = (front: THREE.Texture, back: THREE.Texture) => {
  const aspect = THREE.MathUtils.clamp(aspectOf(front), 0.7, 1.8);
  const h = 2;
  const w = h * aspect;
  const depth = 0.05;
  const shape = roundedRect(w, h, 0.12);
  const group = new THREE.Group();

  const edge = new THREE.Mesh(
    new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 24 }),
    new THREE.MeshStandardMaterial({ color: 0xf5f0e6, roughness: 0.4 })
  );
  edge.position.z = -depth / 2;
  group.add(edge);

  const print = (map: THREE.Texture) =>
    new THREE.MeshPhysicalMaterial({ map, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15 });

  const frontMap = front.clone();
  frontMap.needsUpdate = true;
  const frontFace = new THREE.Mesh(faceGeometry(shape, w, h), print(frontMap));
  frontFace.position.z = depth / 2 + 0.001;
  group.add(frontFace);

  const backFace = new THREE.Mesh(faceGeometry(shape, w, h), print(back));
  backFace.rotation.y = Math.PI;
  backFace.position.z = -depth / 2 - 0.001;
  group.add(backFace);

  return group;
};

const disposeObject = (obj: THREE.Object3D | null) => {
  obj?.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((m) => {
      (m as THREE.MeshStandardMaterial).map?.dispose();
      m.dispose();
    });
  });
};

// ── Component ───────────────────────────────────────────────────────────────
interface DishModelViewerProps {
  item: MenuItem;
  className?: string;
}

/**
 * Real-photo 3D view of a dish: "On the plate" wraps the photo onto a ceramic plate,
 * "Photo card" turns it into a glossy card you can spin (back = next gallery photo).
 */
export default function DishModelViewer({ item, className = '' }: DishModelViewerProps) {
  const photos = useMemo(() => {
    const list = [...(item.photos || [])].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
    return list.map((p) => getPhotoUrl(p.url)).filter(Boolean);
  }, [item.photos]);

  const [mode, setMode] = useState<Mode>('plate');
  const [index, setIndex] = useState(0);
  const [textures, setTextures] = useState<{ front: THREE.Texture; back: THREE.Texture | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [object, setObject] = useState<THREE.Object3D | null>(null);
  const [viewKey, setViewKey] = useState(0);

  useEffect(() => setIndex(0), [item.id]);

  // Load the selected photo (and the next one for the card's back)
  useEffect(() => {
    if (!photos.length) {
      setFailed(true);
      return undefined;
    }
    let cancelled = false;
    setFailed(false);
    setTextures(null);
    const frontUrl = photos[index % photos.length];
    const backUrl = photos.length > 1 ? photos[(index + 1) % photos.length] : null;
    Promise.all([loadTexture(frontUrl), backUrl ? loadTexture(backUrl).catch(() => null) : Promise.resolve(null)])
      .then(([front, back]) => {
        if (cancelled) {
          front.dispose();
          back?.dispose();
          return;
        }
        setTextures({ front, back });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [photos, index]);

  useEffect(
    () => () => {
      textures?.front.dispose();
      textures?.back?.dispose();
    },
    [textures]
  );

  // Build the scene object for the current mode
  useEffect(() => {
    if (!textures) {
      setObject(null);
      return undefined;
    }
    const back = textures.back ?? makeCardBack(item, THREE.MathUtils.clamp(aspectOf(textures.front), 0.7, 1.8));
    const built = mode === 'plate' ? buildPlate(textures.front) : buildCard(textures.front, back);
    setObject(built);
    return () => {
      disposeObject(built);
      if (!textures.back) back.dispose();
    };
  }, [textures, mode, item]);

  const isPlate = mode === 'plate';

  return (
    <div className={`relative w-full h-full overflow-hidden bg-[radial-gradient(ellipse_at_50%_35%,#3a2a1c_0%,#17120e_55%,#0b0908_100%)] ${className}`}>
      {!failed && (
        <ModelViewer
          key={`${mode}-${viewKey}`}
          object={object}
          environment="studio"
          environmentIntensity={1.05}
          exposure={1.08}
          intro="rise"
          autoRotate
          autoRotateSpeed={isPlate ? 0.35 : 0.5}
          autoRotateDelay={2}
          dragRotate
          turntable={!isPlate}
          zoom
          minZoom={0.7}
          maxZoom={2.4}
          hoverTilt={0.15}
          float={isPlate ? 0.25 : 0.35}
          shadow
          shadowOpacity={isPlate ? 0.5 : 0.4}
          fit={isPlate ? 0.86 : 0.78}
          startAngle={isPlate ? -20 : -28}
          tilt={isPlate ? 32 : 6}
          resetOnDoubleClick
          touchAction="none"
        />
      )}

      {/* Loading / fallback */}
      {!object && !failed && (
        <div className="absolute inset-0 flex items-center justify-center text-white/70 gap-2 text-xs font-semibold pointer-events-none">
          <Loader2 size={16} className="animate-spin text-amber-400" /> Preparing 3D view…
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-white/70 gap-2 text-xs font-semibold">
          <UtensilsCrossed size={26} className="text-amber-400" />
          3D view isn't available for this dish
        </div>
      )}

      {/* Hint */}
      <div className="pointer-events-none absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-md border border-white/10 text-[10px] font-bold text-white/85">
        <Move3d size={12} className="text-amber-400" />
        Drag to rotate · pinch to zoom
      </div>

      {/* Mode switch */}
      {!failed && (
        <div className="absolute bottom-3 left-3 z-10 flex items-center gap-1.5">
          <div className="flex p-0.5 rounded-xl bg-black/55 backdrop-blur-md border border-white/10">
            {(['plate', 'card'] as Mode[]).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-colors ${
                  mode === m ? 'bg-amber-500 text-black' : 'text-white/75 hover:text-white'
                }`}
              >
                {m === 'plate' ? 'On the plate' : 'Photo card'}
              </button>
            ))}
          </div>
          <button
            onClick={() => setViewKey((k) => k + 1)}
            aria-label="Reset view"
            title="Reset view (or double-click)"
            className="w-7 h-7 rounded-lg bg-black/55 backdrop-blur-md border border-white/10 text-white/80 hover:text-white flex items-center justify-center"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      )}

      {/* Gallery */}
      {photos.length > 1 && !failed && (
        <div className="absolute top-3 right-14 z-10 flex items-center gap-1 px-1.5 py-1 rounded-full bg-black/55 backdrop-blur-md border border-white/10 text-white">
          <button aria-label="Previous photo" onClick={() => setIndex((i) => (i - 1 + photos.length) % photos.length)} className="p-0.5 hover:text-amber-300">
            <ChevronLeft size={14} />
          </button>
          <GalleryHorizontal size={12} className="text-amber-400" />
          <span className="text-[10px] font-bold tabular-nums">
            {(index % photos.length) + 1}/{photos.length}
          </span>
          <button aria-label="Next photo" onClick={() => setIndex((i) => (i + 1) % photos.length)} className="p-0.5 hover:text-amber-300">
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
