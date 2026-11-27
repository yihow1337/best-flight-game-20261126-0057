// flight-smoke.mjs — a headless check of the parts of Cirrus Seven that need no browser.
//
// Run it with `node tools/flight-smoke.mjs`. It exercises the flight model, the terrain and the
// sortie logic directly from game/src, so a sign error in the aerodynamics or a broken gate test
// shows up here rather than in a screenshot.

import assert from 'node:assert/strict';
import { Terrain } from '../game/src/terrain.js';
import { Aircraft, AIRFRAME, MS_TO_KT, bestGlideSpeed, liftCoefficient } from '../game/src/flight.js';
import { Mission, SORTIES } from '../game/src/mission.js';
import { attitudeOf, quatBasis } from '../game/src/math3d.js';

const checks = [];
function check(name, fn) {
  checks.push({ name, fn });
}

/** Runs the model for `seconds` with a fixed step, calling `each` before every step. */
function fly(aircraft, seconds, each = () => {}) {
  const step = 1 / 120;
  const events = [];
  for (let t = 0; t < seconds; t += step) {
    each(aircraft, t);
    for (const event of aircraft.step(step)) events.push(event);
  }
  return events;
}

check('terrain is the same valley for the same seed', () => {
  const a = new Terrain(7);
  const b = new Terrain(7);
  const c = new Terrain(8);
  for (const [x, z] of [[0, 0], [820, -1340], [-1320, 1460], [2400, 2400]]) {
    assert.equal(a.heightAt(x, z), b.heightAt(x, z), `seed 7 differs at ${x},${z}`);
  }
  assert.notEqual(a.heightAt(2400, 2400), c.heightAt(2400, 2400), 'seed 8 built the same mountain');
});

check('the strip is a level shelf and the lake holds water', () => {
  const terrain = new Terrain(7);
  const r = terrain.runway;
  for (const along of [-500, -200, 0, 200, 500]) {
    const x = r.centre.x + r.axis.x * along;
    const z = r.centre.z + r.axis.z * along;
    assert.ok(Math.abs(terrain.heightAt(x, z) - r.elevation) < 0.6, `strip is not level at ${along} m`);
    assert.ok(r.contains(x, z), 'the centreline is not on the pavement');
  }
  assert.ok(terrain.heightAt(terrain.lake.x, terrain.lake.z) < -20, 'the lake has no basin');
  assert.ok(terrain.isWater(terrain.lake.x, terrain.lake.z), 'the lake is dry');
  assert.ok(terrain.peaks[0].h > 600, `the mountains are only ${terrain.peaks[0].h | 0} m`);
});

check('the wing stalls past its critical angle', () => {
  const peak = liftCoefficient(AIRFRAME.stallAlpha, 0);
  const past = liftCoefficient(AIRFRAME.stallAlpha * 1.6, 0);
  const linear = liftCoefficient(AIRFRAME.stallAlpha * 0.5, 0);
  assert.ok(peak > linear, 'lift does not build with the angle of attack');
  assert.ok(past < peak * 0.75, `lift did not collapse past the stall (${past.toFixed(2)} vs ${peak.toFixed(2)})`);
  assert.ok(liftCoefficient(0, 38) > liftCoefficient(0, 0), 'flaps add no lift');
});

check('a takeoff run gets airborne and climbs away', () => {
  const terrain = new Terrain(7);
  const aircraft = new Aircraft(terrain, 7);
  aircraft.controls.throttle = 1;
  const events = fly(aircraft, 42, (a) => {
    a.controls.throttle = 1;
    // Hold it straight, rotate past 56 kt, then ease the back pressure off for the climb.
    a.controls.pitch = a.airspeed > AIRFRAME.rotate * 1.25 ? 0.12 : a.airspeed > AIRFRAME.rotate ? 0.3 : 0;
    a.controls.yaw = 0;
    // The undercarriage only comes up once the wheels are actually off the ground.
    if (!a.onGround && a.radarAltitude > 30) a.controls.gearDown = false;
  });
  assert.ok(
    events.some((e) => e.type === 'liftoff'),
    'the aeroplane never left the ground',
  );
  assert.ok(!aircraft.crashed, `it crashed on takeoff: ${aircraft.crashReason}`);
  assert.ok(aircraft.radarAltitude > 120, `only climbed to ${aircraft.radarAltitude.toFixed(0)} m above ground`);
  assert.ok(aircraft.verticalSpeed > 2, `climbing at only ${(aircraft.verticalSpeed * 196.85).toFixed(0)} fpm`);
  const climbKt = aircraft.indicatedAirspeed * MS_TO_KT;
  assert.ok(climbKt > 55 && climbKt < 95, `climbing at an implausible ${climbKt.toFixed(0)} kt`);
  // The climb must be steady, not a porpoise. Let the stick setting settle first, then watch the
  // pitch attitude for twenty seconds: a phugoid of this aeroplane's size would show up inside it.
  fly(aircraft, 6, (a) => {
    a.controls.throttle = 1;
    a.controls.pitch = 0.12;
  });
  const pitches = [];
  fly(aircraft, 20, (a) => {
    a.controls.throttle = 1;
    a.controls.pitch = 0.12;
    pitches.push(a.attitude.pitch);
  });
  const spread = Math.max(...pitches) - Math.min(...pitches);
  assert.ok(spread < 9, `the climb porpoises through ${spread.toFixed(1)}° of pitch`);
});

check('holding the stick back at low speed stalls, and letting go recovers', () => {
  const terrain = new Terrain(7);
  const aircraft = new Aircraft(terrain, 7);
  aircraft.reset({
    position: { x: 0, y: 1400, z: -2600 },
    heading: 70,
    speed: 34,
    throttle: 0.1,
    gearDown: false,
  });
  const events = fly(aircraft, 14, (a) => {
    a.controls.pitch = 1;
    a.controls.throttle = 0.1;
  });
  assert.ok(events.some((e) => e.type === 'stall'), 'pulling hard at 66 kt did not stall it');
  fly(aircraft, 16, (a) => {
    a.controls.pitch = -0.1;
    a.controls.throttle = 0.8;
  });
  assert.ok(!aircraft.stalled, 'it never recovered from the stall');
  assert.ok(Number.isFinite(aircraft.position.y), 'the position went non-finite');
});

check('bank and the aeroplane turns, without any turn being typed in', () => {
  const terrain = new Terrain(7);
  const aircraft = new Aircraft(terrain, 7);
  aircraft.reset({ position: { x: 0, y: 1200, z: -3000 }, heading: 90, speed: 62, throttle: 0.7, gearDown: false });
  fly(aircraft, 0.6, (a) => {
    a.controls.roll = 1;
    a.controls.throttle = 0.7;
  });
  const banked = attitudeOf(quatBasis(aircraft.orientation));
  assert.ok(
    banked.bank > 30 && banked.bank < 85,
    `full stick for 0.6 s should reach a useful bank, not ${banked.bank.toFixed(1)}°`,
  );
  fly(aircraft, 6, (a) => {
    a.controls.roll = 0.05;
    a.controls.pitch = 0.22;
    a.controls.throttle = 0.7;
  });
  const turned = attitudeOf(quatBasis(aircraft.orientation));
  const swing = ((turned.heading - 90 + 540) % 360) - 180;
  assert.ok(swing > 12, `a ${banked.bank.toFixed(0)}° bank turned it only ${swing.toFixed(1)}°`);
});

check('the tank empties and the engine stops', () => {
  const terrain = new Terrain(7);
  const aircraft = new Aircraft(terrain, 7);
  aircraft.reset({ position: { x: 0, y: 2200, z: -3400 }, heading: 70, speed: 60, throttle: 1, gearDown: false, fuel: 2 });
  const events = fly(aircraft, 30, (a) => {
    a.controls.throttle = 1;
    a.controls.pitch = 0.05;
  });
  assert.ok(events.some((e) => e.type === 'engine-out'), 'it burned 2 kg of fuel and kept running');
  assert.equal(aircraft.thrustNow(), 0, 'a stopped engine is still making thrust');
  assert.ok(bestGlideSpeed() * MS_TO_KT > 45, 'best glide is implausibly slow');
});

check('gear up on the runway is a crash, wheels down and gentle is a landing', () => {
  const terrain = new Terrain(7);
  const r = terrain.runway;
  const belly = new Aircraft(terrain, 7);
  belly.reset({
    position: { x: r.centre.x, y: r.elevation + 3, z: r.centre.z },
    heading: r.heading,
    speed: 40,
    gearDown: false,
  });
  fly(belly, 2);
  assert.ok(belly.crashed, 'a gear-up arrival was forgiven');

  const good = new Aircraft(terrain, 7);
  good.reset({
    position: { x: r.centre.x, y: r.elevation + 1.6, z: r.centre.z },
    heading: r.heading,
    speed: 30,
    gearDown: true,
    flapStage: 3,
  });
  const events = fly(good, 3, (a) => {
    a.controls.brake = 1;
  });
  assert.ok(!good.crashed, `a gentle landing crashed: ${good.crashReason}`);
  assert.ok(events.some((e) => e.type === 'touchdown'), 'the wheels never reported touching');
  assert.ok(good.onGround, 'it did not stay down');
});

check('flying through a gate scores it, and missing it does not', () => {
  const terrain = new Terrain(7);
  const mission = new Mission(SORTIES[0], terrain, 7);
  mission.begin();
  const aircraft = new Aircraft(terrain, 7);
  const gate = mission.objectives[0];
  const n = gate.normal;
  const start = {
    x: gate.position.x - n.x * 60,
    y: gate.position.y - n.y * 60,
    z: gate.position.z - n.z * 60,
  };
  aircraft.reset({ position: start, heading: 0, speed: 0, gearDown: false });
  mission.hasLeftGround = true;
  // Walk the aeroplane through the hoop by hand, so only the gate test is under examination.
  for (let i = 0; i <= 24; i++) {
    aircraft.position = {
      x: start.x + n.x * i * 5,
      y: start.y + n.y * i * 5,
      z: start.z + n.z * i * 5,
    };
    mission.update(aircraft, 1 / 60, []);
  }
  assert.equal(mission.index, 1, 'flying through the middle of the gate did not score it');
  assert.ok(mission.score >= 500, `a gate paid only ${mission.score}`);

  const wide = new Mission(SORTIES[0], terrain, 7);
  wide.begin();
  wide.hasLeftGround = true;
  const g2 = wide.objectives[0];
  const offset = g2.radius * 3.5;
  for (let i = 0; i <= 24; i++) {
    aircraft.position = {
      x: g2.position.x - n.x * (60 - i * 5) + offset,
      y: g2.position.y - n.y * (60 - i * 5),
      z: g2.position.z - n.z * (60 - i * 5),
    };
    wide.update(aircraft, 1 / 60, []);
  }
  assert.equal(wide.index, 0, 'a pass well outside the hoop counted as a gate');
});

check('each sortie lays out a course over real ground', () => {
  const terrain = new Terrain(7);
  for (const sortie of SORTIES) {
    const mission = new Mission(sortie, terrain, 7);
    assert.ok(mission.objectives.length > 0, `${sortie.id} has nothing to fly at`);
    for (const objective of mission.objectives) {
      const ground = terrain.heightAt(objective.position.x, objective.position.z);
      assert.ok(Number.isFinite(objective.position.y), `${sortie.id} placed an objective nowhere`);
      if (objective.kind === 'gate') {
        assert.ok(
          objective.position.y > ground + 40,
          `${sortie.id} buried a gate ${(ground - objective.position.y).toFixed(0)} m into the hill`,
        );
      }
    }
    assert.ok(mission.objectiveLine().length > 0, `${sortie.id} has no objective line`);
    assert.ok(mission.clockLine().length > 0, `${sortie.id} has no clock line`);
  }
});

check('ten minutes of hard flying produces no non-finite numbers', () => {
  const terrain = new Terrain(7);
  const aircraft = new Aircraft(terrain, 7);
  aircraft.reset({ position: { x: 0, y: 1800, z: -3000 }, heading: 70, speed: 60, throttle: 0.8, gearDown: false });
  let t = 0;
  fly(aircraft, 600, (a) => {
    t += 1 / 120;
    // Thrash every axis, including the ones that should not be used together.
    a.controls.pitch = Math.sin(t * 0.7);
    a.controls.roll = Math.sin(t * 1.3);
    a.controls.yaw = Math.sin(t * 0.37);
    a.controls.throttle = 0.5 + 0.5 * Math.sin(t * 0.21);
    if (a.position.y < 900) a.controls.pitch = -0.6;
  });
  for (const key of ['x', 'y', 'z']) {
    assert.ok(Number.isFinite(aircraft.position[key]), `position.${key} went bad`);
    assert.ok(Number.isFinite(aircraft.velocity[key]), `velocity.${key} went bad`);
  }
  const att = aircraft.attitude;
  for (const key of ['heading', 'pitch', 'bank']) {
    assert.ok(Number.isFinite(att[key]), `attitude.${key} went bad`);
  }
  assert.ok(Number.isFinite(aircraft.gLoad), 'the load factor went bad');
});

let failures = 0;
for (const { name, fn } of checks) {
  try {
    fn();
    console.log(`  ok    ${name}`);
  } catch (error) {
    failures++;
    console.log(`  FAIL  ${name}`);
    console.log(`        ${error.message}`);
  }
}
console.log(`\n${checks.length - failures}/${checks.length} checks passed`);
process.exit(failures === 0 ? 0 : 1);
