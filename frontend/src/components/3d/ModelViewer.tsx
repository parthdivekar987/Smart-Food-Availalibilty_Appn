/**
 * ModelViewer — interactive 3D product viewer (behaviour ported from React Bits' ModelViewer, MIT).
 *
 * Written on plain three.js (already a dependency) instead of @react-three/fiber + drei:
 * fiber v9 needs React 19, and drei's environment presets download HDRs from a CDN at runtime.
 * Lighting here uses three's built-in RoomEnvironment, so it works offline.
 *
 * Show either a model file (`url`: .glb / .gltf) or a ready-made `object` (e.g. a dish built
 * from its photo). Drag to rotate with momentum, pinch or Ctrl/Cmd+scroll to zoom, hover tilt,
 * float, contact shadow, intro animation, idle auto-rotate, double-click to reset. Renders only
 * while something is moving and pauses when off-screen.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const FOV = 30;
const INTRO_SECONDS = 1.3;
const DRAG_SPEED = 0.0065;
const PITCH_LIMIT = (65 * Math.PI) / 180;
const toRadians = (d: number) => (d * Math.PI) / 180;

export interface ModelViewerProps {
  url?: string;
  object?: THREE.Object3D | null;
  width?: number | string;
  height?: number | string;
  environment?: 'studio' | 'none';
  environmentIntensity?: number;
  exposure?: number;
  intro?: 'rise' | 'spin' | 'fade' | 'none';
  autoRotate?: boolean;
  autoRotateSpeed?: number;
  autoRotateDelay?: number;
  dragRotate?: boolean;
  turntable?: boolean;
  zoom?: boolean;
  minZoom?: number;
  maxZoom?: number;
  hoverTilt?: number;
  float?: number;
  shadow?: boolean;
  shadowOpacity?: number;
  fit?: number;
  offsetX?: number;
  offsetY?: number;
  startAngle?: number;
  tilt?: number;
  resetOnDoubleClick?: boolean;
  /** CSS touch-action on the canvas. 'none' lets one-finger drags rotate freely (good in modals). */
  touchAction?: CSSProperties['touchAction'];
  onModelLoaded?: () => void;
  onError?: (err: unknown) => void;
  className?: string;
  style?: CSSProperties;
}

interface Bounds {
  scale: number;
  center: THREE.Vector3;
  radius: number;
  floor: number;
}

const measure = (object: THREE.Object3D): Bounds => {
  const box = new THREE.Box3().setFromObject(object);
  const extent = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = 2 / Math.max(extent.x, extent.y, extent.z, 0.0001);
  return { scale, center, radius: (extent.length() / 2) * scale, floor: (extent.y / 2) * scale };
};

/** Soft radial "contact shadow" texture (no extra render pass needed) */
const makeShadowTexture = () => {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.45, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

const ModelViewer = (props: ModelViewerProps) => {
  const {
    url,
    object,
    width = '100%',
    height = '100%',
    dragRotate = true,
    touchAction = 'pan-y',
    className = '',
    style,
  } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<{
    setObject: (o: THREE.Object3D | null) => void;
    applySettings: () => void;
    invalidate: () => void;
  } | null>(null);
  const [ready, setReady] = useState(false);
  const [loadedFromUrl, setLoadedFromUrl] = useState<THREE.Object3D | null>(null);

  // Latest props, read every frame
  const settingsRef = useRef(props);
  settingsRef.current = props;

  // ── Engine (once) ──────────────────────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 100);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.6);
    keyLight.position.set(3, 5, 4);
    scene.add(keyLight);

    const place = new THREE.Group();
    const floatG = new THREE.Group();
    const tiltG = new THREE.Group();
    const spinG = new THREE.Group();
    const fitG = new THREE.Group();
    spinG.add(fitG);
    tiltG.add(spinG);
    floatG.add(tiltG);
    place.add(floatG);
    scene.add(place);

    const shadowTex = makeShadowTexture();
    const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.45 });
    const shadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    place.add(shadowMesh);

    let bounds: Bounds = { scale: 1, center: new THREE.Vector3(), radius: 1, floor: 1 };
    let current: THREE.Object3D | null = null;
    let visible = true;
    let raf = 0;
    let lastTime = 0;

    const s0 = settingsRef.current;
    const motion = {
      yaw: toRadians(s0.startAngle ?? -30),
      pitch: toRadians(s0.tilt ?? 10),
      yawVelocity: 0,
      pitchVelocity: 0,
      zoom: 1,
      zoomGoal: 1,
      tiltX: 0,
      tiltY: 0,
      tiltGoalX: 0,
      tiltGoalY: 0,
      spinSpeed: 0,
      idle: 0,
      dragging: false,
      intro: 1,
      clock: 0,
      reset: null as null | { yaw: number; pitch: number },
    };

    const settings = () => {
      const p = settingsRef.current;
      const minZoom = p.minZoom ?? 0.7;
      const maxZoom = p.maxZoom ?? 2;
      return {
        environment: p.environment ?? 'studio',
        environmentIntensity: p.environmentIntensity ?? 1,
        exposure: p.exposure ?? 1,
        intro: p.intro ?? 'rise',
        autoRotate: p.autoRotate ?? true,
        autoRotateSpeed: p.autoRotateSpeed ?? 0.4,
        autoRotateDelay: Math.max(0, p.autoRotateDelay ?? 2),
        dragRotate: p.dragRotate ?? true,
        turntable: p.turntable ?? false,
        zoom: p.zoom ?? true,
        minZoom: Math.min(minZoom, maxZoom),
        maxZoom: Math.max(minZoom, maxZoom),
        hoverTilt: Math.max(0, p.hoverTilt ?? 0.15),
        float: Math.max(0, p.float ?? 0.3),
        shadow: p.shadow ?? true,
        shadowOpacity: p.shadowOpacity ?? 0.45,
        fit: p.fit ?? 0.8,
        offsetX: p.offsetX ?? 0,
        offsetY: p.offsetY ?? 0,
        startAngle: p.startAngle ?? -30,
        tilt: p.tilt ?? 10,
        resetOnDoubleClick: p.resetOnDoubleClick ?? true,
        reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
      };
    };

    const invalidate = () => {
      if (!raf) {
        lastTime = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };

    const applySettings = () => {
      const s = settings();
      renderer.toneMappingExposure = s.exposure;
      scene.environment = s.environment === 'none' ? null : envTexture;
      scene.environmentIntensity = s.environmentIntensity;
      shadowMesh.visible = s.shadow && !!current;
      shadowMat.opacity = s.shadowOpacity;
      invalidate();
    };

    const setObject = (next: THREE.Object3D | null) => {
      if (current) fitG.remove(current);
      current = next;
      if (next) {
        bounds = measure(next);
        fitG.scale.setScalar(bounds.scale);
        fitG.position.set(-bounds.center.x * bounds.scale, -bounds.center.y * bounds.scale, -bounds.center.z * bounds.scale);
        fitG.add(next);
        shadowMesh.position.y = -bounds.floor - 0.06;
        shadowMesh.scale.setScalar(bounds.radius * 2.4);
        const s = settings();
        motion.intro = s.intro === 'none' || s.reducedMotion ? 1 : 0;
        motion.zoom = motion.zoomGoal = 1;
        motion.yaw = toRadians(s.startAngle);
        motion.pitch = toRadians(s.tilt);
        motion.yawVelocity = motion.pitchVelocity = 0;
        motion.idle = 0;
      }
      applySettings();
    };

    const resize = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      invalidate();
    };

    function frame(now: number) {
      raf = 0;
      const s = settings();
      const m = motion;
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      m.clock += dt;
      m.idle += dt;
      const reduce = s.reducedMotion;

      if (m.intro < 1) m.intro = reduce ? 1 : Math.min(1, m.intro + dt / INTRO_SECONDS);
      const eased = 1 - Math.pow(1 - m.intro, 3);

      if (m.reset) {
        m.yaw += (m.reset.yaw - m.yaw) * (1 - Math.exp(-dt * 7));
        m.pitch += (m.reset.pitch - m.pitch) * (1 - Math.exp(-dt * 7));
        if (Math.abs(m.reset.yaw - m.yaw) < 0.001 && Math.abs(m.reset.pitch - m.pitch) < 0.001) m.reset = null;
      } else if (!m.dragging) {
        const decay = Math.exp(-dt * 4.5);
        m.yaw += m.yawVelocity * dt;
        m.pitch = THREE.MathUtils.clamp(m.pitch + m.pitchVelocity * dt, -PITCH_LIMIT, PITCH_LIMIT);
        m.yawVelocity *= decay;
        m.pitchVelocity *= decay;
        if (s.turntable) m.pitch += (toRadians(s.tilt) - m.pitch) * (1 - Math.exp(-dt * 4));
      }

      const spinning = s.autoRotate && !reduce && !m.dragging && m.idle > s.autoRotateDelay;
      m.spinSpeed += ((spinning ? s.autoRotateSpeed : 0) - m.spinSpeed) * (1 - Math.exp(-dt * 2));
      m.yaw += m.spinSpeed * dt;
      m.zoom += (m.zoomGoal - m.zoom) * (1 - Math.exp(-dt * 8));
      m.tiltX += (m.tiltGoalX - m.tiltX) * (1 - Math.exp(-dt * 6));
      m.tiltY += (m.tiltGoalY - m.tiltY) * (1 - Math.exp(-dt * 6));

      const aspect = camera.aspect;
      const halfView = Math.tan(toRadians(FOV) / 2);
      const fitDistance = bounds.radius / (Math.max(s.fit, 0.05) * halfView * Math.min(1, aspect));
      const distance = fitDistance / m.zoom;
      camera.position.set(0, 0, distance);
      camera.near = distance / 50;
      camera.far = distance * 50;
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();

      const halfHeight = fitDistance * halfView;
      place.position.set(s.offsetX * halfHeight * aspect, s.offsetY * halfHeight, 0);

      const rise = s.intro === 'rise' ? (1 - eased) * -0.45 : 0;
      const grow = s.intro === 'rise' ? 0.9 + 0.1 * eased : 1;
      const twist = s.intro === 'spin' ? (1 - eased) * -Math.PI * 1.2 : s.intro === 'rise' ? (1 - eased) * -0.5 : 0;
      const bob = reduce ? 0 : Math.sin(m.clock * 1.3) * s.float * 0.06;
      floatG.position.y = rise + bob;
      floatG.scale.setScalar(grow);
      tiltG.rotation.set(m.tiltX, m.tiltY, 0);
      spinG.rotation.set(m.pitch, m.yaw + twist, 0, 'YXZ');
      // fade-in for every intro style
      canvas.style.opacity = String(s.intro === 'none' ? 1 : Math.min(1, 0.15 + eased));

      renderer.render(scene, camera);

      const settling =
        m.intro < 1 ||
        m.dragging ||
        !!m.reset ||
        Math.abs(m.yawVelocity) + Math.abs(m.pitchVelocity) > 0.0005 ||
        Math.abs(m.zoomGoal - m.zoom) > 0.0005 ||
        Math.abs(m.tiltGoalX - m.tiltX) + Math.abs(m.tiltGoalY - m.tiltY) > 0.0005 ||
        m.spinSpeed > 0.0005 ||
        (s.autoRotate && !reduce) ||
        (s.float > 0 && !reduce);
      if (settling && visible && current) invalidate();
    }

    // ── Input ────────────────────────────────────────────────────────────────
    const pointers = new Map<number, { x: number; y: number; t: number }>();
    let pinchStart = 0;
    let zoomStart = 1;

    const onDown = (e: PointerEvent) => {
      const s = settings();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp });
      if (pointers.size === 2 && s.zoom) {
        const [a, b] = [...pointers.values()];
        pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
        zoomStart = motion.zoomGoal;
        motion.dragging = false;
      } else if (pointers.size === 1 && s.dragRotate && (e.pointerType !== 'mouse' || e.button === 0)) {
        motion.dragging = true;
        motion.yawVelocity = 0;
        motion.pitchVelocity = 0;
        canvas.setPointerCapture?.(e.pointerId);
        canvas.style.cursor = 'grabbing';
      }
      motion.idle = 0;
      invalidate();
    };

    const onMove = (e: PointerEvent) => {
      const s = settings();
      const rect = canvas.getBoundingClientRect();
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        motion.tiltGoalX = ny * s.hoverTilt * 0.6;
        motion.tiltGoalY = nx * s.hoverTilt;
      }
      const last = pointers.get(e.pointerId);
      if (last) {
        const dx = e.clientX - last.x;
        const dy = e.clientY - last.y;
        const elapsed = Math.max((e.timeStamp - last.t) / 1000, 1 / 240);
        last.x = e.clientX;
        last.y = e.clientY;
        last.t = e.timeStamp;
        if (pointers.size === 2 && s.zoom && pinchStart > 0) {
          const [a, b] = [...pointers.values()];
          const distance = Math.hypot(a.x - b.x, a.y - b.y);
          motion.zoomGoal = THREE.MathUtils.clamp((zoomStart * distance) / pinchStart, s.minZoom, s.maxZoom);
        } else if (motion.dragging) {
          motion.yaw += dx * DRAG_SPEED;
          motion.yawVelocity = motion.yawVelocity * 0.4 + ((dx * DRAG_SPEED) / elapsed) * 0.6;
          if (!s.turntable) {
            motion.pitch = THREE.MathUtils.clamp(motion.pitch + dy * DRAG_SPEED, -PITCH_LIMIT, PITCH_LIMIT);
            motion.pitchVelocity = motion.pitchVelocity * 0.4 + ((dy * DRAG_SPEED) / elapsed) * 0.6;
          }
          motion.idle = 0;
        }
      }
      invalidate();
    };

    const onUp = (e: PointerEvent) => {
      const last = pointers.get(e.pointerId);
      if (last && e.timeStamp - last.t > 80) {
        motion.yawVelocity = 0;
        motion.pitchVelocity = 0;
      }
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchStart = 0;
      if (pointers.size === 0) {
        motion.dragging = false;
        canvas.style.cursor = settings().dragRotate ? 'grab' : 'default';
      }
      invalidate();
    };

    const onLeave = () => {
      motion.tiltGoalX = 0;
      motion.tiltGoalY = 0;
      invalidate();
    };

    const onWheel = (e: WheelEvent) => {
      const s = settings();
      if (!s.zoom || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      motion.zoomGoal = THREE.MathUtils.clamp(motion.zoomGoal * Math.exp(-e.deltaY * 0.01), s.minZoom, s.maxZoom);
      motion.idle = 0;
      invalidate();
    };

    const onDoubleClick = () => {
      const s = settings();
      if (!s.resetOnDoubleClick) return;
      const turns = Math.round((motion.yaw - toRadians(s.startAngle)) / (Math.PI * 2));
      motion.reset = { yaw: toRadians(s.startAngle) + turns * Math.PI * 2, pitch: toRadians(s.tilt) };
      motion.zoomGoal = 1;
      motion.yawVelocity = 0;
      motion.pitchVelocity = 0;
      motion.idle = 0;
      invalidate();
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDoubleClick);

    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();

    const io = new IntersectionObserver((entries) => {
      visible = entries.some((en) => en.isIntersecting);
      if (visible) invalidate();
    });
    io.observe(container);

    engineRef.current = { setObject, applySettings, invalidate };

    return () => {
      engineRef.current = null;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDoubleClick);
      if (current) fitG.remove(current);
      shadowMesh.geometry.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      envTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      canvas.remove();
    };
  }, []);

  // ── Load a model file ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!url) {
      setLoadedFromUrl(null);
      return undefined;
    }
    let cancelled = false;
    let loaded: THREE.Object3D | null = null;
    import('three/examples/jsm/loaders/GLTFLoader.js')
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url))
      .then((gltf) => {
        if (cancelled) return;
        loaded = gltf.scene;
        setLoadedFromUrl(gltf.scene);
      })
      .catch((err) => !cancelled && settingsRef.current.onError?.(err));
    return () => {
      cancelled = true;
      loaded?.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose?.();
      });
    };
  }, [url]);

  // ── Show the current object ───────────────────────────────────────────────
  const shown = object ?? loadedFromUrl;
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setObject(shown ?? null);
    if (shown) {
      setReady(true);
      settingsRef.current.onModelLoaded?.();
    } else {
      setReady(false);
    }
  }, [shown]);

  // Re-apply lighting/shadow settings when they change
  useEffect(() => {
    engineRef.current?.applySettings();
  }, [props.environment, props.environmentIntensity, props.exposure, props.shadow, props.shadowOpacity]);

  return (
    <div
      ref={containerRef}
      className={className}
      data-ready={ready ? '' : undefined}
      style={{ position: 'relative', width, height, touchAction, cursor: dragRotate ? 'grab' : 'default', ...style }}
    />
  );
};

export default ModelViewer;
