// painter.js — the rasteriser: a camera, a near-plane clipper, and a depth-sorted polygon painter.
//
// This is the whole of the 3D pipeline that does not care what a mountain is. Callers hand it
// world-space polygons; it turns them into camera space, clips them against the near plane,
// projects them and fills them back to front on a canvas 2D context. render.js decides what to
// hand it. Nothing here allocates per frame beyond the pooled draw list.

import { toLocal, sub, vec3 } from './math3d.js';

/** The near plane. Polygons are clipped to it so nothing behind the eye is ever projected. */
export const NEAR = 0.55;

/**
 * Draw layers. Sorting by depth alone cannot place the aeroplane, because the ground it is flying
 * over is one enormous coplanar surface: the lattice cell or runway segment directly under the
 * camera has the nearest centre of anything on screen, so it would be painted last, over the top
 * of an aeroplane fifteen metres ahead. The aeroplane therefore gets a layer of its own and is
 * always drawn after the world.
 */
export const LAYER_WORLD = 0;
export const LAYER_AIRCRAFT = 1;

/** Packs a colour so the CSS-string cache can key on one number. */
export function packRGB(r, g, b) {
  const clip = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
  return (clip(r) << 16) | (clip(g) << 8) | clip(b);
}

/** The eye: where it is, which way it looks, and how world points land on the canvas. */
export class Camera {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.position = vec3(0, 0, 0);
    this.basis = { right: vec3(1, 0, 0), up: vec3(0, 1, 0), forward: vec3(0, 0, 1) };
    this.setLens(66);
  }

  /** Sets the field of view, in degrees across the height of the frame. */
  setLens(fovDeg) {
    this.fov = fovDeg;
    this.focal = (this.height * 0.5) / Math.tan(fovDeg * 0.5 * (Math.PI / 180));
    this.cx = this.width * 0.5;
    this.cy = this.height * 0.5;
    this.tanX = (this.width * 0.5) / this.focal;
  }

  place(position, basis) {
    this.position = position;
    this.basis = basis;
  }

  /** A world point in camera space: +x right, +y up, +z straight ahead. */
  viewOf(p) {
    return toLocal(this.basis, sub(p, this.position));
  }

  /** A camera-space point on the canvas. */
  toScreenX(v) {
    return this.cx + (v.x * this.focal) / v.z;
  }

  toScreenY(v) {
    return this.cy - (v.y * this.focal) / v.z;
  }

  /** A world point on the canvas, or null when it is behind the eye: the HUD's target cues. */
  projectPoint(p) {
    const v = this.viewOf(p);
    if (v.z < NEAR) return null;
    return { x: this.toScreenX(v), y: this.toScreenY(v), distance: v.z };
  }

  /** A direction at infinity on the canvas: the flight path marker and the compass cues. */
  projectDirection(dir) {
    const v = toLocal(this.basis, dir);
    if (v.z < 0.05) return null;
    return { x: this.cx + (v.x * this.focal) / v.z, y: this.cy - (v.y * this.focal) / v.z, distance: Infinity };
  }

  /** How many pixels one degree of pitch is worth, which is what sizes the HUD's ladder. */
  get pixelsPerDegree() {
    return this.focal * Math.tan(1 * (Math.PI / 180));
  }

  /** A quick test of whether a sphere could touch the frame at all. */
  sees(view, radius) {
    if (view.z < -radius) return false;
    const reach = view.z * this.tanX + radius + 2;
    return Math.abs(view.x) <= reach && Math.abs(view.y) <= view.z * ((this.height * 0.5) / this.focal) + radius + 2;
  }
}

/** One thing to draw this frame, kept until everything is sorted by depth. */
class Draw {
  constructor(depth) {
    this.depth = depth;
    this.layer = 0;
    this.xs = null;
    this.ys = null;
    this.fill = 0;
    this.alpha = 1;
    this.outline = 0;
    this.sprite = null;
  }
}

/**
 * The painter: it takes world polygons, keeps them with their depth, and fills them back to front.
 * Canvas 2D has no depth buffer, so the sort is the depth buffer; polygons are small enough on
 * screen that the order of their centres is the order they belong in.
 */
export class Painter {
  constructor(ctx) {
    this.ctx = ctx;
    this.items = [];
    this.pool = [];
    this.used = 0;
    this.css = new Map();
    this.camera = null;
    this.layer = LAYER_WORLD;
  }

  begin(camera) {
    this.camera = camera;
    this.items.length = 0;
    this.used = 0;
    this.layer = LAYER_WORLD;
  }

  /** A pooled Draw, so a frame of two thousand polygons does not churn the heap. */
  take(depth) {
    let item = this.pool[this.used];
    if (item === undefined) {
      item = new Draw(depth);
      this.pool[this.used] = item;
    }
    this.used++;
    item.depth = depth;
    item.layer = this.layer;
    item.alpha = 1;
    item.outline = 0;
    item.sprite = null;
    return item;
  }

  /** Everything added until the next call goes in this layer. */
  setLayer(layer) {
    this.layer = layer;
  }

  /** A CSS colour for a packed RGB, remembered: setting fillStyle from a cached string is far cheaper. */
  colour(packed) {
    let s = this.css.get(packed);
    if (s === undefined) {
      s = `rgb(${(packed >> 16) & 255},${(packed >> 8) & 255},${packed & 255})`;
      if (this.css.size > 8192) this.css.clear();
      this.css.set(packed, s);
    }
    return s;
  }

  /** Clips a camera-space polygon against the near plane; returns the kept points or null. */
  clipNear(pts) {
    let inside = 0;
    for (const p of pts) if (p.z >= NEAR) inside++;
    if (inside === 0) return null;
    if (inside === pts.length) return pts;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const aIn = a.z >= NEAR;
      const bIn = b.z >= NEAR;
      if (aIn) out.push(a);
      if (aIn !== bIn) {
        const t = (NEAR - a.z) / (b.z - a.z);
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: NEAR });
      }
    }
    return out.length >= 3 ? out : null;
  }

  /**
   * Adds a world polygon. `packed` is its shaded colour, `alpha` its coverage, and `outline` is the
   * width of a stroke in the same colour, which is how the terrain lattice hides the hairline seams
   * between its quads and the cracks where one lattice step meets the next.
   */
  polygon(points, packed, alpha = 1, outline = 0, depthBias = 0) {
    const cam = this.camera;
    const view = [];
    let sum = 0;
    for (const p of points) {
      const v = cam.viewOf(p);
      view.push(v);
      sum += v.z;
    }
    const clipped = this.clipNear(view);
    if (clipped === null) return;
    const n = clipped.length;
    const xs = new Array(n);
    const ys = new Array(n);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = clipped[i];
      const x = cam.toScreenX(v);
      const y = cam.toScreenY(v);
      xs[i] = x;
      ys[i] = y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (maxX < -8 || minX > cam.width + 8 || maxY < -8 || minY > cam.height + 8) return;
    // A positive bias lifts a decal above the surface it is painted on, but it must never lift it
    // so far that it jumps in front of something genuinely close to the eye, so the bias can only
    // ever take a polygon part of the way in.
    const raw = sum / points.length;
    const item = this.take(depthBias > 0 ? Math.max(raw - depthBias, raw * 0.45) : raw - depthBias);
    item.xs = xs;
    item.ys = ys;
    item.fill = packed;
    item.alpha = alpha;
    item.outline = outline;
    this.items.push(item);
  }

  /** Adds something drawn in screen space at a world point: a cloud, a light, a glow. */
  sprite(centre, draw, depthBias = 0) {
    const v = this.camera.viewOf(centre);
    if (v.z < NEAR) return;
    const item = this.take(v.z - depthBias);
    item.sprite = { x: this.camera.toScreenX(v), y: this.camera.toScreenY(v), z: v.z, draw };
    this.items.push(item);
  }

  /** Sorts everything far-to-near, by layer first, and fills it. */
  flush() {
    const ctx = this.ctx;
    const items = this.items;
    items.sort((a, b) => (a.layer === b.layer ? b.depth - a.depth : a.layer - b.layer));
    let lastFill = -1;
    let lastAlpha = 1;
    for (const item of items) {
      if (item.sprite !== null) {
        if (lastAlpha !== 1) {
          ctx.globalAlpha = 1;
          lastAlpha = 1;
        }
        item.sprite.draw(ctx, item.sprite.x, item.sprite.y, item.sprite.z);
        lastFill = -1;
        continue;
      }
      if (item.alpha !== lastAlpha) {
        ctx.globalAlpha = item.alpha;
        lastAlpha = item.alpha;
      }
      const css = this.colour(item.fill);
      if (item.fill !== lastFill) {
        ctx.fillStyle = css;
        lastFill = item.fill;
      }
      const xs = item.xs;
      const ys = item.ys;
      ctx.beginPath();
      ctx.moveTo(xs[0], ys[0]);
      for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
      ctx.closePath();
      ctx.fill();
      if (item.outline > 0) {
        ctx.strokeStyle = css;
        ctx.lineWidth = item.outline;
        ctx.stroke();
      }
    }
    if (lastAlpha !== 1) ctx.globalAlpha = 1;
  }
}

/** A soft screen-space glow, used for gate markers, strobes and the landing lights. */
export function glowSprite(ctx, x, y, radius, rgb, alpha = 0.8) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`);
  g.addColorStop(0.45, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha * 0.32})`);
  g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}
