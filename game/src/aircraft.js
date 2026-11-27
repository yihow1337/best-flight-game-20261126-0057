// aircraft.js — the Kestrel VX-2 as geometry: an octagonal monocoque, a cambered low wing, a
// bubble canopy and control surfaces that actually move when the stick does.
//
// The mesh is built once in body coordinates (+x right wing, +y canopy, +z nose) and transformed
// each frame. Faces are never back-face culled; their normals are simply turned toward the eye, so
// a winding mistake can never punch a hole in the aeroplane, and the painter's depth sort does the
// rest. Faces carrying a `surface` name are rotated about their hinge by the pilot's input, which
// is what makes the chase view show an aileron going up as the aeroplane rolls.

import { clamp, cross, dot, length, normalize, scale, sub, vec3, RAD } from './math3d.js';
import { glowSprite } from './painter.js';

/** The livery: a cream monocoque, a hot orange cheat line, grey metal and smoked glass. */
const SKIN = [226, 228, 230];
const BELLY = [176, 182, 190];
const STRIPE = [234, 98, 36];
const PANEL = [88, 92, 99];
const METAL = [164, 169, 176];
const GLASS = [132, 176, 206];
const TYRE = [40, 41, 44];
const PROP_DARK = [46, 47, 52];
const BLADE_TIP = [226, 196, 72];

/** The fuselage's octagonal stations: z along the body, the half width and the top and bottom lines. */
const STATIONS = [
  { z: 4.22, w: 0.6, top: 0.56, bottom: -0.5 },
  { z: 3.2, w: 0.7, top: 0.66, bottom: -0.6 },
  { z: 2.1, w: 0.73, top: 0.6, bottom: -0.64 },
  { z: 0.6, w: 0.76, top: 0.5, bottom: -0.68 },
  { z: -1.0, w: 0.65, top: 0.44, bottom: -0.56 },
  { z: -2.6, w: 0.42, top: 0.36, bottom: -0.3 },
  { z: -3.95, w: 0.13, top: 0.24, bottom: -0.08 },
];

/** Where each moving surface is hinged, and about which body axis it turns. */
export const HINGES = {
  aileronL: { point: vec3(-3.4, -0.46, 0.2), axis: vec3(1, 0, 0) },
  aileronR: { point: vec3(3.4, -0.46, 0.2), axis: vec3(1, 0, 0) },
  flapL: { point: vec3(-1.5, -0.5, 0.0), axis: vec3(1, 0, 0) },
  flapR: { point: vec3(1.5, -0.5, 0.0), axis: vec3(1, 0, 0) },
  elevator: { point: vec3(0, -0.04, -3.3), axis: vec3(1, 0, 0) },
  rudder: { point: vec3(0, 0.9, -3.0), axis: vec3(0, 1, 0) },
};

/**
 * One flat face of the aeroplane.
 *
 * `outward` is the direction the face looks out of the airframe, in body coordinates, written down
 * when the part is built rather than guessed from the winding. Where it is given the face is shaded
 * from it, so the spine is sunlit and the belly is in shadow whatever the camera does; and where
 * `cull` is also set the face is dropped when the eye is behind it, which is the only way to stop
 * the inside of the engine cowl being drawn as a solid disc across the windscreen.
 */
class Face {
  constructor(points, colour, options = {}) {
    this.points = points;
    this.colour = colour;
    this.alpha = options.alpha ?? 1;
    this.shine = options.shine ?? 0;
    this.surface = options.surface ?? null;
    this.gear = options.gear ?? false;
    this.hideInCockpit = options.hideInCockpit ?? false;
    // How far toward the eye this face is lifted in the depth sort. Structure gets none and is
    // ordered by its own distance; a decal painted on a panel, or glass over a frame, gets a
    // little, so it lands on top of the thing it belongs to.
    this.lift = options.lift ?? 0;
    this.outward = options.outward ?? null;
    this.cull = options.cull ?? false;
  }
}

/** A point on a station's octagon, by index around it: 0 is the right side, 2 the spine, 6 the keel. */
function ring(station, i) {
  const a = (i / 8) * Math.PI * 2;
  const cy = (station.top + station.bottom) * 0.5;
  const ry = (station.top - station.bottom) * 0.5;
  return vec3(station.w * Math.cos(a), cy + ry * Math.sin(a), station.z);
}

/** The monocoque: quads between consecutive stations, with the cheat line down both flanks. */
function fuselageFaces() {
  const faces = [];
  for (let s = 0; s < STATIONS.length - 1; s++) {
    const a = STATIONS[s];
    const b = STATIONS[s + 1];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      const flank = i === 0 || i === 7 || i === 3 || i === 4;
      const underside = i >= 5 && i <= 7;
      const cheatLine = flank && b.z > -2.7 && a.z < 2.2;
      const colour = cheatLine ? STRIPE : underside ? BELLY : SKIN;
      // The shell looks straight out from the fuselage axis, between this segment's two edges.
      const mid = ((i + 0.5) / 8) * Math.PI * 2;
      faces.push(
        new Face([ring(a, i), ring(a, j), ring(b, j), ring(b, i)], colour, {
          shine: underside ? 0 : 0.06,
          outward: normalize(vec3(Math.cos(mid), Math.sin(mid), 0)),
          cull: true,
          // From the pilot's seat everything behind the firewall is the cabin he is sitting in, so
          // the whole shell aft of it goes: what is left is the cowl over the nose.
          hideInCockpit: a.z < 2.2,
        }),
      );
    }
  }
  // The engine cowl's front ring and the cooling inlet under it. These look forward as well as
  // outward, and they are culled: a pilot must never see the back of his own cowling.
  const nose = STATIONS[0];
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const mid = ((i + 0.5) / 8) * Math.PI * 2;
    faces.push(
      new Face([ring(nose, i), ring(nose, j), vec3(0, 0.03, 4.34)], PANEL, {
        shine: 0.1,
        outward: normalize(vec3(Math.cos(mid) * 0.55, Math.sin(mid) * 0.55, 1)),
        cull: true,
      }),
    );
  }
  faces.push(
    new Face(
      [vec3(-0.34, -0.46, 4.26), vec3(0.34, -0.46, 4.26), vec3(0.3, -0.3, 4.3), vec3(-0.3, -0.3, 4.3)],
      [28, 29, 32],
      { lift: 0.25 },
    ),
  );
  // Exhaust stubs either side of the cowl.
  for (const side of [-1, 1]) {
    faces.push(
      new Face(
        [
          vec3(side * 0.56, -0.38, 3.0),
          vec3(side * 0.72, -0.34, 2.86),
          vec3(side * 0.72, -0.24, 2.86),
          vec3(side * 0.56, -0.28, 3.0),
        ],
        [62, 54, 50],
        { lift: 0.25 },
      ),
    );
  }
  return faces;
}

/**
 * One wing panel, built from a root and a tip chord with 5 degrees of dihedral and a cambered upper
 * surface broken at 30 % chord, which is what gives the wing its two-tone sheen in the sun.
 */
function wingFaces(side) {
  const faces = [];
  const rootY = -0.52;
  const tipX = side * 5.35;
  const tipY = rootY + 5.35 * Math.tan(5 * RAD);
  const rootLE = 1.85;
  const rootTE = -0.1;
  const tipLE = 1.55;
  const tipTE = 0.42;
  const hingeZ = (z0, z1, f) => z0 + (z1 - z0) * f;
  const rootX = side * 0.72;
  const crest = 0.13;

  const pt = (f, chordF, lift) =>
    vec3(
      rootX + (tipX - rootX) * f,
      rootY + (tipY - rootY) * f + lift,
      hingeZ(rootLE + (tipLE - rootLE) * f, rootTE + (tipTE - rootTE) * f, chordF),
    );

  // Upper surface: leading edge to the crest, then crest to the trailing edge. The camber means
  // the front panel looks up and forward while the rear one looks up and back, which is what gives
  // the wing two tones in the sun instead of one flat sheet.
  const upFront = normalize(vec3(0, 1, 0.3));
  const upRear = normalize(vec3(0, 1, -0.16));
  faces.push(new Face([pt(0, 0, 0), pt(1, 0, 0), pt(1, 0.3, crest * 0.7), pt(0, 0.3, crest)], SKIN, { shine: 0.14, outward: upFront }));
  faces.push(new Face([pt(0, 0.3, crest), pt(1, 0.3, crest * 0.7), pt(1, 0.72, 0.02), pt(0, 0.72, 0.03)], SKIN, { shine: 0.1, outward: upRear }));
  // Under surface, flat and in shadow.
  faces.push(
    new Face([pt(0, 0, -0.04), pt(1, 0, -0.03), pt(1, 0.72, -0.02), pt(0, 0.72, -0.03)], BELLY, {
      // A wing's underside cannot be seen from above it, and saying so is what keeps it from
      // being painted over the top surface by the depth sort.
      cull: true,
      outward: vec3(0, -1, 0),
    }),
  );
  // The orange tip panel and the winglet standing on it.
  faces.push(
    new Face([pt(0.82, 0, 0.004), pt(1, 0, 0.004), pt(1, 0.72, 0.024), pt(0.82, 0.72, 0.034)], STRIPE, {
      lift: 0.3,
      shine: 0.1,
      outward: upFront,
    }),
  );
  const wl = (chordF, h) => {
    const base = pt(1, chordF, 0);
    return vec3(base.x + side * 0.03, base.y + h, base.z);
  };
  faces.push(new Face([wl(0.04, 0), wl(0.66, 0), wl(0.52, 0.56), wl(0.2, 0.6)], STRIPE, { shine: 0.12, lift: 0.1 }));
  // Aileron outboard, flap inboard, each a hinged trailing panel.
  faces.push(
    new Face([pt(0.56, 0.72, 0.02), pt(1, 0.72, 0.02), pt(1, 1, 0), pt(0.56, 1, 0)], SKIN, {
      surface: side > 0 ? 'aileronR' : 'aileronL',
      shine: 0.08,
    }),
  );
  faces.push(
    new Face([pt(0.04, 0.72, 0.03), pt(0.54, 0.72, 0.02), pt(0.54, 1, 0), pt(0.04, 1, 0)], SKIN, {
      surface: side > 0 ? 'flapR' : 'flapL',
      shine: 0.08,
    }),
  );
  // A navigation light on the tip: red to port, green to starboard.
  faces.push(
    new Face(
      [pt(0.99, 0.1, 0.05), pt(1.005, 0.1, 0.05), pt(1.005, 0.3, 0.05), pt(0.99, 0.3, 0.05)],
      side > 0 ? [96, 255, 128] : [255, 86, 78],
      { shine: 1.1, lift: 0.5 },
    ),
  );
  return faces;
}

/** The tailplane, the fin and the surfaces hinged on them. */
function tailFaces() {
  const faces = [];
  // Horizontal stabiliser and elevator.
  for (const side of [-1, 1]) {
    const tip = side * 2.05;
    const sp = (f, chordF, y = 0) =>
      vec3(side * 0.26 + (tip - side * 0.26) * f, -0.02 + y, -2.62 + (f * -0.42) + chordF * (-1.02 + f * 0.34));
    faces.push(new Face([sp(0, 0, 0.03), sp(1, 0, 0.02), sp(1, 0.6, 0.01), sp(0, 0.6, 0.02)], SKIN, { shine: 0.12, outward: vec3(0, 1, 0) }));
    faces.push(
      new Face([sp(0, 0, -0.03), sp(1, 0, -0.02), sp(1, 0.6, -0.01), sp(0, 0.6, -0.02)], BELLY, {
        cull: true,
        outward: vec3(0, -1, 0),
      }),
    );
    faces.push(
      new Face([sp(0, 0.6, 0.01), sp(1, 0.6, 0.01), sp(1, 1, 0), sp(0, 1, 0)], SKIN, {
        surface: 'elevator',
        shine: 0.08,
        outward: vec3(0, 1, 0),
      }),
    );
  }
  // Fin, swept back, with the rudder behind it.
  const fin = (h, chordF, x = 0) =>
    vec3(x, 0.3 + h * 1.5, -2.36 - h * 0.62 + chordF * (-1.46 + h * 0.72));
  for (const side of [-0.055, 0.055]) {
    faces.push(new Face([fin(0, 0, side), fin(1, 0, side), fin(1, 0.62, side), fin(0, 0.62, side)], STRIPE, { shine: 0.1 }));
    faces.push(
      new Face([fin(0, 0.62, side), fin(1, 0.62, side), fin(1, 1, side), fin(0, 1, side)], SKIN, {
        surface: 'rudder',
        shine: 0.08,
      }),
    );
  }
  // The fin's leading edge and cap, so it is a solid, not a sheet of paper.
  faces.push(new Face([fin(0, 0, -0.055), fin(0, 0, 0.055), fin(1, 0, 0.055), fin(1, 0, -0.055)], PANEL, { lift: 0.1 }));
  faces.push(new Face([fin(1, 0, -0.055), fin(1, 0, 0.055), fin(1, 1, 0.055), fin(1, 1, -0.055)], SKIN, { lift: 0.1 }));
  // A white band across the fin, the mark the Hollowmere strip paints on its own aeroplanes.
  faces.push(
    new Face([fin(0.44, 0.08, 0.06), fin(0.44, 0.58, 0.06), fin(0.64, 0.58, 0.06), fin(0.64, 0.08, 0.06)], [244, 246, 248], {
      lift: 0.35,
    }),
  );
  // Tail strobe.
  faces.push(new Face([fin(1, 0.96, -0.05), fin(1, 0.96, 0.05), fin(1.03, 1, 0.05), fin(1.03, 1, -0.05)], [250, 250, 255], { shine: 1.2, lift: 0.5 }));
  return faces;
}

/** The undercarriage: two main legs, a nose leg, and a wheel on each. */
function gearFaces() {
  const faces = [];
  const wheel = (centre, radius, width) => {
    const out = [];
    const sides = 8;
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const p = (a, dx) =>
        vec3(centre.x + dx, centre.y + Math.sin(a) * radius, centre.z + Math.cos(a) * radius);
      out.push(new Face([p(a0, -width), p(a1, -width), p(a1, width), p(a0, width)], TYRE, { gear: true, lift: 0.15 }));
    }
    out.push(
      new Face(
        [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
          const a = (i / 8) * Math.PI * 2;
          return vec3(centre.x + width * 1.02, centre.y + Math.sin(a) * radius * 0.6, centre.z + Math.cos(a) * radius * 0.6);
        }),
        METAL,
        { gear: true, lift: 0.32 },
      ),
    );
    return out;
  };
  for (const side of [-1, 1]) {
    const top = vec3(side * 1.75, -0.58, 0.55);
    const foot = vec3(side * 1.95, -1.42, 0.55);
    faces.push(
      new Face(
        [
          vec3(top.x - 0.09, top.y, top.z - 0.1),
          vec3(top.x + 0.09, top.y, top.z - 0.1),
          vec3(foot.x + 0.08, foot.y, foot.z - 0.09),
          vec3(foot.x - 0.08, foot.y, foot.z - 0.09),
        ],
        METAL,
        { gear: true },
      ),
    );
    faces.push(...wheel(vec3(foot.x, foot.y, foot.z), 0.34, 0.11));
  }
  const nTop = vec3(0, -0.6, 2.9);
  const nFoot = vec3(0, -1.4, 3.05);
  faces.push(
    new Face(
      [
        vec3(nTop.x - 0.08, nTop.y, nTop.z),
        vec3(nTop.x + 0.08, nTop.y, nTop.z),
        vec3(nFoot.x + 0.07, nFoot.y, nFoot.z),
        vec3(nFoot.x - 0.07, nFoot.y, nFoot.z),
      ],
      METAL,
      { gear: true },
    ),
  );
  faces.push(...wheel(nFoot, 0.29, 0.09));
  return faces;
}

/** The bubble canopy: a smoked windscreen, two side panels and the frame that holds them. */
function canopyFaces() {
  const faces = [];
  const sill = 0.46;
  const crown = 1.1;
  const screen = [vec3(-0.5, sill, 2.0), vec3(0.5, sill, 2.0), vec3(0.42, crown - 0.08, 1.35), vec3(-0.42, crown - 0.08, 1.35)];
  faces.push(new Face(screen, GLASS, { alpha: 0.42, shine: 0.5, hideInCockpit: true, lift: 0.45 }));
  for (const side of [-1, 1]) {
    faces.push(
      new Face(
        [
          vec3(side * 0.52, sill, 1.9),
          vec3(side * 0.44, crown - 0.1, 1.3),
          vec3(side * 0.4, crown - 0.16, 0.1),
          vec3(side * 0.56, sill, 0.1),
        ],
        GLASS,
        { alpha: 0.4, shine: 0.45, hideInCockpit: true, lift: 0.45 },
      ),
    );
  }
  faces.push(
    new Face(
      [vec3(-0.42, crown - 0.08, 1.35), vec3(0.42, crown - 0.08, 1.35), vec3(0.4, crown - 0.16, 0.1), vec3(-0.4, crown - 0.16, 0.1)],
      GLASS,
      { alpha: 0.36, shine: 0.6, hideInCockpit: true, lift: 0.45 },
    ),
  );
  // The windscreen bow and the spine fairing that closes the canopy at the back.
  faces.push(
    new Face(
      [vec3(-0.52, sill, 2.02), vec3(0.52, sill, 2.02), vec3(0.44, crown - 0.06, 1.37), vec3(-0.44, crown - 0.06, 1.37)],
      PANEL,
      { lift: 0.52, alpha: 1, shine: 0.1, hideInCockpit: true },
    ),
  );
  faces.push(
    new Face(
      [vec3(-0.4, crown - 0.18, 0.08), vec3(0.4, crown - 0.18, 0.08), vec3(0.3, 0.5, -0.9), vec3(-0.3, 0.5, -0.9)],
      SKIN,
      { hideInCockpit: true, lift: 0.2, outward: vec3(0, 1, 0) },
    ),
  );
  return faces;
}

/** The propeller: a spinner, two blades at the shaft's angle, and the disc they smear into. */
function propellerFaces() {
  const faces = [];
  const hub = 4.34;
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI * 2;
    const a1 = ((i + 1) / 8) * Math.PI * 2;
    const mid = ((i + 0.5) / 8) * Math.PI * 2;
    faces.push(
      new Face(
        [
          vec3(Math.cos(a0) * 0.2, 0.03 + Math.sin(a0) * 0.2, hub),
          vec3(Math.cos(a1) * 0.2, 0.03 + Math.sin(a1) * 0.2, hub),
          vec3(0, 0.03, hub + 0.46),
        ],
        STRIPE,
        { shine: 0.3, lift: 0.2, outward: normalize(vec3(Math.cos(mid) * 0.5, Math.sin(mid) * 0.5, 1)), cull: true },
      ),
    );
  }
  return faces;
}

/** The whole aeroplane, built once. */
function buildKestrel() {
  return [
    ...fuselageFaces(),
    ...wingFaces(1),
    ...wingFaces(-1),
    ...tailFaces(),
    ...canopyFaces(),
    ...propellerFaces(),
    ...gearFaces(),
  ];
}

export const KESTREL = buildKestrel();

/** Turns a body point about a hinge: how a deflected aileron or rudder is drawn. */
function hinged(point, hinge, angle) {
  const d = sub(point, hinge.point);
  const axis = hinge.axis;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = cross(axis, d);
  const t = dot(axis, d) * (1 - c);
  return vec3(
    hinge.point.x + d.x * c + k.x * s + axis.x * t,
    hinge.point.y + d.y * c + k.y * s + axis.y * t,
    hinge.point.z + d.z * c + k.z * s + axis.z * t,
  );
}

/** How far each surface is deflected this frame, in radians. */
function deflections(aircraft) {
  const s = aircraft.surfaces;
  return {
    aileronL: s.aileron * 0.38,
    aileronR: -s.aileron * 0.38,
    elevator: -s.elevator * 0.33,
    rudder: s.rudder * 0.42,
    flapL: s.flap * 0.6,
    flapR: s.flap * 0.6,
  };
}

/**
 * Adds the aeroplane to the frame. In the cockpit the faces around and behind the pilot are left
 * out, so what is left is the nose, the wings and the tips — exactly what a pilot sees over the
 * panel — and the propeller is smeared into a disc at the front.
 */
export function collectAircraft(painter, renderer, aircraft, scene) {
  const basis = aircraft.basis;
  const origin = aircraft.position;
  const cockpit = scene.view === 'cockpit';
  const deflect = deflections(aircraft);
  const eye = scene.eye;
  /** A body point in world coordinates; with `directionOnly` the airframe's rotation alone. */
  const toBody = (p, directionOnly = false) => {
    const o = directionOnly ? 0 : 1;
    return vec3(
      origin.x * o + basis.right.x * p.x + basis.up.x * p.y + basis.forward.x * p.z,
      origin.y * o + basis.right.y * p.x + basis.up.y * p.y + basis.forward.y * p.z,
      origin.z * o + basis.right.z * p.x + basis.up.z * p.y + basis.forward.z * p.z,
    );
  };
  const distance = length(sub(origin, eye));

  for (const face of KESTREL) {
    if (cockpit && face.hideInCockpit) continue;
    if (face.gear && !aircraft.controls.gearDown) continue;
    const hinge = face.surface === null ? null : HINGES[face.surface];
    const world = [];
    for (const p of face.points) {
      world.push(toBody(hinge === null ? p : hinged(p, hinge, deflect[face.surface] ?? 0)));
    }
    let normal;
    if (face.outward !== null) {
      // The part said which way it faces, so use that: correct shading, and a back-face test that
      // actually means something. The test is taken at the middle of the face, because one corner
      // of a two-metre fuselage panel is a poor stand-in for the whole of it.
      normal = toBody(face.outward, true);
      if (face.cull) {
        let cxp = 0;
        let cyp = 0;
        let czp = 0;
        for (const p of world) {
          cxp += p.x;
          cyp += p.y;
          czp += p.z;
        }
        const n = world.length;
        if (dot(normal, vec3(eye.x - cxp / n, eye.y - cyp / n, eye.z - czp / n)) <= 0) continue;
      }
    } else {
      normal = normalize(cross(sub(world[1], world[0]), sub(world[2], world[0])));
      // A thin plate — a wing, a tailplane, a strut — is seen from both sides, and the mesh is not
      // wound consistently by hand, so its normal is simply turned toward the eye.
      if (dot(normal, sub(eye, world[0])) < 0) normal = scale(normal, -1);
    }
    // A painted airframe bounces far more light than a hillside does, and from the seat the cowl
    // faces half away from the sun, so both views get some fill: without it the Kestrel sinks into
    // the green it is flying over.
    const fill = cockpit ? 0.26 : 0.13;
    painter.polygon(
      world,
      renderer.shade(face.colour, normal, distance, face.shine + fill),
      face.alpha,
      0,
      face.lift,
    );
  }

  // The propeller disc: a smear whose density follows the shaft, and two blades inside it.
  const discCentre = toBody(vec3(0, 0.03, 4.44));
  const spin = aircraft.propPhase;
  const blur = clamp(aircraft.rpm, 0, 1);
  // From two metres behind it a turning propeller is a disc, not two blades: drawing the blades
  // from the seat puts a dark slab across the middle of the windscreen.
  for (let b = 0; b < (cockpit ? 0 : 2); b++) {
    const a = spin + b * Math.PI;
    const tipA = vec3(Math.cos(a) * 1.02, 0.03 + Math.sin(a) * 1.02, 4.4);
    const tipB = vec3(Math.cos(a) * 0.96, 0.03 + Math.sin(a) * 0.96, 4.48);
    const rootA = vec3(Math.cos(a) * 0.18, 0.03 + Math.sin(a) * 0.18, 4.38);
    const rootB = vec3(Math.cos(a) * 0.2, 0.03 + Math.sin(a) * 0.2, 4.5);
    painter.polygon(
      [toBody(rootA), toBody(tipA), toBody(tipB), toBody(rootB)],
      renderer.shade(PROP_DARK, normalize(sub(eye, discCentre)), distance, 0.2),
      clamp(1 - blur * 0.55, 0.3, 1),
      0,
      0.3,
    );
    painter.polygon(
      [toBody(tipA), toBody(tipB), toBody(vec3(Math.cos(a) * 1.0, 0.03 + Math.sin(a) * 1.0, 4.56))],
      renderer.shade(BLADE_TIP, normalize(sub(eye, discCentre)), distance, 0.4),
      clamp(1 - blur * 0.5, 0.35, 1),
      0,
      0.36,
    );
  }
  if (blur > 0.1 && (cockpit || distance > 3)) {
    painter.sprite(
      discCentre,
      (ctx, x, y, z) => {
        const r = (1.05 * renderer.camera.focal) / z;
        if (r < 2) return;
        const g = ctx.createRadialGradient(x, y, r * 0.2, x, y, r);
        g.addColorStop(0, 'rgba(210,214,220,0)');
        g.addColorStop(0.82, `rgba(206,210,218,${0.1 + blur * 0.14})`);
        g.addColorStop(1, 'rgba(226,230,236,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      },
      -4,
    );
  }

  // Navigation strobes, and smoke once the airframe has taken a beating.
  if (!cockpit) {
    const tips = [
      { p: vec3(5.42, -0.05, 0.9), rgb: [120, 255, 150] },
      { p: vec3(-5.42, -0.05, 0.9), rgb: [255, 96, 86] },
      { p: vec3(0, 1.84, -3.0), rgb: [255, 255, 255] },
    ];
    for (const tip of tips) {
      painter.sprite(
        toBody(tip.p),
        (ctx, x, y, z) => glowSprite(ctx, x, y, clamp(90 / z + 3, 3, 18), tip.rgb, 0.55),
        -6,
      );
    }
  }
  if (aircraft.damage > 0.32) {
    const trail = clamp(aircraft.damage, 0, 1);
    for (let i = 0; i < 5; i++) {
      const back = toBody(vec3(0, 0.1 + i * 0.09, 2.4 - i * 2.6));
      painter.sprite(
        back,
        (ctx, x, y, z) => {
          const r = clamp((1.2 + i * 1.5) * renderer.camera.focal / z, 3, 300);
          glowSprite(ctx, x, y, r, [44, 42, 46], (0.4 - i * 0.06) * trail);
        },
        -5,
      );
    }
  }
}

/**
 * Where the pilot's eye sits in the body, used by the cockpit camera and the panel. Far enough back
 * on the sill that the cowl and the wing roots stay in the bottom of the frame: a cockpit view with
 * none of its own aeroplane in it is just a floating camera.
 */
export const EYE_POINT = vec3(0, 0.58, 1.1);

/** Where the chase camera hangs behind the aeroplane. */
export const CHASE_OFFSET = vec3(0, 2.1, -12.5);
