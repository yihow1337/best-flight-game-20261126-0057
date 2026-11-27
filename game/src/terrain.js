// terrain.js — Hollowmere Basin: the heightfield, the lake, the pine forest and Strip 07.
//
// Everything is a pure function of the seed, so the same seed always builds the same valley: that is
// what makes ?seed=7 screenshots reproducible and what lets the mission place its rings over real
// ground. Heights are metres above the lake, which sits at y = 0.

import { clamp, hash2, mix, smoothstep, wrapHeading, RAD } from './math3d.js';

/** The lake's surface, and so the zero of the altimeter's terrain. */
export const WATER_LEVEL = 0;

/** Where the ground is grass, rock or snow, as the renderer shades it. */
export const MATERIAL = {
  SAND: 0,
  GRASS: 1,
  FOREST: 2,
  ROCK: 3,
  SNOW: 4,
  ASPHALT: 5,
};

/**
 * Two colours for each material, before the sun and the haze touch them. The renderer mixes
 * between them with the terrain's own slow tint, so a hillside is patchy the way a hillside is,
 * instead of one flat green.
 */
export const PALETTE = [
  [198, 180, 132], // shoreline sand
  [116, 142, 78], // valley grass
  [52, 88, 56], // forest floor
  [104, 99, 92], // bare rock
  [226, 233, 240], // snow
  [62, 63, 68], // asphalt
];

export const PALETTE_ALT = [
  [176, 156, 112], // wet sand
  [86, 118, 62], // meadow, greener and darker
  [40, 70, 48], // deep timber
  [132, 122, 110], // sunlit scree
  [206, 216, 228], // shadowed snow
  [70, 72, 78], // worn asphalt
];

/** Smoothed value noise in [0, 1] on a unit lattice. */
function valueNoise(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const u = smoothstep(x - ix);
  const v = smoothstep(z - iz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return mix(mix(a, b, u), mix(c, d, u), v);
}

/** Layered noise in [0, 1]: the rolling shape of the valley floor. */
function fbm(x, z, seed, octaves, wavelength) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let freq = 1 / wavelength;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, z * freq, seed + i * 1013);
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

/** Ridged noise in [0, 1]: sharp crests, the shape mountains actually have. */
function ridged(x, z, seed, octaves, wavelength) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let freq = 1 / wavelength;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise(x * freq, z * freq, seed + i * 7919);
    const crest = 1 - Math.abs(n * 2 - 1);
    const shaped = crest * crest * weight;
    sum += amp * shaped;
    norm += amp;
    weight = clamp(shaped * 1.6, 0.2, 1);
    amp *= 0.52;
    freq *= 2.13;
  }
  return sum / norm;
}

/** One pine or one broadleaf standing on the hillside. */
class Tree {
  constructor(x, z, ground, height, radius, kind, tint) {
    this.x = x;
    this.z = z;
    this.ground = ground;
    this.height = height;
    this.radius = radius;
    this.kind = kind; // 0 pine, 1 broadleaf
    this.tint = tint;
  }
}

/** The bush strip the sortie starts and ends on, with the numbers the HUD quotes. */
export class Runway {
  constructor(elevation) {
    this.name = '07';
    this.heading = 70; // degrees true, and so the number painted on the threshold
    this.length = 1180;
    this.width = 46;
    this.elevation = elevation;
    this.centre = { x: 0, z: 0 };
    const a = this.heading * RAD;
    this.axis = { x: Math.sin(a), z: Math.cos(a) }; // along the takeoff run
    this.side = { x: Math.cos(a), z: -Math.sin(a) }; // across it, to the right
    this.threshold = {
      x: this.centre.x - this.axis.x * this.length * 0.5,
      z: this.centre.z - this.axis.z * this.length * 0.5,
    };
    this.stopEnd = {
      x: this.centre.x + this.axis.x * this.length * 0.5,
      z: this.centre.z + this.axis.z * this.length * 0.5,
    };
  }

  /** A world point in runway coordinates: `along` up the centreline, `across` to the right, both metres. */
  localOf(x, z) {
    const dx = x - this.centre.x;
    const dz = z - this.centre.z;
    return {
      along: dx * this.axis.x + dz * this.axis.z,
      across: dx * this.side.x + dz * this.side.z,
    };
  }

  /** Whether a point is on the paved surface. */
  contains(x, z) {
    const l = this.localOf(x, z);
    return Math.abs(l.along) <= this.length * 0.5 && Math.abs(l.across) <= this.width * 0.5;
  }
}

/** Hollowmere Basin: a seeded valley of mountains, water, forest and one airstrip. */
export class Terrain {
  constructor(seed = 7) {
    this.seed = seed | 0;
    this.fieldElevation = 38;
    this.runway = new Runway(this.fieldElevation);
    this.lake = { x: -1320, z: 1460, radius: 940, depth: 86 };
    this.snowLine = 620;
    this.treeLine = 430;
    this.cache = new Map();
    this.treeCells = new Map();
    this.peaks = this.surveyPeaks();
  }

  /**
   * How open the ground is in a given direction: 1 straight up or down the valley, 0 out across the
   * ridges. Hollowmere is a through-valley lying on 07/25, which is the only reason anyone could
   * put a strip here — an approach to 07 runs up open ground with the peaks standing either side.
   */
  corridor(x, z) {
    const bearing = Math.atan2(x, z);
    const along = Math.abs(Math.cos(bearing - this.runway.heading * RAD));
    return smoothstep((along - 0.74) / 0.26);
  }

  /** The raw ground before the lake is carved and the strip is levelled. */
  rawHeight(x, z) {
    const seed = this.seed;
    const d = Math.sqrt(x * x + z * z);
    const open = this.corridor(x, z);
    // The mountains start further out and stand lower along the valley's own axis.
    const basin = smoothstep((d - (1150 + open * 2500)) / 2100);
    // The valley floor flattens out along the corridor, which is what leaves an approach to 07
    // clear of rising ground instead of running into a hummock a kilometre short of the threshold.
    const relief2d = 46 * fbm(x, z, seed + 11, 4, 520) + 14 * fbm(x, z, seed + 23, 3, 130);
    const floor = 28 + relief2d * (1 - open * 0.64);
    const relief = ridged(x, z, seed + 37, 5, 1750);
    const detail = 0.82 + 0.36 * fbm(x, z, seed + 51, 3, 240);
    const mountain = 40 + 1450 * relief * relief * detail * (1 - open * 0.66);
    let h = mix(floor, mountain, basin);
    // A shoulder of foothills so the valley floor does not meet the peaks in a wall.
    h += 90 * smoothstep((d - (900 + open * 1800)) / 900) * fbm(x, z, seed + 67, 3, 380);
    return h;
  }

  /** A slow wash over the ground, so grass and forest are patchy rather than painted flat. */
  tintAt(x, z) {
    return fbm(x, z, this.seed + 149, 3, 340);
  }

  /** The ground as it is flown over: lake bed carved out, airstrip shelf levelled flat. */
  heightAt(x, z) {
    let h = this.rawHeight(x, z);
    // The lake is a bed blended in, not a depth subtracted: subtracting leaves the lake dry
    // wherever the surrounding ground happens to have come out high.
    const lake = this.lake;
    const ld = Math.sqrt((x - lake.x) ** 2 + (z - lake.z) ** 2);
    const bowl = 1 - smoothstep((ld - lake.radius * 0.5) / (lake.radius * 0.66));
    if (bowl > 0.001) {
      const bed = -lake.depth + 24 * fbm(x, z, this.seed + 131, 2, 220);
      h = mix(h, bed, smoothstep(bowl * 1.25));
    }
    const r = this.runway;
    const l = r.localOf(x, z);
    const shelf =
      (1 - smoothstep((Math.abs(l.along) - r.length * 0.52) / 420)) *
      (1 - smoothstep((Math.abs(l.across) - 150) / 320));
    h = mix(h, r.elevation, smoothstep(shelf));
    return h;
  }

  /** heightAt on a lattice, remembered: the renderer samples the same corners every frame. */
  gridHeight(ix, iz, step) {
    const key = (ix & 0x3fff) * 0x400000 + (iz & 0x3fff) * 0x40 + (Math.log2(step) & 0x3f);
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const h = this.heightAt(ix * step, iz * step);
    if (this.cache.size > 240000) this.cache.clear();
    this.cache.set(key, h);
    return h;
  }

  /** The upward normal of the ground, by finite difference. */
  normalAt(x, z, span = 6) {
    const hx = this.heightAt(x + span, z) - this.heightAt(x - span, z);
    const hz = this.heightAt(x, z + span) - this.heightAt(x, z - span);
    const nx = -hx / (2 * span);
    const nz = -hz / (2 * span);
    const n = Math.sqrt(nx * nx + nz * nz + 1);
    return { x: nx / n, y: 1 / n, z: nz / n };
  }

  /** How steep the ground is, 0 flat to 1 cliff. */
  slopeAt(x, z, span = 8) {
    return clamp(1 - this.normalAt(x, z, span).y, 0, 1);
  }

  /** Which material covers a patch of ground, from its height and its steepness. */
  materialAt(x, z, h, slope) {
    // The strip itself is not a material: scenery.js lays the pavement down with crisp edges, which
    // a 32 m lattice could never give it.
    if (h < WATER_LEVEL + 7) return MATERIAL.SAND;
    const snow = this.snowLine + 150 * (fbm(x, z, this.seed + 83, 2, 300) - 0.5);
    if (h > snow && slope < 0.66) return MATERIAL.SNOW;
    // Steep ground sheds its soil: the rock shows through on anything the trees cannot hold.
    if (slope > 0.3 + 0.14 * fbm(x, z, this.seed + 97, 2, 180) || h > this.treeLine + 120) return MATERIAL.ROCK;
    if (h > 120 && slope > 0.1) return MATERIAL.FOREST;
    return fbm(x, z, this.seed + 113, 2, 260) > 0.52 ? MATERIAL.FOREST : MATERIAL.GRASS;
  }

  /** Whether water covers a patch: the lake, and any hollow below its surface. */
  isWater(x, z) {
    return this.heightAt(x, z) < WATER_LEVEL;
  }

  /** The trees of one 170 m cell, grown once and kept. */
  treesInCell(cx, cz) {
    const key = (cx & 0xffff) * 65536 + (cz & 0xffff);
    const hit = this.treeCells.get(key);
    if (hit !== undefined) return hit;
    const cell = 170;
    const trees = [];
    const n = Math.floor(hash2(cx, cz, this.seed + 601) * 5);
    for (let i = 0; i < n; i++) {
      const rx = hash2(cx * 7 + i, cz * 13 + 5, this.seed + 701);
      const rz = hash2(cx * 11 + i, cz * 3 + 9, this.seed + 809);
      const x = (cx + rx) * cell;
      const z = (cz + rz) * cell;
      const ground = this.heightAt(x, z);
      if (ground < WATER_LEVEL + 8 || ground > this.treeLine) continue;
      if (this.slopeAt(x, z) > 0.46) continue;
      const r = this.runway.localOf(x, z);
      if (Math.abs(r.along) < 860 && Math.abs(r.across) < 170) continue;
      const roll = hash2(cx * 17 + i, cz * 19 + 3, this.seed + 907);
      const kind = roll > 0.78 ? 1 : 0;
      const height = kind === 0 ? 14 + roll * 20 : 9 + roll * 9;
      trees.push(new Tree(x, z, ground, height, kind === 0 ? 3.4 + roll * 2.2 : 4.6 + roll * 2.4, kind, roll));
    }
    if (this.treeCells.size > 6000) this.treeCells.clear();
    this.treeCells.set(key, trees);
    return trees;
  }

  /** Every tree within `radius` of a point, for the renderer to sort and draw. */
  treesNear(x, z, radius) {
    const cell = 170;
    const out = [];
    const c0x = Math.floor((x - radius) / cell);
    const c1x = Math.floor((x + radius) / cell);
    const c0z = Math.floor((z - radius) / cell);
    const c1z = Math.floor((z + radius) / cell);
    for (let cz = c0z; cz <= c1z; cz++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        for (const tree of this.treesInCell(cx, cz)) {
          if ((tree.x - x) ** 2 + (tree.z - z) ** 2 <= radius * radius) out.push(tree);
        }
      }
    }
    return out;
  }

  /** The three highest summits around the basin, so the briefing can name the ridge you must clear. */
  surveyPeaks() {
    const found = [];
    for (let a = 0; a < 24; a++) {
      const ang = (a / 24) * Math.PI * 2;
      let best = null;
      for (let r = 2300; r <= 3600; r += 180) {
        const x = Math.sin(ang) * r;
        const z = Math.cos(ang) * r;
        const h = this.heightAt(x, z);
        if (best === null || h > best.h) best = { x, z, h, bearing: wrapHeading(ang * (180 / Math.PI)) };
      }
      if (best) found.push(best);
    }
    found.sort((p, q) => q.h - p.h);
    return found.slice(0, 3);
  }
}
