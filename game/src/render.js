// render.js — the scene: sky, sun, cloud, ground, water, forest, and the order it all goes in.
//
// This module decides what the world looks like; painter.js does the actual projecting and filling.
// Terrain is sampled on five concentric lattices so the near ground is fine and the far ridges are
// cheap, which is what keeps a 1280x720 frame inside a frame's time budget, and everything is faded
// into one haze colour with distance so the valley reads as a single piece of weather.

import { MATERIAL, PALETTE, PALETTE_ALT, WATER_LEVEL } from './terrain.js';
import { clamp, cross, dot, hash2, mix, normalize, smoothstep, sub, toLocal, vec3 } from './math3d.js';
import { Camera, LAYER_AIRCRAFT, LAYER_WORLD, Painter, packRGB } from './painter.js';
import { collectAirfield, collectGate } from './scenery.js';
import { collectAircraft } from './aircraft.js';

/** Where the sun stands over Hollowmere: high, and over the left shoulder on runway heading. */
export const SUN = normalize(vec3(-0.46, 0.70, 0.55));

/** How the sky is coloured, from the zenith down into the haze on the horizon. */
const SKY_ZENITH = [26, 72, 142];
const SKY_MID = [96, 150, 206];
const SKY_HAZE = [189, 211, 226];
/** The flat colour the world fades into, and the colour of ground past the last lattice. */
const HAZE = [182, 203, 217];
const FAR_GROUND = [150, 171, 170];
/** Open water, shallow and deep. */
const WATER_SHALLOW = [86, 146, 150];
const WATER_DEEP = [26, 68, 96];

/** How far the eye reaches before everything is haze. */
const VISIBILITY = 7200;

/** The terrain lattices: a step in metres and the ring of distance each one covers. */
const LATTICE = [
  { step: 32, from: 0, to: 400 },
  { step: 64, from: 400, to: 980 },
  { step: 128, from: 980, to: 2080 },
  { step: 256, from: 2080, to: 4200 },
  { step: 512, from: 4200, to: 7400 },
];

/** A seeded field of fair-weather cloud, each puff a handful of soft discs. */
function buildClouds(seed) {
  const clouds = [];
  for (let i = 0; i < 46; i++) {
    const a = hash2(i, 3, seed + 101) * Math.PI * 2;
    const r = 1200 + hash2(i, 7, seed + 211) * 7400;
    const puffs = [];
    const lobes = 4 + Math.floor(hash2(i, 11, seed + 307) * 5);
    for (let k = 0; k < lobes; k++) {
      puffs.push({
        dx: (hash2(i * 13 + k, 17, seed + 401) - 0.5) * 460,
        dy: (hash2(i * 17 + k, 23, seed + 503) - 0.5) * 90,
        dz: (hash2(i * 19 + k, 29, seed + 601) - 0.5) * 460,
        r: 110 + hash2(i * 23 + k, 31, seed + 701) * 190,
      });
    }
    clouds.push({ x: Math.sin(a) * r, y: 1250 + hash2(i, 37, seed + 809) * 900, z: Math.cos(a) * r, puffs });
  }
  return clouds;
}

/** The whole picture: sky, ground, water, forest, airfield, gates and the aeroplane itself. */
export class Renderer {
  constructor(canvas, terrain) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.terrain = terrain;
    this.camera = new Camera(canvas.width, canvas.height);
    this.painter = new Painter(this.ctx);
    this.clouds = buildClouds(terrain.seed);
    this.stats = { polygons: 0, trees: 0 };
  }

  /** Shades a surface colour by the sun and the haze, and packs it for the painter. */
  shade(base, normal, distance, boost = 0) {
    const lambert = clamp(dot(normal, SUN), 0, 1);
    const sky = 0.3 + 0.18 * clamp(normal.y, 0, 1);
    // The ceiling matters: without it a sunlit rock face washes out to paper white and the whole
    // valley loses its material.
    const light = clamp(sky + lambert * 0.78 + boost, 0, 1.24);
    const fog = 1 - Math.exp(-distance / VISIBILITY);
    const f = clamp(fog * 1.05, 0, 0.94);
    return packRGB(mix(base[0] * light, HAZE[0], f), mix(base[1] * light, HAZE[1], f), mix(base[2] * light, HAZE[2], f));
  }

  /** The sky, drawn across the frame along the axis that the horizon is perpendicular to. */
  drawSky(camera) {
    const ctx = this.ctx;
    const up = toLocal(camera.basis, vec3(0, 1, 0));
    // The horizon is the set of view directions square to the world's up axis, which on screen is
    // the line up.x*(x-cx) - up.y*(y-cy) + up.z*f = 0. Its screen normal points at the zenith.
    let nx = up.x;
    let ny = -up.y;
    const n = Math.hypot(nx, ny);
    if (n < 1e-4) {
      // Straight up or straight down: there is no horizon in frame, so the frame is one or the other.
      ctx.fillStyle = up.z > 0 ? `rgb(${SKY_ZENITH.join(',')})` : `rgb(${FAR_GROUND.join(',')})`;
      ctx.fillRect(0, 0, camera.width, camera.height);
      this.drawSun(camera);
      return;
    }
    nx /= n;
    ny /= n;
    const span = Math.hypot(camera.width, camera.height);
    // How far the horizon line sits from the middle of the frame, in pixels.
    const offset = (up.z * camera.focal) / n;
    const mx = camera.cx - nx * offset;
    const my = camera.cy - ny * offset;
    const g = ctx.createLinearGradient(mx + nx * span, my + ny * span, mx - nx * span * 0.22, my - ny * span * 0.22);
    g.addColorStop(0, `rgb(${SKY_ZENITH.join(',')})`);
    g.addColorStop(0.42, `rgb(${SKY_MID.join(',')})`);
    g.addColorStop(0.86, `rgb(${SKY_HAZE.join(',')})`);
    g.addColorStop(1, `rgb(${SKY_HAZE.join(',')})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, camera.width, camera.height);
    // Past the last lattice there is still ground: a flat wash on the far side of the horizon.
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(mx - ny * span * 2, my + nx * span * 2);
    ctx.lineTo(mx + ny * span * 2, my - nx * span * 2);
    ctx.lineTo(mx + ny * span * 2 - nx * span * 2, my - nx * span * 2 - ny * span * 2);
    ctx.lineTo(mx - ny * span * 2 - nx * span * 2, my + nx * span * 2 - ny * span * 2);
    ctx.closePath();
    const gg = ctx.createLinearGradient(mx, my, mx - nx * span * 0.42, my - ny * span * 0.42);
    gg.addColorStop(0, `rgb(${HAZE.join(',')})`);
    gg.addColorStop(1, `rgb(${FAR_GROUND.join(',')})`);
    ctx.fillStyle = gg;
    ctx.fill();
    ctx.restore();
    this.drawSun(camera);
  }

  /** The sun's disc and the glow around it, when it is in front of the eye. */
  drawSun(camera) {
    const v = toLocal(camera.basis, SUN);
    if (v.z <= 0.05) return;
    const x = camera.cx + (v.x * camera.focal) / v.z;
    const y = camera.cy - (v.y * camera.focal) / v.z;
    const ctx = this.ctx;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 340);
    glow.addColorStop(0, 'rgba(255,250,228,0.95)');
    glow.addColorStop(0.08, 'rgba(255,243,206,0.55)');
    glow.addColorStop(0.4, 'rgba(255,240,205,0.16)');
    glow.addColorStop(1, 'rgba(255,240,205,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 340, y - 340, 680, 680);
  }

  /** Fair-weather cloud, drawn after the sky and before the ground so the ridges always win. */
  drawClouds(camera) {
    const ctx = this.ctx;
    for (const cloud of this.clouds) {
      const centre = vec3(cloud.x, cloud.y, cloud.z);
      const v = camera.viewOf(centre);
      if (v.z < 200 || !camera.sees(v, 700)) continue;
      const fade = clamp(1 - v.z / 11000, 0.12, 1) * 0.86;
      for (const puff of cloud.puffs) {
        const p = camera.viewOf(vec3(cloud.x + puff.dx, cloud.y + puff.dy, cloud.z + puff.dz));
        if (p.z < 120) continue;
        const r = (puff.r * camera.focal) / p.z;
        if (r < 1.5) continue;
        const x = camera.cx + (p.x * camera.focal) / p.z;
        const y = camera.cy - (p.y * camera.focal) / p.z;
        const g = ctx.createRadialGradient(x, y - r * 0.2, r * 0.1, x, y, r);
        g.addColorStop(0, `rgba(255,255,255,${0.93 * fade})`);
        g.addColorStop(0.55, `rgba(242,246,252,${0.6 * fade})`);
        g.addColorStop(1, 'rgba(226,235,244,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /** The ground: five lattices of quads, shaded by material, with the lake laid over the hollows. */
  collectTerrain(camera) {
    const terrain = this.terrain;
    const painter = this.painter;
    const eye = camera.position;
    for (const band of LATTICE) {
      const step = band.step;
      const i0 = Math.floor((eye.x - band.to) / step);
      const i1 = Math.ceil((eye.x + band.to) / step);
      const k0 = Math.floor((eye.z - band.to) / step);
      const k1 = Math.ceil((eye.z + band.to) / step);
      for (let k = k0; k <= k1; k++) {
        for (let i = i0; i <= i1; i++) {
          const x0 = i * step;
          const z0 = k * step;
          const cxp = x0 + step * 0.5;
          const czp = z0 + step * 0.5;
          const d = Math.hypot(cxp - eye.x, czp - eye.z);
          if (d < band.from || d >= band.to) continue;
          const h00 = terrain.gridHeight(i, k, step);
          const h10 = terrain.gridHeight(i + 1, k, step);
          const h01 = terrain.gridHeight(i, k + 1, step);
          const h11 = terrain.gridHeight(i + 1, k + 1, step);
          const mid = (h00 + h10 + h01 + h11) * 0.25;
          const view = camera.viewOf(vec3(cxp, mid, czp));
          if (!camera.sees(view, step * 1.3 + 40)) continue;
          const normal = normalize(
            vec3(((h00 + h01 - h10 - h11) * 0.5) / step, 1, ((h00 + h10 - h01 - h11) * 0.5) / step),
          );
          const slope = clamp(1 - normal.y, 0, 1);
          if (mid > WATER_LEVEL - 1) {
            const material = terrain.materialAt(cxp, czp, mid, slope);
            const tint = terrain.tintAt(cxp, czp);
            const a = PALETTE[material];
            const b = PALETTE_ALT[material];
            const base = [mix(a[0], b[0], tint), mix(a[1], b[1], tint), mix(a[2], b[2], tint)];
            const grain = (hash2(i, k, terrain.seed + 909) - 0.5) * (material === MATERIAL.ASPHALT ? 0.03 : 0.09);
            painter.polygon(
              [vec3(x0, h00, z0), vec3(x0 + step, h10, z0), vec3(x0 + step, h11, z0 + step), vec3(x0, h01, z0 + step)],
              this.shade(base, normal, view.z, grain),
              1,
              // A hairline stroke in the fill's own colour hides the seams between lattice quads,
              // and the wider one hides the crack where a coarse lattice meets a finer one.
              step <= 64 ? 1.1 : 1.8,
            );
          }
          if (mid < WATER_LEVEL + 2.5 || h00 < WATER_LEVEL || h11 < WATER_LEVEL) {
            this.collectWaterCell(camera, x0, z0, step, mid, view.z);
          }
        }
      }
    }
  }

  /** One cell of lake: deep water where the bed falls away, with the sun's glitter on it. */
  collectWaterCell(camera, x0, z0, step, bed, distance) {
    const depth = clamp((WATER_LEVEL - bed) / 48, 0, 1);
    if (depth <= 0.002) return;
    const base = [
      mix(WATER_SHALLOW[0], WATER_DEEP[0], depth),
      mix(WATER_SHALLOW[1], WATER_DEEP[1], depth),
      mix(WATER_SHALLOW[2], WATER_DEEP[2], depth),
    ];
    // A ripple normal, so the glitter lies in a path toward the sun instead of a flat sheet.
    const wobble = (hash2(Math.round(x0 / step), Math.round(z0 / step), this.terrain.seed + 77) - 0.5) * 0.3;
    const normal = normalize(vec3(wobble, 1, wobble * 0.6));
    const toEye = normalize(sub(camera.position, vec3(x0 + step * 0.5, WATER_LEVEL, z0 + step * 0.5)));
    const half = normalize(vec3(SUN.x + toEye.x, SUN.y + toEye.y, SUN.z + toEye.z));
    const spec = Math.pow(clamp(dot(normal, half), 0, 1), 42) * 1.25;
    this.painter.polygon(
      [
        vec3(x0, WATER_LEVEL, z0),
        vec3(x0 + step, WATER_LEVEL, z0),
        vec3(x0 + step, WATER_LEVEL, z0 + step),
        vec3(x0, WATER_LEVEL, z0 + step),
      ],
      this.shade(base, normal, distance, spec),
      clamp(0.55 + depth * 0.5, 0, 1),
      1.2,
      0.4,
    );
  }

  /** The pine forest: each tree a lit crown and a trunk, turned to face the eye. */
  collectTrees(camera) {
    const painter = this.painter;
    const eye = camera.position;
    // The higher you are the further the forest is worth drawing, because more of it is in frame.
    const reach = clamp(620 + eye.y * 0.85, 620, 1500);
    const trees = this.terrain.treesNear(eye.x, eye.z, reach);
    this.stats.trees = trees.length;
    for (const tree of trees) {
      const base = vec3(tree.x, tree.ground, tree.z);
      const view = camera.viewOf(base);
      if (!camera.sees(view, tree.height + tree.radius) || view.z > reach) continue;
      const side = normalize(cross(vec3(0, 1, 0), sub(base, eye)));
      const r = tree.radius;
      const lit = 0.6 + tree.tint * 0.3;
      const crown =
        tree.kind === 0 ? [34 + lit * 26, 74 + lit * 44, 44 + lit * 20] : [58 + lit * 30, 92 + lit * 40, 40 + lit * 22];
      const trunk = [52 + lit * 14, 38 + lit * 12, 28 + lit * 9];
      const top = vec3(tree.x, tree.ground + tree.height, tree.z);
      const skirt = tree.ground + tree.height * (tree.kind === 0 ? 0.3 : 0.45);
      painter.polygon(
        [
          vec3(tree.x - side.x * r * 0.26, tree.ground, tree.z - side.z * r * 0.26),
          vec3(tree.x + side.x * r * 0.26, tree.ground, tree.z + side.z * r * 0.26),
          vec3(tree.x + side.x * r * 0.2, skirt, tree.z + side.z * r * 0.2),
          vec3(tree.x - side.x * r * 0.2, skirt, tree.z - side.z * r * 0.2),
        ],
        this.shade(trunk, vec3(0, 0.3, 0.95), view.z),
        1,
        0,
        1.2,
      );
      painter.polygon(
        [
          vec3(tree.x - side.x * r, skirt, tree.z - side.z * r),
          vec3(tree.x + side.x * r, skirt, tree.z + side.z * r),
          top,
        ],
        this.shade(crown, normalize(vec3(side.z * 0.4, 0.78, -side.x * 0.4)), view.z),
        1,
        0,
        1.6,
      );
      if (tree.kind === 1) {
        // A broadleaf gets a second, taller crown so it does not read as a pine.
        painter.polygon(
          [
            vec3(tree.x - side.x * r * 0.78, skirt + tree.height * 0.26, tree.z - side.z * r * 0.78),
            vec3(tree.x + side.x * r * 0.78, skirt + tree.height * 0.26, tree.z + side.z * r * 0.78),
            vec3(tree.x, tree.ground + tree.height * 1.12, tree.z),
          ],
          this.shade(crown, vec3(0, 1, 0), view.z, 0.08),
          1,
          0,
          2,
        );
      }
    }
  }

  /**
   * Draws one frame. `scene` carries the aeroplane, the camera placement the view mode chose, the
   * gates still to be flown and the clock, and nothing else: the renderer owns no game state.
   */
  renderFrame(scene) {
    const camera = this.camera;
    camera.setLens(scene.fov ?? 66);
    camera.place(scene.eye, scene.basis);
    this.drawSky(camera);
    this.drawClouds(camera);
    const painter = this.painter;
    painter.begin(camera);
    this.collectTerrain(camera);
    this.collectTrees(camera);
    collectAirfield(painter, this, this.terrain, scene);
    for (const gate of scene.gates ?? []) collectGate(painter, this, gate, scene);
    if (scene.showAircraft) {
      painter.setLayer(LAYER_AIRCRAFT);
      collectAircraft(painter, this, scene.aircraft, scene);
      painter.setLayer(LAYER_WORLD);
    }
    painter.flush();
    this.stats.polygons = painter.items.length;
  }
}

/** Smoothly fades a value with distance, for callers that want the renderer's own haze curve. */
export function hazeAt(distance) {
  return smoothstep(distance / VISIBILITY);
}
