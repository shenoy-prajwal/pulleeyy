// Globe rotation as a 3x3 matrix, a free trackball: each drag composes a rotation in screen space,
// so any direction works and nothing clamps. The main globe auto-rotates about the screen's vertical
// axis; related globes share a second rotation that only moves when one of them is dragged.

export type Mat = number[];

export function matMul(A: Mat, B: Mat): Mat {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}
export function rotX(t: number): Mat {
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}
export function rotY(t: number): Mat {
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}
const DEG = Math.PI / 180;
export const startMatrix = (yawDeg: number, pitchDeg: number) => matMul(rotX(pitchDeg * DEG), rotY(yawDeg * DEG));

/** Re-orthonormalise, so many small rotations do not drift into a skew. */
function clean(M: Mat): Mat {
  const r0 = [M[0], M[1], M[2]];
  const n0 = Math.hypot(r0[0], r0[1], r0[2]);
  const a = r0.map((v) => v / n0);
  const r1 = [M[3], M[4], M[5]];
  const d = a[0] * r1[0] + a[1] * r1[1] + a[2] * r1[2];
  const b0 = r1.map((v, i) => v - d * a[i]);
  const n1 = Math.hypot(b0[0], b0[1], b0[2]);
  const b = b0.map((v) => v / n1);
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return [...a, ...b, ...c];
}

export interface Rotation {
  m: Mat;
  start: Mat;
  /** Degrees per pixel dragged. */
  drag: number;
  auto: boolean;
  /** A smooth turn in progress (see turnTo). */
  turn?: { from: Quat; to: Quat; t0: number; ms: number } | null;
}

// ---------- quaternions, for smooth turns between two orientations ----------
type Quat = [number, number, number, number];

function toQuat(m: Mat): Quat {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = m;
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [0.25 * s, (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [(m21 - m12) / s, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m02 - m20) / s, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m10 - m01) / s, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s];
  }
  const n = Math.hypot(...q);
  return q.map((v) => v / n) as Quat;
}

function fromQuat([w, x, y, z]: Quat): Mat {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

function slerp(a: Quat, b: Quat, t: number): Quat {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const bb = dot < 0 ? (b.map((v) => -v) as Quat) : b;
  dot = Math.abs(dot);
  if (dot > 0.9995) {
    const q = a.map((v, i) => v + (bb[i] - v) * t) as Quat;
    const n = Math.hypot(...q);
    return q.map((v) => v / n) as Quat;
  }
  const th = Math.acos(dot);
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return a.map((v, i) => v * wa + bb[i] * wb) as Quat;
}

/** Turn smoothly to an orientation over `ms`, easing in and out. */
export function turnTo(r: Rotation, target: Mat, ms = 500) {
  r.turn = { from: toQuat(r.m), to: toQuat(target), t0: performance.now(), ms };
}

export const mainRot: Rotation = { m: startMatrix(25, -18), start: startMatrix(25, -18), drag: 0.4, auto: true };
export const relRot: Rotation = { m: startMatrix(35, -18), start: startMatrix(35, -18), drag: 0.5, auto: false };
export const motion = { dragging: false, speed: 0.4 };

/** Drag: horizontal motion turns about the screen's vertical axis, vertical motion about its horizontal axis. */
export function spin(r: Rotation, dx: number, dy: number) {
  r.turn = null;
  r.m = matMul(matMul(rotY(dx * r.drag * DEG), rotX(-dy * r.drag * DEG)), r.m);
}

/** Turn (smoothly) so that the lattice point u faces the reader. */
export function faceFront(r: Rotation, u: [number, number, number], smooth = true) {
  const [x, y, z] = u;
  const yaw = Math.atan2(-x, z);
  const pitch = Math.atan2(y, Math.hypot(x, z));
  const target = matMul(rotX(pitch), rotY(yaw));
  if (smooth) turnTo(r, target);
  else r.m = target;
}

const subs = new Set<() => void>();
let raf = 0;
let last = 0;
let ticks = 0;

function tick(t: number) {
  if (!subs.size) {
    raf = 0;
    last = 0;
    return;
  }
  const dt = last ? Math.min(100, t - last) : 0;
  last = t;
  for (const r of [mainRot, relRot]) {
    if (!r.turn) continue;
    const k = Math.min(1, (t - r.turn.t0) / r.turn.ms);
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    r.m = fromQuat(slerp(r.turn.from, r.turn.to, e));
    if (k >= 1) r.turn = null;
  }
  // The design turns `speed` degrees every 40 ms.
  if (mainRot.auto && !motion.dragging && !mainRot.turn && dt) {
    mainRot.m = matMul(rotY(((motion.speed * dt) / 40) * DEG), mainRot.m);
    if (++ticks % 120 === 0) mainRot.m = clean(mainRot.m);
  }
  subs.forEach((f) => f());
  raf = requestAnimationFrame(tick);
}

export function onFrame(fn: () => void): () => void {
  subs.add(fn);
  if (!raf) raf = requestAnimationFrame(tick);
  return () => {
    subs.delete(fn);
  };
}

export function resetRotation() {
  mainRot.turn = null;
  relRot.turn = null;
  mainRot.m = mainRot.start.slice();
  relRot.m = relRot.start.slice();
}
