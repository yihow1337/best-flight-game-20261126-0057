// shots.js — the deterministic poses the screenshots are taken from.
//
// A shot is not a painting: it sets the aeroplane somewhere real, hands the controls a real
// deflection, runs the flight model forward a fixed number of fixed-length steps so that the angle
// of attack, the load factor and the control surfaces are the model's own answers, puts the sortie
// in a plausible state, and draws exactly one frame. Open ?shot=cover&seed=7 and you get the same
// pixels every time, from the same code the game plays with.

import { SORTIES } from './mission.js';
import { AIRFRAME } from './flight.js';
import { vec3, wrapHeading } from './math3d.js';

/** The fixed step the poses are settled with: the same step the game runs at. */
const SETTLE_STEP = 1 / 60;

/** A point on the extended centreline of Strip 07: `out` metres before the threshold, `up` above it. */
function onApproach(terrain, out, up, across = 0) {
  const r = terrain.runway;
  return vec3(
    r.threshold.x - r.axis.x * out + r.side.x * across,
    r.elevation + up,
    r.threshold.z - r.axis.z * out + r.side.z * across,
  );
}

/** A point on the strip itself: `along` from the middle, `across` off the centreline, `up` above it. */
function onRunway(terrain, along, across, up) {
  const r = terrain.runway;
  return vec3(
    r.centre.x + r.axis.x * along + r.side.x * across,
    r.elevation + up,
    r.centre.z + r.axis.z * along + r.side.z * across,
  );
}

/** A point `back` metres behind a gate on the line through it, and `side` metres off that line. */
function beforeGate(gate, back, up = 0, side = 0) {
  const n = gate.normal;
  const right = { x: n.z, z: -n.x };
  return vec3(
    gate.position.x - n.x * back + right.x * side,
    gate.position.y - n.y * back + up,
    gate.position.z - n.z * back + right.z * side,
  );
}

/**
 * The compass bearing from one point to another. The pose has to aim the nose from where the
 * aeroplane actually is, not from the middle of the map, or it ends up pointed at a mountain.
 */
function headingFromTo(from, to) {
  return wrapHeading(Math.atan2(to.x - from.x, to.z - from.z) * (180 / Math.PI));
}

/**
 * The four shots the entry hands in, plus the title card. Each one names the sortie it is flown on,
 * how far through it the pilot is, and the pose to settle into.
 */
export const SHOTS = {
  /**
   * The cover: hard through gate six of eight, banked over, the ridge and the lake behind it. A
   * gate fills the frame at a hundred and eighty metres where a runway on a three degree final
   * never could, and it is the shot that has to read when it is shrunk to a thumbnail.
   */
  cover: {
    sortie: 'gate-run',
    view: 'chase',
    progress: 5,
    score: 3410,
    clock: 166,
    fov: 68,
    time: 12.5,
    settle: 10,
    chase: { back: 11.8, up: 4.7, lag: 0.2 },
    pose: (terrain, mission) => {
      const gate = mission.objectives[5];
      const position = beforeGate(gate, 178, 30, -36);
      return {
        position,
        heading: headingFromTo(position, gate.position) + 2,
        pitch: -3,
        bank: 32,
        speed: 74,
        throttle: 1,
        gearDown: false,
        flapStage: 0,
        fuel: AIRFRAME.fuelCapacity * 0.52,
      };
    },
    controls: { pitch: 0.22, roll: 0.52, yaw: 0.1 },
  },

  /** The cockpit: over the lake with the panel lit and the next gate off the nose. */
  cockpit: {
    sortie: 'gate-run',
    view: 'cockpit',
    progress: 6,
    score: 3980,
    clock: 142,
    fov: 70,
    time: 23.8,
    settle: 12,
    pose: (terrain) => {
      // South-west of Hollowmere, running north-east up the lake on the leg to gate seven. On this
      // line the water fills the middle distance, the far wall of the basin stands eight degrees
      // above the nose, and there is sky over the top of it.
      const lake = terrain.lake;
      const position = vec3(lake.x - 900, 440, lake.z - 1100);
      return {
        position,
        heading: 40,
        pitch: 1,
        bank: -9,
        speed: 61,
        throttle: 0.82,
        gearDown: false,
        flapStage: 0,
        fuel: AIRFRAME.fuelCapacity * 0.63,
      };
    },
    controls: { pitch: -0.06, roll: -0.2, yaw: 0 },
  },

  /**
   * The approach: the turn from base onto final for 07, looking down the bank at the strip with
   * its markings, its lights, its hangar and the PAPI the display is reading.
   */
  approach: {
    sortie: 'gate-run',
    view: 'chase',
    progress: 8,
    score: 5260,
    clock: 108,
    fov: 64,
    time: 41.2,
    settle: 14,
    chase: { back: 13.6, up: 4.2, lag: 0.3 },
    // Crossing the threshold of 07. The PAPI is measured to the aiming point 300 m in, so from
    // 120 m short at 22 m up the slope is exactly three degrees — two white, two red, on slope —
    // while the threshold markings are close enough to fill the bottom of the frame.
    pose: (terrain) => ({
      position: onApproach(terrain, 120, 22, 3),
      heading: terrain.runway.heading - 2,
      pitch: 1.4,
      bank: -3,
      speed: 31,
      throttle: 0.26,
      gearDown: true,
      flapStage: 3,
      fuel: AIRFRAME.fuelCapacity * 0.41,
    }),
    controls: { pitch: 0.2, roll: -0.03, yaw: 0.02 },
  },

  /** The landing: over the threshold of 07, gear down, flaps out, PAPI reading two white. */
  landing: {
    sortie: 'checkride',
    view: 'chase',
    progress: 1,
    score: 2140,
    clock: 238,
    fov: 62,
    time: 67.4,
    settle: 16,
    chase: { back: 18.5, up: 9, lag: 0.12 },
    // The landing roll: wheels on 07, nose still high, the centreline running away under it and
    // the far end of the strip and the hangar ahead.
    pose: (terrain) => ({
      position: onRunway(terrain, -180, 1.5, AIRFRAME.gearHeight + 0.05),
      heading: terrain.runway.heading + 0.6,
      pitch: 2.6,
      bank: -0.6,
      speed: 26,
      throttle: 0.08,
      gearDown: true,
      flapStage: 3,
      fuel: AIRFRAME.fuelCapacity * 0.3,
    }),
    controls: { pitch: 0.12, roll: -0.02, yaw: 0, brake: 0.4 },
  },

  /** The title card, over a slow orbit of the basin. */
  title: {
    sortie: 'gate-run',
    view: 'chase',
    screen: 'title',
    progress: 0,
    score: 0,
    clock: 330,
    fov: 66,
    time: 18,
    settle: 2,
    pose: (terrain) => ({
      position: onApproach(terrain, 900, 420, 600),
      heading: terrain.runway.heading + 24,
      pitch: -1,
      bank: 8,
      speed: 58,
      throttle: 0.6,
      gearDown: false,
      flapStage: 0,
    }),
    controls: { pitch: 0, roll: 0.1, yaw: 0 },
  },
};

/** The shot a query string asks for, and the seed to build the valley with. */
export function shotRequest(search) {
  const params = new URLSearchParams(search);
  const name = params.get('shot');
  const seedText = params.get('seed');
  const seed = seedText === null ? 7 : Number.parseInt(seedText, 10);
  return {
    name: name !== null && Object.hasOwn(SHOTS, name) ? name : null,
    seed: Number.isFinite(seed) ? seed : 7,
    hud: params.get('hud') !== '0',
  };
}

/** The sortie definition a shot flies. */
export function sortieOf(shot) {
  return SORTIES.find((s) => s.id === shot.sortie) ?? SORTIES[0];
}

/**
 * Puts the game into a shot: the sortie part-flown, the aeroplane in the pose, the flight model
 * settled over a fixed number of fixed steps so every derived number on the display is real.
 */
export function applyShot(shot, game) {
  const mission = game.mission;
  mission.outcome = 'flying';
  mission.score = shot.score;
  mission.elapsed = Math.max(0, mission.sortie.timeLimit - shot.clock);
  mission.clock = shot.clock;
  mission.hasLeftGround = true;
  mission.message = '';
  for (let i = 0; i < mission.objectives.length; i++) {
    const objective = mission.objectives[i];
    objective.state = i < shot.progress ? 'done' : i === shot.progress ? 'next' : 'later';
  }
  mission.index = Math.min(shot.progress, mission.objectives.length);

  const pose = shot.pose(game.terrain, mission);
  game.aircraft.reset(pose);
  Object.assign(game.aircraft.controls, shot.controls);
  game.view = shot.view;
  game.time = shot.time;
  if (shot.chase) game.chase = { ...game.chase, ...shot.chase };
  for (let i = 0; i < shot.settle; i++) {
    game.aircraft.step(SETTLE_STEP);
    game.updateCamera(SETTLE_STEP);
  }
  // The settle run moves the aeroplane a few metres down its own flight path; put it back so the
  // framing is exactly what the pose asked for, and snap the camera onto it rather than letting
  // the chase spring swing in from wherever it happened to be.
  game.aircraft.position = vec3(pose.position.x, pose.position.y, pose.position.z);
  game.updateCamera(SETTLE_STEP, true);
  mission.previousPosition = null;
  return mission;
}
