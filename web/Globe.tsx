// Canvas renderer for the component globe: a Fibonacci lattice on a sphere, rotated by a shared
// rotation, with dependency edges, symbol satellites, risk badges and labels. Geometry and styling
// follow the design; a canvas keeps it smooth for repositories with thousands of files.
//
// Zoom lives here, not in React state: gestures (trackpad pinch, touch pinch, wheel) update it
// every frame and the parent hears about it at most every ~80 ms, for its label and level of
// detail. A zoom the parent sets (the +/- buttons, Reset view) is eased in over a few frames.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Background } from './theme';
import { motion, onFrame, spin, type Rotation } from './rotation';

export interface Stroke {
  w: number;
  color: string;
  dashed?: boolean;
}

export interface GSat {
  key: string;
  label: string;
  color: string;
  d: number;
  border: Stroke;
  /** Colour of the highest open risk on this symbol. */
  risk?: string | null;
  dim?: number;
}

export interface GNode {
  key: string;
  label: string;
  color: string;
  base: number;
  border: Stroke;
  /** Halo colour (with alpha) and its size relative to the node, or null. */
  glow: { color: string; scale: number } | null;
  lit: boolean;
  selected: boolean;
  /** Layers mode: always labelled at full strength. */
  labelAlways?: boolean;
  /** Expanded changed component: drawn hollow, ringed in its colour. */
  open?: boolean;
  sats?: GSat[];
  /** Open review risks: count and colour of the highest severity. */
  risk?: { n: number; color: string } | null;
  /** Footnote highlight: fade (multiplier on opacity and label) or emphasise at full strength. */
  dim?: number;
  emph?: boolean;
}

export interface GEdge {
  a: number;
  b: number;
  w: number;
  color: string;
  op: number;
}

export interface Scene {
  nodes: GNode[];
  edges: GEdge[];
  /** Label unlit nodes on the near side (small graphs only). */
  frontLabels: boolean;
}

interface Props {
  scene: Scene;
  bg: Background;
  /** The design's drawing size (640 for the main globe, 400 for related ones). */
  designSize: number;
  radius: number;
  /** Target zoom from the parent; changes to it are eased in. */
  zoom?: number;
  /** Called (throttled) while a gesture changes the zoom, and once when it settles. */
  onZoom?: (z: number) => void;
  onPick?: (key: string, sat?: string) => void;
  hint?: string;
  label: string;
  rotation: Rotation;
}

export const clampZ = (z: number) => Math.max(0.5, Math.min(3, z));
const ALPHA_STEPS = 20;

export function Globe({ scene, bg, designSize, radius, zoom = 1, onZoom, onPick, hint, label, rotation }: Props) {
  const rot = rotation;
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [css, setCss] = useState(designSize);
  const hits = useRef<Array<{ key: string; sat?: string; x: number; y: number; r: number }>>([]);
  const hover = useRef<{ key: string; sat?: string } | null>(null);
  const dirty = useRef(true);
  const last = useRef('');
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const bgRef = useRef(bg);
  bgRef.current = bg;
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  // ---------- zoom ----------
  const live = useRef(zoom); // what is drawn
  const target = useRef<number | null>(null); // easing towards this, when set by the parent
  const reported = useRef(zoom); // last value told to the parent
  const reportTimer = useRef<number | null>(null);
  const lastReportAt = useRef(0);

  const report = (z: number, final = false) => {
    const send = () => {
      reportTimer.current = null;
      lastReportAt.current = performance.now();
      reported.current = live.current;
      onZoomRef.current?.(live.current);
    };
    if (reportTimer.current) window.clearTimeout(reportTimer.current);
    const since = performance.now() - lastReportAt.current;
    if (final || since > 80) send();
    else reportTimer.current = window.setTimeout(send, 80 - since);
    void z;
  };
  const setLive = (z: number) => {
    const next = clampZ(z);
    if (next === live.current) return;
    live.current = next;
    target.current = null;
    dirty.current = true;
    report(next);
  };

  // A zoom the parent sets that is not just our own report coming back: ease to it.
  useEffect(() => {
    if (Math.abs(zoom - reported.current) < 1e-6) return;
    reported.current = zoom;
    target.current = clampZ(zoom);
    dirty.current = true;
  }, [zoom]);

  useEffect(() => () => {
    if (reportTimer.current) window.clearTimeout(reportTimer.current);
  }, []);

  // Unit vectors of the lattice, recomputed only when the node count changes.
  const units = useMemo(() => {
    const N = scene.nodes.length;
    const out = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const y = N === 1 ? 0 : 1 - (2 * (i + 0.5)) / N;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const th = i * 2.399963;
      out[i * 3] = Math.cos(th) * r;
      out[i * 3 + 1] = y;
      out[i * 3 + 2] = Math.sin(th) * r;
    }
    return out;
  }, [scene.nodes.length]);
  const unitsRef = useRef(units);
  unitsRef.current = units;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCss(Math.max(240, Math.min(designSize, Math.floor(el.clientWidth)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [designSize]);

  useEffect(() => {
    dirty.current = true;
  }, [scene, bg, css]);

  // ---------- drawing ----------
  useEffect(() => {
    const draw = () => {
      const cv = canvas.current;
      if (!cv) return;
      // Ease towards a parent-set zoom.
      if (target.current !== null) {
        const diff = target.current - live.current;
        if (Math.abs(diff) < 0.002) {
          live.current = target.current;
          target.current = null;
        } else live.current += diff * 0.25;
        dirty.current = true;
      }
      const key = `${rot.m.map((v) => v.toFixed(4)).join(',')}|${live.current.toFixed(4)}|${hover.current?.key}|${hover.current?.sat}`;
      if (key === last.current && !dirty.current) return;
      last.current = key;
      dirty.current = false;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.round(css * dpr);
      if (cv.width !== px) {
        cv.width = px;
        cv.height = px;
      }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      paint(ctx, dpr * (css / designSize));
    };

    const paint = (ctx: CanvasRenderingContext2D, scale: number) => {
      const G = bgRef.current;
      const sc = sceneRef.current;
      const U = unitsRef.current;
      const z = live.current;
      const W = designSize;
      const C = W / 2;
      const R = radius;
      const toCss = css / W;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.save();
      ctx.translate(C, C);
      ctx.scale(z, z);
      ctx.translate(-C, -C);

      // Sphere: radial-gradient(circle at 36% 30%, s1 0%, s2 52%, s3 100%)
      const gx = C - R + 0.72 * R;
      const gy = C - R + 0.6 * R;
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, 2 * R * 0.948);
      grad.addColorStop(0, G.s1);
      grad.addColorStop(0.52, G.s2);
      grad.addColorStop(1, G.s3);
      ctx.beginPath();
      ctx.arc(C, C, R - 0.5, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = G.sbd;
      ctx.stroke();

      const M = rot.m;
      // Latitude rings: each circle projects to an ellipse centred at M*(0, R sin l, 0) and spanned by
      // the rotated x and z axes; its radii and angle come from that 2x2 map.
      ctx.strokeStyle = G.ring;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const l of [-60, -30, 0, 30, 60]) {
        const f = (l * Math.PI) / 180;
        const rr = R * Math.cos(f);
        const cy3 = R * Math.sin(f);
        const cx = C + M[1] * cy3;
        const cy = C + M[4] * cy3;
        const a = rr * M[0];
        const b = rr * M[2];
        const c = rr * M[3];
        const d = rr * M[5];
        const E = (a + d) / 2;
        const F = (a - d) / 2;
        const Gg = (c + b) / 2;
        const H = (c - b) / 2;
        const Q = Math.hypot(E, H);
        const Rr = Math.hypot(F, Gg);
        const sx = Q + Rr;
        const sy = Math.max(1, Math.abs(Q - Rr));
        const phi = (Math.atan2(H, E) + Math.atan2(Gg, F)) / 2;
        ctx.moveTo(cx + Math.cos(phi) * (sx - 0.5), cy + Math.sin(phi) * (sx - 0.5));
        ctx.ellipse(cx, cy, Math.max(0.5, sx - 0.5), Math.max(0.5, sy - 0.5), phi, 0, Math.PI * 2);
      }
      ctx.stroke();
      // Satellites orbit with the globe's turn about the vertical axis.
      const phase = Math.atan2(-M[6], M[0]);

      // Project every node.
      const N = sc.nodes.length;
      const X = new Float32Array(N);
      const Y = new Float32Array(N);
      const D = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const ux = U[i * 3];
        const uy = U[i * 3 + 1];
        const uz = U[i * 3 + 2];
        X[i] = C + R * (M[0] * ux + M[1] * uy + M[2] * uz);
        Y[i] = C + R * (M[3] * ux + M[4] * uy + M[5] * uz);
        D[i] = (M[6] * ux + M[7] * uy + M[8] * uz + 1) / 2;
      }

      // Edges, batched by colour, width and (quantised) opacity: a handful of strokes in all.
      const edgeBuckets = new Map<string, { color: string; w: number; a: number; list: number[] }>();
      for (let k = 0; k < sc.edges.length; k++) {
        const e = sc.edges[k];
        const a = Math.round(e.op * (0.2 + 0.8 * Math.min(D[e.a], D[e.b])) * ALPHA_STEPS) / ALPHA_STEPS;
        if (a <= 0) continue;
        const key = `${e.color}|${e.w}|${a}`;
        let b = edgeBuckets.get(key);
        if (!b) {
          b = { color: e.color, w: e.w, a, list: [] };
          edgeBuckets.set(key, b);
        }
        b.list.push(k);
      }
      for (const b of edgeBuckets.values()) {
        ctx.globalAlpha = b.a;
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.w;
        ctx.beginPath();
        for (const k of b.list) {
          const e = sc.edges[k];
          ctx.moveTo(X[e.a], Y[e.a]);
          ctx.lineTo(X[e.b], Y[e.b]);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      const hov = hover.current;
      const hitList: typeof hits.current = [];
      const sizeOf = (i: number) => sc.nodes[i].base * (0.8 + 0.4 * D[i]);
      const opOf = (n: GNode, d: number) => {
        if (n.emph || n.selected) return 1;
        const o = n.labelAlways ? 0.6 + 0.4 * d : n.lit ? 0.6 + 0.4 * d : 0.35 + 0.5 * d;
        return o * (n.dim ?? 1);
      };
      const labelOf = (n: GNode, d: number, isHover: boolean) => {
        if (n.emph || n.selected || isHover) return 1;
        const o = n.labelAlways ? 1 : n.lit ? 0.6 + 0.4 * d : sc.frontLabels && d > 0.6 ? 0.75 * d : 0;
        return o * (n.dim ?? 1);
      };

      const circle = (x: number, y: number, d: number, fill: string, stroke: Stroke, alpha: number, glow: { color: string; blur: number } | null) => {
        ctx.globalAlpha = alpha;
        if (glow) {
          ctx.shadowColor = glow.color;
          ctx.shadowBlur = glow.blur * scale * z;
        }
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0.5, d / 2 - stroke.w / 2), 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        if (glow) {
          ctx.shadowBlur = 0;
          ctx.shadowColor = 'transparent';
        }
        ctx.lineWidth = stroke.w;
        ctx.strokeStyle = stroke.color;
        if (stroke.dashed) ctx.setLineDash([Math.max(2, stroke.w * 1.5), Math.max(2, stroke.w * 1.5)]);
        ctx.stroke();
        if (stroke.dashed) ctx.setLineDash([]);
      };
      const text = (s: string, x: number, y: number, font: string, color: string, alpha: number) => {
        if (alpha <= 0.01) return;
        ctx.globalAlpha = alpha;
        ctx.font = font;
        ctx.textBaseline = 'middle';
        ctx.shadowColor = G.panel;
        ctx.shadowBlur = 6 * scale * z;
        ctx.fillStyle = color;
        ctx.fillText(s, x, y);
        ctx.shadowBlur = 0;
        ctx.shadowColor = 'transparent';
      };
      const badge = (x: number, y: number, count: number, color: string, h: number) => {
        const t = String(count);
        ctx.font = `600 ${h >= 16 ? 10 : 9}px Inter, system-ui, sans-serif`;
        const w = Math.max(h, ctx.measureText(t).width + 8);
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = G.panel;
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t, x, y + 0.5);
        ctx.textAlign = 'left';
      };

      // Plain background nodes (unchanged, unlabelled, nothing special) are batched like edges and
      // drawn first; everything that matters for the review is drawn on top, back to front.
      const plainBuckets = new Map<string, { fill: string; stroke: string; w: number; a: number; list: number[] }>();
      const special: number[] = [];
      for (let i = 0; i < N; i++) {
        const n = sc.nodes[i];
        const isHover = !!hov && hov.key === n.key && !hov.sat;
        const plain = !n.glow && !n.open && !n.selected && !n.emph && !n.risk && !n.sats?.length && !n.border.dashed && !n.labelAlways && !isHover && labelOf(n, D[i], false) <= 0.01;
        if (!plain) {
          special.push(i);
          continue;
        }
        const a = Math.round(opOf(n, D[i]) * ALPHA_STEPS) / ALPHA_STEPS;
        const key = `${n.color}|${n.border.color}|${n.border.w}|${a}`;
        let b = plainBuckets.get(key);
        if (!b) {
          b = { fill: n.color, stroke: n.border.color, w: n.border.w, a, list: [] };
          plainBuckets.set(key, b);
        }
        b.list.push(i);
      }
      for (const b of Array.from(plainBuckets.values()).sort((p, q) => p.a - q.a)) {
        ctx.globalAlpha = b.a;
        ctx.beginPath();
        for (const i of b.list) {
          const r = Math.max(0.5, sizeOf(i) / 2 - b.w / 2);
          ctx.moveTo(X[i] + r, Y[i]);
          ctx.arc(X[i], Y[i], r, 0, Math.PI * 2);
        }
        ctx.fillStyle = b.fill;
        ctx.fill();
        ctx.lineWidth = b.w;
        ctx.strokeStyle = b.stroke;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      special.sort((a, b) => D[a] - D[b]);
      for (const i of special) {
        const n = sc.nodes[i];
        const d = D[i];
        const size = sizeOf(i);
        circle(X[i], Y[i], size, n.open ? G.panel : n.color, n.border, opOf(n, d), n.glow ? { color: n.glow.color, blur: size * n.glow.scale } : null);
        const isHover = !!hov && hov.key === n.key && !hov.sat;
        text(n.label, X[i] + size / 2 + 8, Y[i], '500 11px Inter, system-ui, sans-serif', n.lit || n.selected || n.labelAlways || n.emph || isHover ? G.labelHi : G.labelLo, labelOf(n, d, isHover));
        if (n.risk) badge(X[i] + size / 2 - 1, Y[i] - size / 2 + 1, n.risk.n, n.risk.color, designSize >= 600 ? 16 : 14);
      }
      ctx.globalAlpha = 1;

      // Satellites: symbols orbiting expanded components.
      for (const i of special) {
        const n = sc.nodes[i];
        if (!n.sats?.length) continue;
        const d = D[i];
        const k = n.sats.length;
        const orbit = (n.base / 2 + 18 + k * 3) * (0.8 + 0.4 * d);
        n.sats.forEach((s, j) => {
          const ang = (j / k) * Math.PI * 2 - Math.PI / 2 + phase * 0.3;
          const sx = X[i] + Math.cos(ang) * orbit;
          const sy = Y[i] + Math.sin(ang) * orbit;
          const dimS = s.dim ?? 1;
          ctx.globalAlpha = 0.45 * dimS;
          ctx.strokeStyle = G.labelHi;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(X[i], Y[i]);
          ctx.lineTo(sx, sy);
          ctx.stroke();
          circle(sx, sy, s.d, s.color, s.border, dimS, { color: s.color, blur: 6 });
          if (s.risk) circle(sx + s.d / 2, sy - s.d / 2, 10, s.risk, { w: 1, color: G.panel }, dimS, null);
          text(s.label, sx + s.d / 2 + 5, sy, '500 9px ui-monospace, Menlo, monospace', G.labelHi, dimS);
          hitList.push({ key: n.key, sat: s.key, x: (C + (sx - C) * z) * toCss, y: (C + (sy - C) * z) * toCss, r: Math.max(6, (s.d / 2) * z * toCss) });
        });
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // Picking order: satellites first, then nodes from nearest to farthest.
      const byDepth = Array.from({ length: N }, (_, i) => i).sort((a, b) => D[b] - D[a]);
      for (const i of byDepth) hitList.push({ key: sc.nodes[i].key, x: (C + (X[i] - C) * z) * toCss, y: (C + (Y[i] - C) * z) * toCss, r: Math.max(6, (sizeOf(i) / 2) * z * toCss) });
      hits.current = hitList;
    };

    dirty.current = true;
    draw();
    return onFrame(draw);
  }, [css, designSize, radius, rot]);

  // ---------- input: drag rotates, a tap picks, pinch / wheel zooms ----------
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const zoomable = () => !!onZoomRef.current;
    const pointers = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number } | null = null;
    let moved = false;
    // A touch pinch keeps its starting distance and zoom, so the zoom stays proportional to the fingers.
    let pinch: { d0: number; z0: number } | null = null;
    let gesture: number | null = null;
    let settle: number | null = null;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const pick = (x: number, y: number) => hits.current.find((h) => (h.x - x) ** 2 + (h.y - y) ** 2 <= h.r * h.r) || null;
    const dist = () => {
      const [a, b] = Array.from(pointers.values());
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const settleSoon = () => {
      if (settle) window.clearTimeout(settle);
      settle = window.setTimeout(() => report(live.current, true), 140);
    };

    const down = (e: PointerEvent) => {
      cv.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        motion.dragging = false;
        moved = true; // a pinch is never a tap
        if (zoomable()) pinch = { d0: Math.max(1, dist()), z0: live.current };
      } else if (pointers.size === 1) {
        start = { x: e.clientX, y: e.clientY };
        moved = false;
      }
    };
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) {
        const { x, y } = local(e);
        const h = pick(x, y);
        const changed = (h?.key ?? null) !== (hover.current?.key ?? null) || (h?.sat ?? null) !== (hover.current?.sat ?? null);
        if (changed) {
          hover.current = h ? { key: h.key, sat: h.sat } : null;
          cv.style.cursor = h ? 'pointer' : 'grab';
          dirty.current = true;
        }
        return;
      }
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size >= 2) {
        if (pinch) setLive(pinch.z0 * (dist() / pinch.d0));
        return;
      }
      if (start && !moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) {
        moved = true;
        motion.dragging = true;
        cv.style.cursor = 'grabbing';
      }
      if (moved && !pinch) spin(rot, dx, dy);
    };
    const up = (e: PointerEvent) => {
      const wasTap = pointers.size === 1 && !moved && e.type === 'pointerup';
      pointers.delete(e.pointerId);
      if (pointers.size < 2 && pinch) {
        pinch = null;
        report(live.current, true);
      }
      if (wasTap && onPickRef.current) {
        const { x, y } = local(e);
        const h = pick(x, y);
        if (h) onPickRef.current(h.key, h.sat);
      }
      if (!pointers.size) {
        motion.dragging = false;
        cv.style.cursor = 'grab';
        start = null;
        moved = false;
      } else {
        // One finger left after a pinch: carry on from where it is, without a jump.
        const [rest] = Array.from(pointers.values());
        start = rest;
      }
    };
    const leave = () => {
      if (hover.current) {
        hover.current = null;
        dirty.current = true;
      }
    };
    // Wheel: a trackpad pinch arrives as ctrl+wheel with small deltas, a mouse wheel or two-finger
    // scroll without ctrl. Same exponential mapping for both, ten times stronger for the pinch.
    const wheel = (e: WheelEvent) => {
      if (!zoomable()) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const k = e.ctrlKey ? 0.01 : 0.0015;
      setLive(live.current * Math.exp(-e.deltaY * unit * k));
      settleSoon();
    };
    // Safari reports trackpad pinches as gesture events with an absolute scale.
    type GestureEv = Event & { scale: number };
    const gStart = (e: Event) => {
      if (!zoomable()) return;
      e.preventDefault();
      gesture = live.current;
    };
    const gChange = (e: Event) => {
      if (!zoomable() || gesture === null) return;
      e.preventDefault();
      setLive(gesture * (e as GestureEv).scale);
    };
    const gEnd = (e: Event) => {
      if (gesture === null) return;
      e.preventDefault();
      gesture = null;
      report(live.current, true);
    };
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', leave);
    cv.addEventListener('wheel', wheel, { passive: false });
    cv.addEventListener('gesturestart', gStart);
    cv.addEventListener('gesturechange', gChange);
    cv.addEventListener('gestureend', gEnd);
    return () => {
      if (settle) window.clearTimeout(settle);
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('pointerleave', leave);
      cv.removeEventListener('wheel', wheel);
      cv.removeEventListener('gesturestart', gStart);
      cv.removeEventListener('gesturechange', gChange);
      cv.removeEventListener('gestureend', gEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rot]);

  return (
    <div ref={wrap} className="globe-wrap">
      <div className="globe" style={{ width: css, height: css }}>
        <canvas ref={canvas} role="img" aria-label={label} style={{ width: css, height: css, cursor: 'grab', touchAction: 'none' }} />
        {hint && <div className="globe-hint">{hint}</div>}
      </div>
    </div>
  );
}
