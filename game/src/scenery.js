// scenery.js — everything built by hand rather than grown by noise: Strip 07 and the race gates.
//
// The terrain lattice is 32 m at its finest, far too coarse to hold a runway edge, so the strip,
// its markings, its lights, the PAPI and the buildings are emitted here as their own polygons,
// a few centimetres above the levelled shelf. Gates are annuli of alternating segments, which is
// what makes them read as a gate at any size.

import { clamp, cross, dot, normalize, scale, sub, vec3, wrapHeading } from './math3d.js';
import { glowSprite } from './painter.js';

/** Paint and light colours, kept together so the airfield stays one palette. */
const PAINT_WHITE = [236, 238, 234];
const PAINT_YELLOW = [214, 182, 66];
const ASPHALT = [56, 58, 63];
const SHOULDER = [98, 95, 86];
const HANGAR_WALL = [146, 150, 156];
const HANGAR_ROOF = [92, 104, 118];
const GATE_ORANGE = [255, 138, 32];
const GATE_WHITE = [240, 244, 250];
const GATE_DONE = [96, 126, 112];

/** A 3x5 stencil for the digits painted on a threshold. */
const DIGIT_STENCIL = {
  0: ['111', '101', '101', '101', '111'],
  1: ['010', '110', '010', '010', '111'],
  2: ['111', '001', '111', '100', '111'],
  5: ['111', '100', '111', '001', '111'],
  7: ['111', '001', '010', '010', '010'],
};

/** Runway-local metres to a world point: `along` up the centreline, `across` right, `up` above the shelf. */
function at(runway, along, across, up = 0.12) {
  return vec3(
    runway.centre.x + runway.axis.x * along + runway.side.x * across,
    runway.elevation + up,
    runway.centre.z + runway.axis.z * along + runway.side.z * across,
  );
}

/**
 * A flat rectangle of paint or pavement, given in runway-local coordinates. The painter sorts by a
 * polygon's centre, so the slab is shaded for its own distance from the eye rather than the whole
 * runway's — a marking 200 m away must not be told it is 1.4 km away.
 */
function slab(painter, renderer, runway, eye, colour, a0, a1, c0, c1, up, boost = 0, lift = 26) {
  const mx = runway.centre.x + runway.axis.x * ((a0 + a1) * 0.5) + runway.side.x * ((c0 + c1) * 0.5);
  const mz = runway.centre.z + runway.axis.z * ((a0 + a1) * 0.5) + runway.side.z * ((c0 + c1) * 0.5);
  const distance = Math.hypot(eye.x - mx, eye.z - mz, eye.y - runway.elevation);
  painter.polygon(
    [at(runway, a0, c0, up), at(runway, a1, c0, up), at(runway, a1, c1, up), at(runway, a0, c1, up)],
    renderer.shade(colour, vec3(0, 1, 0), distance, boost),
    1,
    0,
    // Paint sits a good way above the pavement in the sort, because a marking is small and the
    // segment of asphalt it lies on is not: without the lift the segment's centre wins and the
    // markings vanish under their own runway.
    lift,
  );
}

/**
 * The paved surface, cut into segments along its length. One polygon 1,180 m long would be sorted
 * by its own middle, and every terrain quad nearer than that middle would be painted over the top
 * of it — which is how a runway disappears from under an aeroplane on final. The gravel shoulder
 * and the asphalt are cut on the *same* boundaries so that each pair sorts together and the lift
 * between them, not an accident of where their centres fell, decides which is on top.
 */
function pavement(painter, renderer, runway, eye, a0, a1, segments = 18) {
  const w = runway.width * 0.5;
  const span = (a1 - a0) / segments;
  for (let i = 0; i < segments; i++) {
    const from = a0 + i * span;
    const to = from + span + 0.06;
    slab(painter, renderer, runway, eye, SHOULDER, from - 26, to + 26, -w - 11, w + 11, 0.06, 0, 0.4);
    slab(painter, renderer, runway, eye, ASPHALT, from, to, -w, w, 0.12, 0, 1.6);
  }
}

/** A box with a gabled roof: the hangar, the hut, anything built. */
function building(painter, renderer, origin, forward, size, distance, wall, roof) {
  const right = normalize(cross(vec3(0, 1, 0), forward));
  const corner = (fx, rx, y) =>
    vec3(origin.x + forward.x * fx + right.x * rx, origin.y + y, origin.z + forward.z * fx + right.z * rx);
  const { length: L, width: W, height: H, ridge: R } = size;
  const walls = [
    [corner(-L, -W, 0), corner(L, -W, 0), corner(L, -W, H), corner(-L, -W, H)],
    [corner(L, W, 0), corner(-L, W, 0), corner(-L, W, H), corner(L, W, H)],
    [corner(L, -W, 0), corner(L, W, 0), corner(L, W, H), corner(L, -W, H)],
    [corner(-L, W, 0), corner(-L, -W, 0), corner(-L, -W, H), corner(-L, W, H)],
  ];
  const normals = [scale(right, -1), right, forward, scale(forward, -1)];
  for (let i = 0; i < walls.length; i++) {
    painter.polygon(walls[i], renderer.shade(wall, normals[i], distance), 1, 0, 1.4);
  }
  painter.polygon(
    [corner(-L, -W, H), corner(L, -W, H), corner(L, 0, H + R), corner(-L, 0, H + R)],
    renderer.shade(roof, normalize(vec3(-right.x, 0.8, -right.z)), distance),
    1,
    0,
    1.6,
  );
  painter.polygon(
    [corner(L, W, H), corner(-L, W, H), corner(-L, 0, H + R), corner(L, 0, H + R)],
    renderer.shade(roof, normalize(vec3(right.x, 0.8, right.z)), distance),
    1,
    0,
    1.6,
  );
}

/**
 * The PAPI's answer to the approach: how many of its four boxes are white. Two white and two red is
 * on the 3-degree slope, four white is high, four red is low and about to be embarrassing.
 */
export function papiSignal(position, runway) {
  const aim = at(runway, -runway.length * 0.5 + 300, 0, 0);
  const flat = Math.hypot(position.x - aim.x, position.z - aim.z);
  const up = position.y - runway.elevation;
  const angle = Math.atan2(up, Math.max(flat, 1)) * (180 / Math.PI);
  const steps = [2.5, 2.83, 3.17, 3.5];
  let white = 0;
  for (const s of steps) if (angle > s) white++;
  return { white, angle };
}

/** Strip 07: pavement, paint, lights, the PAPI, the windsock and the two buildings beside it. */
export function collectAirfield(painter, renderer, terrain, scene) {
  const runway = terrain.runway;
  const eye = scene.eye;
  const half = runway.length * 0.5;
  // How far the eye is from the middle of the field: used for culling and for the things whose
  // size does not vary along the strip. Each slab shades itself for its own distance.
  const fieldRange = Math.hypot(eye.x - runway.centre.x, eye.z - runway.centre.z);
  if (fieldRange > 9000) return;
  const w = runway.width * 0.5;

  // Pavement, with a gravel shoulder so it is not a rectangle floating on grass.
  pavement(painter, renderer, runway, eye, -half, half);

  // Centreline dashes up the whole strip.
  for (let a = -half + 36; a < half - 36; a += 54) {
    slab(painter, renderer, runway, eye, PAINT_WHITE, a, a + 30, -0.75, 0.75, 0.2);
  }
  // Threshold piano keys at the 07 end, and a plain bar at the far end.
  for (let i = -3; i <= 3; i++) {
    const c = i * 5.6;
    slab(painter, renderer, runway, eye, PAINT_WHITE, -half + 6, -half + 36, c - 1.5, c + 1.5, 0.2);
  }
  slab(painter, renderer, runway, eye, PAINT_WHITE, half - 10, half - 6, -w + 2, w - 2, 0.2);
  // Aiming point and touchdown-zone marks, 150 m, 300 m and 480 m in.
  for (const side of [-1, 1]) {
    slab(painter, renderer, runway, eye, PAINT_WHITE, -half + 290, -half + 336, side * 10 - 2.6, side * 10 + 2.6, 0.2);
    slab(painter, renderer, runway, eye, PAINT_WHITE, -half + 470, -half + 496, side * 14 - 2, side * 14 + 2, 0.2);
    slab(painter, renderer, runway, eye, PAINT_WHITE, -half + 150, -half + 176, side * 14 - 2, side * 14 + 2, 0.2);
  }
  // The runway number, painted so it reads to a pilot landing on 07.
  collectRunwayNumber(painter, renderer, runway, eye, runway.name, -half + 52);

  // Edge lights, green at the threshold, red at the stop end. The glow sprites are the expensive
  // part, so they only go on once the field is close enough for them to be worth anything.
  for (let a = -half; a <= half; a += 72) {
    for (const side of [-1, 1]) {
      const light = at(runway, a, side * (w + 2.4), 0.5);
      const colour = a < -half + 40 ? [86, 255, 140] : a > half - 40 ? [255, 92, 84] : [255, 236, 196];
      slab(painter, renderer, runway, eye, colour, a - 1.1, a + 1.1, side * (w + 1.6), side * (w + 3.2), 0.46, 0.9);
      if (fieldRange < 2600) {
        painter.sprite(
          light,
          (ctx, x, y, z) => glowSprite(ctx, x, y, clamp(260 / z, 2.5, 16), colour, 0.6),
          2,
        );
      }
    }
  }

  // The PAPI: four boxes left of the touchdown zone, lit for the slope the aeroplane is actually on.
  const papi = papiSignal(scene.aircraft ? scene.aircraft.position : eye, runway);
  for (let i = 0; i < 4; i++) {
    const colour = i < papi.white ? [250, 250, 244] : [255, 74, 62];
    const across = -(w + 20 + i * 7);
    const box = at(runway, -half + 300, across, 1.3);
    slab(painter, renderer, runway, eye, [48, 50, 54], -half + 296, -half + 302, across - 2.6, across + 2.6, 0.3);
    painter.polygon(
      [
        at(runway, -half + 297, across - 2.4, 0.4),
        at(runway, -half + 297, across + 2.4, 0.4),
        at(runway, -half + 297, across + 2.4, 2.1),
        at(runway, -half + 297, across - 2.4, 2.1),
      ],
      // The boxes face back down the approach, which is where a pilot reads them from.
      renderer.shade(colour, normalize(vec3(-runway.axis.x, 0.22, -runway.axis.z)), fieldRange, 1.1),
      1,
      0,
      1.8,
    );
    if (fieldRange < 4200) {
      painter.sprite(box, (ctx, x, y, z) => glowSprite(ctx, x, y, clamp(700 / z, 4, 30), colour, 0.72), 3);
    }
  }

  // Approach lights leading up to the threshold, the row you chase on short final.
  for (let i = 1; i <= 6; i++) {
    const a = -half - i * 58;
    slab(painter, renderer, runway, eye, [255, 244, 214], a - 1.6, a + 1.6, -5, 5, 0.42, 1);
    if (fieldRange < 3000) {
      painter.sprite(
        at(runway, a, 0, 0.9),
        (ctx, x, y, z) => glowSprite(ctx, x, y, clamp(420 / z, 3, 22), [255, 246, 220], 0.5),
        3,
      );
    }
  }

  collectWindsock(painter, renderer, runway, fieldRange, scene.time ?? 0);
  // The apron end of the field: a hangar, the strip's one hut, and the concrete they stand on.
  const apron = at(runway, half - 330, -(w + 86), 0);
  building(painter, renderer, apron, runway.axis, { length: 26, width: 17, height: 9.5, ridge: 4.6 }, fieldRange, HANGAR_WALL, HANGAR_ROOF);
  const hut = at(runway, half - 250, -(w + 46), 0);
  building(painter, renderer, hut, runway.axis, { length: 7, width: 6, height: 4.2, ridge: 1.8 }, fieldRange, [176, 168, 150], [120, 86, 70]);
  slab(painter, renderer, runway, eye, [74, 76, 80], half - 372, half - 214, -(w + 104), -(w + 20), 0.1);
}

/** The runway's number, stencilled on the pavement so it reads up the landing direction. */
function collectRunwayNumber(painter, renderer, runway, eye, name, baseAlong) {
  const cell = 5.2;
  const glyphs = [...name];
  const advance = 4 * cell; // three cells of glyph and one of spacing
  const width = glyphs.length * advance - cell;
  for (let g = 0; g < glyphs.length; g++) {
    const stencil = DIGIT_STENCIL[glyphs[g]];
    if (stencil === undefined) continue;
    const left = -width * 0.5 + g * advance;
    for (let row = 0; row < stencil.length; row++) {
      for (let col = 0; col < 3; col++) {
        if (stencil[row][col] !== '1') continue;
        // Row 0 is the top of the glyph, which is the far end of the painted number.
        const along = baseAlong + (stencil.length - 1 - row) * cell;
        const across = left + col * cell;
        slab(painter, renderer, runway, eye, PAINT_WHITE, along, along + cell * 0.94, across, across + cell * 0.94, 0.22);
      }
    }
  }
}

/** The windsock: the one instrument on the field, and it never lies about the wind. */
function collectWindsock(painter, renderer, runway, distance, time) {
  const base = at(runway, -runway.length * 0.5 + 120, -(runway.width * 0.5 + 34), 0);
  const height = 7.4;
  painter.polygon(
    [
      vec3(base.x - 0.3, base.y, base.z),
      vec3(base.x + 0.3, base.y, base.z),
      vec3(base.x + 0.3, base.y + height, base.z),
      vec3(base.x - 0.3, base.y + height, base.z),
    ],
    renderer.shade([180, 182, 186], vec3(0, 0.3, -0.9), distance),
    1,
    0,
    1.4,
  );
  const sway = Math.sin(time * 0.7) * 0.22;
  const dir = normalize(vec3(Math.cos(0.9 + sway), -0.12, Math.sin(0.9 + sway)));
  for (let i = 0; i < 4; i++) {
    const r0 = 1.5 - i * 0.26;
    const r1 = 1.5 - (i + 1) * 0.26;
    const a0 = vec3(base.x + dir.x * i * 1.6, base.y + height + dir.y * i * 1.6, base.z + dir.z * i * 1.6);
    const a1 = vec3(base.x + dir.x * (i + 1) * 1.6, base.y + height + dir.y * (i + 1) * 1.6, base.z + dir.z * (i + 1) * 1.6);
    const side = normalize(cross(dir, vec3(0, 1, 0)));
    const colour = i % 2 === 0 ? [240, 96, 54] : PAINT_WHITE;
    painter.polygon(
      [
        vec3(a0.x + side.x * r0, a0.y + r0, a0.z + side.z * r0),
        vec3(a1.x + side.x * r1, a1.y + r1, a1.z + side.z * r1),
        vec3(a1.x - side.x * r1, a1.y - r1, a1.z - side.z * r1),
        vec3(a0.x - side.x * r0, a0.y - r0, a0.z - side.z * r0),
      ],
      renderer.shade(colour, vec3(side.x, 0.4, side.z), distance, 0.1),
      1,
      0,
      1.5,
    );
  }
}

/** One race gate: an annulus of alternating segments, square to the line you are meant to fly. */
export function collectGate(painter, renderer, gate, scene) {
  const eye = scene.eye;
  const distance = Math.hypot(eye.x - gate.position.x, eye.z - gate.position.z, eye.y - gate.position.y);
  if (distance > 7600) return;
  // A gate already flown is of no further use to the pilot: it fades back rather than hanging in
  // the sky competing with the one that matters.
  const spent = gate.state === 'done';
  if (spent && distance > 2400) return;
  const fade = spent ? clamp(1 - distance / 2400, 0.12, 0.5) : 1;
  const n = normalize(gate.normal);
  // A supply-run marker lies flat on the ground, where the world's up axis is the gate's own
  // normal and cannot also be its reference: fall back to north for those.
  const reference = Math.abs(n.y) > 0.98 ? vec3(0, 0, 1) : vec3(0, 1, 0);
  const up = normalize(sub(reference, scale(n, dot(reference, n))));
  const right = normalize(cross(up, n));
  const segments = 24;
  const inner = gate.radius;
  const outer = gate.radius * 1.14;
  const live = gate.state === 'next';
  const pulse = live ? 0.55 + 0.45 * Math.sin((scene.time ?? 0) * 4.2) : 0;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const ring = (r, a) =>
      vec3(
        gate.position.x + (right.x * Math.cos(a) + up.x * Math.sin(a)) * r,
        gate.position.y + (right.y * Math.cos(a) + up.y * Math.sin(a)) * r,
        gate.position.z + (right.z * Math.cos(a) + up.z * Math.sin(a)) * r,
      );
    const base = gate.state === 'done' ? GATE_DONE : i % 2 === 0 ? GATE_ORANGE : GATE_WHITE;
    const boost = live ? 0.45 + pulse * 0.5 : gate.state === 'done' ? -0.1 : 0.12;
    painter.polygon(
      [ring(inner, a0), ring(outer, a0), ring(outer, a1), ring(inner, a1)],
      renderer.shade(base, n, distance, boost),
      fade,
      0.9,
      2.4,
    );
  }
  // Four corner tabs, so the gate still reads as a gate when it is only a few pixels across.
  for (let i = 0; i < (spent ? 0 : 4); i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    // The tabs have to touch the hoop. Floating them clear of it reads as four loose squares.
    const r = outer * 1.04;
    const tab = vec3(
      gate.position.x + (right.x * Math.cos(a) + up.x * Math.sin(a)) * r,
      gate.position.y + (right.y * Math.cos(a) + up.y * Math.sin(a)) * r,
      gate.position.z + (right.z * Math.cos(a) + up.z * Math.sin(a)) * r,
    );
    const s = gate.radius * 0.1;
    painter.polygon(
      [
        vec3(tab.x - right.x * s - up.x * s, tab.y - right.y * s - up.y * s, tab.z - right.z * s - up.z * s),
        vec3(tab.x + right.x * s - up.x * s, tab.y + right.y * s - up.y * s, tab.z + right.z * s - up.z * s),
        vec3(tab.x + right.x * s + up.x * s, tab.y + right.y * s + up.y * s, tab.z + right.z * s + up.z * s),
        vec3(tab.x - right.x * s + up.x * s, tab.y - right.y * s + up.y * s, tab.z - right.z * s + up.z * s),
      ],
      renderer.shade(live ? GATE_ORANGE : GATE_WHITE, n, distance, live ? 0.7 : 0.1),
      1,
      0,
      2.6,
    );
  }
  if (live) {
    painter.sprite(
      gate.position,
      (ctx, x, y, z) => glowSprite(ctx, x, y, clamp((gate.radius * 2.6 * renderer.camera.focal) / z, 14, 420), GATE_ORANGE, 0.17 + pulse * 0.1),
      -4,
    );
  }
}

/** The bearing from a point to a gate, for the HUD's steering cue. */
export function bearingTo(from, target) {
  return wrapHeading(Math.atan2(target.x - from.x, target.z - from.z) * (180 / Math.PI));
}

/** The slope, in degrees, from a point down to a target: positive when the target is below. */
export function slopeTo(from, target) {
  const flat = Math.hypot(target.x - from.x, target.z - from.z);
  return Math.atan2(from.y - target.y, Math.max(flat, 1)) * (180 / Math.PI);
}
