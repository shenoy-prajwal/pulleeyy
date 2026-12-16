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
  /** Indexes of the nodes in focus (a selection and its neighbours); the rest fade into the background. */
  focus?: Set<number> | null;
}

interface Props {
  scene: Scene;
  bg: Background;
  /** The design's drawing size (640 for the main globe, 400 for related ones). */
  designSize: number;
  /** Sphere radius at the design size; it scales with the space the globe gets. */
  radius: number;
  /** Take the container's full width, as tall as the window allows; otherwise a square up to designSize. */
  fill?: boolean;
  /** Target zoom from the parent; changes to it are eased in. */
  zoom?: number;
  /** Called (throttled) while a gesture changes the zoom, and once when it settles. */
  onZoom?: (z: number) => void;
  onPick?: (key: string, sat?: string) => void;
  /** A tap on the globe that hits no node (used to clear the selection). */
  onBackground?: () => void;
  hint?: string;
  label: string;
  rotation: Rotation;
}

export const clampZ = (z: number) => Math.max(0.5, Math.min(3, z));
const ALPHA_STEPS = 20;

export function Globe({ scene, bg, designSize, radius, fill = false, zoom = 1, onZoom, onPick, onBackground, hint, label, rotation }: Props) {
  const rot = rotation;
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: designSize, h: designSize });
  const hits = useRef<Array<{ key: string; sat?: string; x: number; y: number; r: number }>>([]);
  const hover = useRef<{ key: string; sat?: string } | null>(null);
  const dirty = useRef(true);
  const last = useRef('');
  const offscreen = useRef<HTMLCanvasElement | null>(null);
  const widths = useRef(new Map<string, number>());
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const bgRef = useRef(bg);
  bgRef.current = bg;
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const onBackgroundRef = useRef(onBackground);
  onBackgroundRef.current = onBackground;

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
    const measure = () => {
      const w = Math.max(240, Math.floor(el.clientWidth));
      if (fill) {
        // Full width, and as tall as fits in the window (leaving room for the controls).
        const h = Math.round(Math.max(420, Math.min(window.innerHeight - 200, 1000, w * 0.8)));
        setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
      } else {
        const side = Math.min(designSize, w);
        setBox((b) => (b.w === side && b.h === side ? b : { w: side, h: side }));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [designSize, fill]);

  useEffect(() => {
    dirty.current = true;
  }, [scene, bg, box]);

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
      const pw = Math.round(box.w * dpr);
      const ph = Math.round(box.h * dpr);
      if (cv.width !== pw || cv.height !== ph) {
        cv.width = pw;
        cv.height = ph;
      }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      paint(ctx, dpr);
    };

    const paint = (ctx: CanvasRenderingContext2D, scale: number) => {
      const G = bgRef.current;
      const sc = sceneRef.current;
      const U = unitsRef.current;
      const z = live.current;
      // Drawing units are CSS pixels. The sphere grows with the space; nodes and text keep their
      // size (shrinking only when the globe is smaller than the design), so a bigger globe spreads
      // a dense graph out instead of just magnifying it.
      const side = Math.min(box.w, box.h);
      const CX = box.w / 2;
      const CY = box.h / 2;
      const R = side * (radius / designSize);
      const ns = Math.min(1, side / designSize);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.save();
      ctx.translate(CX, CY);
      ctx.scale(z, z);
      ctx.translate(-CX, -CY);

      // Sphere: radial-gradient(circle at 36% 30%, s1 0%, s2 52%, s3 100%)
      const gx = CX - R + 0.72 * R;
      const gy = CY - R + 0.6 * R;
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, 2 * R * 0.948);
      grad.addColorStop(0, G.s1);
      grad.addColorStop(0.52, G.s2);
      grad.addColorStop(1, G.s3);
      ctx.beginPath();
      ctx.arc(CX, CY, R - 0.5, 0, Math.PI * 2);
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
        const cx = CX + M[1] * cy3;
        const cy = CY + M[4] * cy3;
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
        X[i] = CX + R * (M[0] * ux + M[1] * uy + M[2] * uz);
        Y[i] = CY + R * (M[3] * ux + M[4] * uy + M[5] * uz);
        D[i] = (M[6] * ux + M[7] * uy + M[8] * uz + 1) / 2;
      }

      const hov = hover.current;
      const hitList: typeof hits.current = [];
      const sizeOf = (i: number) => sc.nodes[i].base * (0.8 + 0.4 * D[i]) * ns;
      const focus = sc.focus && sc.focus.size ? sc.focus : null;
      const inFocus = (i: number) => !focus || focus.has(i);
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
      const prep = (c: CanvasRenderingContext2D) => {
        c.setTransform(scale, 0, 0, scale, 0, 0);
        c.translate(CX, CY);
        c.scale(z, z);
        c.translate(-CX, -CY);
      };

      // With a node in focus, everything else goes on a background layer: faded, unlabelled and,
      // where the browser can, blurred. The focus is then drawn sharp on top.
      let back = ctx;
      if (focus) {
        let off = offscreen.current;
        if (!off) off = offscreen.current = document.createElement('canvas');
        if (off.width !== ctx.canvas.width) {
          off.width = ctx.canvas.width;
          off.height = ctx.canvas.height;
        }
        back = off.getContext('2d')!;
        back.setTransform(1, 0, 0, 1, 0, 0);
        back.clearRect(0, 0, off.width, off.height);
        prep(back);
      }
      const FADE = 0.3;

      // Edges, batched by colour, width and (quantised) opacity: a handful of strokes in all.
      const strokeEdges = (c: CanvasRenderingContext2D, pick: (a: number, b: number) => boolean, fade: number) => {
        const buckets = new Map<string, { color: string; w: number; a: number; list: number[] }>();
        for (let k = 0; k < sc.edges.length; k++) {
          const e = sc.edges[k];
          if (!pick(e.a, e.b)) continue;
          const a = Math.round(e.op * fade * (0.2 + 0.8 * Math.min(D[e.a], D[e.b])) * ALPHA_STEPS) / ALPHA_STEPS;
          if (a <= 0) continue;
          const key = `${e.color}|${e.w}|${a}`;
          let b = buckets.get(key);
          if (!b) {
            b = { color: e.color, w: e.w, a, list: [] };
            buckets.set(key, b);
          }
          b.list.push(k);
        }
        for (const b of buckets.values()) {
          c.globalAlpha = b.a;
          c.strokeStyle = b.color;
          c.lineWidth = b.w;
          c.beginPath();
          for (const k of b.list) {
            const e = sc.edges[k];
            c.moveTo(X[e.a], Y[e.a]);
            c.lineTo(X[e.b], Y[e.b]);
          }
          c.stroke();
        }
        c.globalAlpha = 1;
      };
      if (focus) strokeEdges(back, (a, b) => !(focus.has(a) && focus.has(b)), FADE);
      else strokeEdges(ctx, () => true, 1);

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

      // Plain nodes (unchanged, unlabelled, nothing special), and with a focus every node outside it,
      // are batched by colour and opacity and drawn first. The rest is drawn on top, back to front.
      const plainBuckets = new Map<string, { fill: string; stroke: string; w: number; a: number; list: number[] }>();
      const special: number[] = [];
      for (let i = 0; i < N; i++) {
        const n = sc.nodes[i];
        const isHover = !!hov && hov.key === n.key && !hov.sat;
        const plain = focus
          ? !focus.has(i)
          : !n.glow && !n.open && !n.selected && !n.emph && !n.risk && !n.sats?.length && !n.border.dashed && !n.labelAlways && !isHover && labelOf(n, D[i], false) <= 0.01;
        if (!plain) {
          special.push(i);
          continue;
        }
        const a = Math.round(opOf(n, D[i]) * (focus ? FADE : 1) * ALPHA_STEPS) / ALPHA_STEPS;
        const key = `${n.open ? G.panel : n.color}|${n.border.color}|${n.border.w}|${a}`;
        let b = plainBuckets.get(key);
        if (!b) {
          b = { fill: n.open ? G.panel : n.color, stroke: n.border.color, w: n.border.w, a, list: [] };
          plainBuckets.set(key, b);
        }
        b.list.push(i);
      }
      for (const b of Array.from(plainBuckets.values()).sort((p, q) => p.a - q.a)) {
        back.globalAlpha = b.a;
        back.beginPath();
        for (const i of b.list) {
          const r = Math.max(0.5, sizeOf(i) / 2 - b.w / 2);
          back.moveTo(X[i] + r, Y[i]);
          back.arc(X[i], Y[i], r, 0, Math.PI * 2);
        }
        back.fillStyle = b.fill;
        back.fill();
        back.lineWidth = b.w;
        back.strokeStyle = b.stroke;
        back.stroke();
      }
      back.globalAlpha = 1;

      if (focus) {
        // Composite the background, blurred, then draw the focus's own edges sharp.
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if ('filter' in ctx) ctx.filter = `blur(${Math.max(1, 2.2 * scale).toFixed(1)}px)`;
        ctx.drawImage(back.canvas, 0, 0);
        if ('filter' in ctx) ctx.filter = 'none';
        ctx.restore();
        strokeEdges(ctx, (a, b) => focus.has(a) && focus.has(b), 1);
      }

      // Satellite positions (only around nodes in focus when there is one).
      const sats: Array<{ i: number; s: GSat; x: number; y: number; d: number }> = [];
      for (const i of special) {
        const n = sc.nodes[i];
        if (!n.sats?.length || (focus && !n.selected)) continue;
        const k = n.sats.length;
        const orbit = (n.base / 2 + 18 + k * 3) * (0.8 + 0.4 * D[i]) * ns;
        n.sats.forEach((s, j) => {
          const ang = (j / k) * Math.PI * 2 - Math.PI / 2 + phase * 0.3;
          sats.push({ i, s, x: X[i] + Math.cos(ang) * orbit, y: Y[i] + Math.sin(ang) * orbit, d: s.d * ns });
        });
      }

      // Labels: highest priority first, and a label that would overlap one already placed is left
      // out, so dense graphs stay readable. Hovering always shows a node's name.
      const NODE_FONT = '500 11px Inter, system-ui, sans-serif';
      const SAT_FONT = '500 9px ui-monospace, Menlo, monospace';
      const widthOf = (t: string, font: string) => {
        const key = `${font}|${t}`;
        let w = widths.current.get(key);
        if (w === undefined) {
          ctx.font = font;
          w = ctx.measureText(t).width;
          widths.current.set(key, w);
          if (widths.current.size > 20000) widths.current.clear();
        }
        return w;
      };
      type Cand = { key: string; x: number; y: number; w: number; h: number; prio: number };
      const cands: Cand[] = [];
      for (const i of special) {
        const n = sc.nodes[i];
        const isHover = !!hov && hov.key === n.key && !hov.sat;
        const la = focus ? 1 : labelOf(n, D[i], isHover);
        if (la <= 0.01) continue;
        const size = sizeOf(i);
        const prio = isHover ? 1000 : n.selected ? 900 : n.labelAlways ? 700 : n.emph ? 650 : focus ? 500 + D[i] : n.lit ? 300 + (n.risk ? 50 : 0) + D[i] * 10 : 100 + D[i] * 10;
        cands.push({ key: `n${i}`, x: X[i] + size / 2 + 8, y: Y[i], w: widthOf(n.label, NODE_FONT), h: 13, prio });
      }
      sats.forEach((p, k) => {
        const isHover = !!hov && hov.key === sc.nodes[p.i].key && hov.sat === p.s.key;
        cands.push({ key: `s${k}`, x: p.x + p.d / 2 + 5, y: p.y, w: widthOf(p.s.label, SAT_FONT), h: 11, prio: isHover ? 1000 : sc.nodes[p.i].selected ? 800 : 400 });
      });
      cands.sort((a, b) => b.prio - a.prio);
      const placed: Cand[] = [];
      const shown = new Set<string>();
      for (const c of cands.slice(0, 800)) {
        const clash = placed.some((p) => c.x < p.x + p.w + 4 && p.x < c.x + c.w + 4 && Math.abs(c.y - p.y) < (c.h + p.h) / 2);
        if (clash && c.prio < 1000) continue;
        placed.push(c);
        shown.add(c.key);
      }

      special.sort((a, b) => D[a] - D[b]);
      for (const i of special) {
        const n = sc.nodes[i];
        const d = D[i];
        const size = sizeOf(i);
        const isHover = !!hov && hov.key === n.key && !hov.sat;
        circle(X[i], Y[i], size, n.open ? G.panel : n.color, n.border, focus ? Math.max(0.85, opOf(n, d)) : opOf(n, d), n.glow ? { color: n.glow.color, blur: size * n.glow.scale } : null);
        if (shown.has(`n${i}`)) text(n.label, X[i] + size / 2 + 8, Y[i], NODE_FONT, n.lit || n.selected || n.labelAlways || n.emph || isHover || focus ? G.labelHi : G.labelLo, focus ? 1 : labelOf(n, d, isHover));
        if (n.risk) badge(X[i] + size / 2 - 1, Y[i] - size / 2 + 1, n.risk.n, n.risk.color, designSize >= 600 ? 16 : 14);
      }
      ctx.globalAlpha = 1;

      // Satellites: symbols orbiting expanded components.
      sats.forEach((p, k) => {
        const n = sc.nodes[p.i];
        const dimS = p.s.dim ?? 1;
        ctx.globalAlpha = 0.45 * dimS;
        ctx.strokeStyle = G.labelHi;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(X[p.i], Y[p.i]);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        circle(p.x, p.y, p.d, p.s.color, p.s.border, dimS, { color: p.s.color, blur: 6 });
        if (p.s.risk) circle(p.x + p.d / 2, p.y - p.d / 2, 10, p.s.risk, { w: 1, color: G.panel }, dimS, null);
        if (shown.has(`s${k}`)) text(p.s.label, p.x + p.d / 2 + 5, p.y, SAT_FONT, G.labelHi, dimS);
        hitList.push({ key: n.key, sat: p.s.key, x: CX + (p.x - CX) * z, y: CY + (p.y - CY) * z, r: Math.max(6, (p.d / 2) * z) });
      });
      ctx.globalAlpha = 1;
      ctx.restore();

      // Picking order: satellites first, then nodes from nearest to farthest.
      const byDepth = Array.from({ length: N }, (_, i) => i).sort((a, b) => Number(inFocus(b)) - Number(inFocus(a)) || D[b] - D[a]);
      for (const i of byDepth) hitList.push({ key: sc.nodes[i].key, x: CX + (X[i] - CX) * z, y: CY + (Y[i] - CY) * z, r: Math.max(6, (sizeOf(i) / 2) * z) });
      hits.current = hitList;
    };

    dirty.current = true;
    draw();
    return onFrame(draw);
  }, [box, designSize, radius, rot]);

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
      if (wasTap) {
        const { x, y } = local(e);
        const h = pick(x, y);
        if (h) onPickRef.current?.(h.key, h.sat);
        else onBackgroundRef.current?.();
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
      <div className="globe" style={{ width: box.w, height: box.h }}>
        <canvas ref={canvas} role="img" aria-label={label} style={{ width: box.w, height: box.h, cursor: 'grab', touchAction: 'none' }} />
        {hint && <div className="globe-hint">{hint}</div>}
      </div>
    </div>
  );
}
