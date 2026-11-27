// math3d.js — the small vector, matrix and quaternion kit the whole game flies on.
//
// World frame: +x east, +y up (altitude in metres), +z north.
// Body frame:  +x out the right wing, +y out the canopy, +z out the nose.
// A rotation is held as a unit quaternion and turned into a 9-number body-to-world matrix when the
// renderer or the flight model needs axes. Nothing here allocates during a frame except vec3().

/** A vector. Plain object so the profiler stays readable. */
export function vec3(x = 0, y = 0, z = 0) {
  return { x, y, z };
}

export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(a, k) {
  return { x: a.x * k, y: a.y * k, z: a.z * k };
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function length(a) {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

export function normalize(a) {
  const n = length(a);
  return n < 1e-9 ? { x: 0, y: 0, z: 0 } : { x: a.x / n, y: a.y / n, z: a.z / n };
}

export function mix(a, b, t) {
  return a + (b - a) * t;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Degrees from radians and back, because instruments are read in degrees. */
export const DEG = 180 / Math.PI;
export const RAD = Math.PI / 180;

/** A compass bearing folded into [0, 360). */
export function wrapHeading(deg) {
  const d = deg % 360;
  return d < 0 ? d + 360 : d;
}

/** The shortest signed turn from one bearing to another, in degrees. */
export function headingDelta(from, to) {
  let d = wrapHeading(to) - wrapHeading(from);
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

/** The identity rotation. */
export function quatIdentity() {
  return { w: 1, x: 0, y: 0, z: 0 };
}

/** A rotation of `angle` radians about a unit axis. */
export function quatFromAxis(axis, angle) {
  const h = angle * 0.5;
  const s = Math.sin(h);
  return { w: Math.cos(h), x: axis.x * s, y: axis.y * s, z: axis.z * s };
}

/** The rotation `a` then `b` (b applied in a's frame). */
export function quatMul(a, b) {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

export function quatNormalize(q) {
  const n = Math.sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z);
  return n < 1e-9 ? quatIdentity() : { w: q.w / n, x: q.x / n, y: q.y / n, z: q.z / n };
}

/** Spins `q` by the body-frame rate vector (rad/s) over `dt` seconds. */
export function quatIntegrate(q, rate, dt) {
  const half = dt * 0.5;
  const dq = {
    w: -(q.x * rate.x + q.y * rate.y + q.z * rate.z) * half,
    x: (q.w * rate.x + q.y * rate.z - q.z * rate.y) * half,
    y: (q.w * rate.y + q.z * rate.x - q.x * rate.z) * half,
    z: (q.w * rate.z + q.x * rate.y - q.y * rate.x) * half,
  };
  return quatNormalize({ w: q.w + dq.w, x: q.x + dq.x, y: q.y + dq.y, z: q.z + dq.z });
}

/** A quaternion as a body-to-world basis: the right, up and forward axes in world coordinates. */
export function quatBasis(q) {
  const { w, x, y, z } = q;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  return {
    right: { x: 1 - 2 * (yy + zz), y: 2 * (x * y + z * w), z: 2 * (x * z - y * w) },
    up: { x: 2 * (x * y - z * w), y: 1 - 2 * (xx + zz), z: 2 * (y * z + x * w) },
    forward: { x: 2 * (x * z + y * w), y: 2 * (y * z - x * w), z: 1 - 2 * (xx + yy) },
  };
}

/** A world vector expressed in the basis' own frame. */
export function toLocal(basis, v) {
  return { x: dot(v, basis.right), y: dot(v, basis.up), z: dot(v, basis.forward) };
}

/** A body vector expressed in world coordinates. */
export function toWorld(basis, v) {
  return {
    x: basis.right.x * v.x + basis.up.x * v.y + basis.forward.x * v.z,
    y: basis.right.y * v.x + basis.up.y * v.y + basis.forward.y * v.z,
    z: basis.right.z * v.x + basis.up.z * v.y + basis.forward.z * v.z,
  };
}

/** The heading, pitch and bank a basis shows on the instruments, in degrees. */
export function attitudeOf(basis) {
  const f = basis.forward;
  const r = basis.right;
  const u = basis.up;
  return {
    heading: wrapHeading(Math.atan2(f.x, f.z) * DEG),
    pitch: Math.asin(clamp(f.y, -1, 1)) * DEG,
    bank: Math.atan2(-r.y, u.y) * DEG,
  };
}

/** A deterministic 32-bit hash of two integers: the seed of every mountain and every tree. */
export function hash2(ix, iz, seed) {
  let h = (ix | 0) * 0x27d4eb2d ^ ((iz | 0) * 0x165667b1) ^ (seed | 0) * 0x9e3779b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** A seeded stream of numbers in [0, 1): the world is built from one of these, never from Math.random. */
export function randomStream(seed) {
  let s = (seed | 0) || 1;
  return function next() {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s |= 0;
    return (s >>> 0) / 4294967296;
  };
}

/** Hermite ease used by the terrain noise and every animated needle. */
export function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}
