// flight.js — the Kestrel VX-2's flight model: forces in body axes, rates from the stick.
//
// Lift, drag, thrust, side force and weight are summed every step and integrated into a world
// velocity, so a banked turn curves because the lift vector tilted, not because a turn rate was
// typed in. The stick commands body rates scaled by dynamic pressure, which is why the aeroplane
// answers crisply at 110 kt and goes slack at 48 kt, and why a stall drops a wing.

import {
  add,
  attitudeOf,
  clamp,
  cross,
  dot,
  length,
  mix,
  normalize,
  quatBasis,
  quatFromAxis,
  quatIntegrate,
  quatIdentity,
  quatMul,
  randomStream,
  scale,
  toLocal,
  toWorld,
  vec3,
  DEG,
  RAD,
} from './math3d.js';
import { WATER_LEVEL } from './terrain.js';

/** The airframe: a 1,150 kg single-prop bush aeroplane with a 10.7 m wing. */
export const AIRFRAME = {
  name: 'Kestrel VX-2',
  mass: 1150,
  wingArea: 16.2,
  wingSpan: 10.7,
  aspectRatio: 10.7 ** 2 / 16.2,
  cl0: 0.26,
  clPerRad: 5.1,
  clMax: 1.46,
  stallAlpha: 15.5 * RAD,
  cd0: 0.031,
  oswald: 0.78,
  staticThrust: 4150,
  thrustFalloff: 118, // m/s at which propeller thrust has run out
  fuelCapacity: 132, // kg
  burnIdle: 0.016,
  burnFull: 0.2,
  neverExceed: 94, // m/s true: past it the airframe starts taking damage
  gearHeight: 1.45,
  vne: 94,
  rotate: 29, // m/s, about 56 kt
  flapStages: [0, 10, 25, 38],
};

export const MS_TO_KT = 1.94384;
export const M_TO_FT = 3.28084;

/** Air density at an altitude, dropping off with the standard atmosphere's scale height. */
export function airDensity(altitude) {
  return 1.225 * Math.exp(-Math.max(altitude, 0) / 8420);
}

/** The lift coefficient at an angle of attack, including the collapse past the stall. */
export function liftCoefficient(alpha, flapDeg) {
  const flapLift = flapDeg * 0.0128;
  const sign = alpha < 0 ? -1 : 1;
  const a = Math.abs(alpha);
  const linear = AIRFRAME.cl0 * sign + AIRFRAME.clPerRad * alpha;
  if (a <= AIRFRAME.stallAlpha) return clamp(linear + flapLift, -AIRFRAME.clMax - 0.4, AIRFRAME.clMax + flapLift);
  // Past the critical angle the wing stops working: lift decays and the aeroplane becomes a brick.
  const over = a - AIRFRAME.stallAlpha;
  const peak = AIRFRAME.clMax + flapLift;
  return sign * peak * Math.exp(-over * 4.4) * (1 - clamp(over * 0.5, 0, 0.55));
}

/** What the pilot is asking for this step. */
export class Controls {
  constructor() {
    this.pitch = 0; // -1 nose down .. +1 nose up
    this.roll = 0; // -1 left .. +1 right
    this.yaw = 0; // rudder, -1 left .. +1 right
    this.throttle = 0;
    this.brake = 0;
    this.flapStage = 0;
    this.gearDown = true;
  }
}

/** The aeroplane: its state, the forces on it this step and the events it reports. */
export class Aircraft {
  constructor(terrain, seed = 7) {
    this.terrain = terrain;
    this.noise = randomStream(seed * 7919 + 13);
    this.controls = new Controls();
    this.reset();
  }

  /** Puts the aeroplane somewhere, as the sortie or a screenshot pose asks. */
  reset(pose = {}) {
    const r = this.terrain.runway;
    this.position = pose.position
      ? vec3(pose.position.x, pose.position.y, pose.position.z)
      : vec3(r.threshold.x + r.axis.x * 90, r.elevation + AIRFRAME.gearHeight, r.threshold.z + r.axis.z * 90);
    const heading = pose.heading === undefined ? r.heading : pose.heading;
    this.orientation = quatMul(
      quatFromAxis(vec3(0, 1, 0), heading * RAD),
      // Nose up is a negative turn about the right wing, bank right a negative turn about the nose.
      quatMul(quatFromAxis(vec3(1, 0, 0), -(pose.pitch ?? 0) * RAD), quatFromAxis(vec3(0, 0, 1), -(pose.bank ?? 0) * RAD)),
    );
    this.basis = quatBasis(this.orientation);
    const speed = pose.speed ?? 0;
    this.velocity = scale(this.basis.forward, speed);
    this.rate = vec3(0, 0, 0);
    this.controls.throttle = pose.throttle ?? 0;
    this.controls.flapStage = pose.flapStage ?? 0;
    this.controls.gearDown = pose.gearDown ?? true;
    this.controls.pitch = 0;
    this.controls.roll = 0;
    this.controls.yaw = 0;
    this.controls.brake = 0;
    this.fuel = pose.fuel ?? AIRFRAME.fuelCapacity;
    this.damage = pose.damage ?? 0;
    this.rpm = pose.throttle ? 0.2 + 0.8 * pose.throttle : 0.18;
    this.propPhase = 0;
    this.alpha = 0;
    this.lastAlpha = 0;
    this.beta = 0;
    this.gLoad = 1;
    this.verticalSpeed = 0;
    this.airspeed = speed;
    this.stalled = false;
    this.stallFactor = 0;
    this.liftNow = 0;
    this.weightOnWheels = 1;
    this.onGround = this.position.y <= this.groundHeight() + AIRFRAME.gearHeight + 0.2;
    this.crashed = false;
    this.crashReason = '';
    this.engineRunning = true;
    this.elapsed = 0;
    this.surfaces = { elevator: 0, aileron: 0, rudder: 0, flap: 0 };
    this.lastTouchdownRate = 0;
    this.events = [];
  }

  /** The ground directly beneath the aeroplane. */
  groundHeight() {
    return this.terrain.heightAt(this.position.x, this.position.z);
  }

  /** Height above the ground, what the radio altimeter shows. */
  get radarAltitude() {
    return this.position.y - Math.max(this.groundHeight(), WATER_LEVEL);
  }

  /** Height above the lake, what the barometric altimeter shows. */
  get altitude() {
    return this.position.y;
  }

  /** Indicated airspeed: true airspeed thinned by the air it is flying through. */
  get indicatedAirspeed() {
    return this.airspeed * Math.sqrt(airDensity(this.position.y) / 1.225);
  }

  get attitude() {
    return attitudeOf(this.basis);
  }

  get flapAngle() {
    return AIRFRAME.flapStages[this.controls.flapStage] ?? 0;
  }

  get fuelFraction() {
    return clamp(this.fuel / AIRFRAME.fuelCapacity, 0, 1);
  }

  /** True while the wing is close enough to the stall to shake and buzz. */
  get stallWarning() {
    return Math.abs(this.alpha) > AIRFRAME.stallAlpha * 0.82 && !this.onGround;
  }

  get overspeed() {
    return this.airspeed > AIRFRAME.vne;
  }

  /** The thrust the propeller makes at this speed and throttle. */
  thrustNow() {
    if (!this.engineRunning) return 0;
    const health = 1 - clamp(this.damage, 0, 1) * 0.55;
    const bite = clamp(1 - this.airspeed / AIRFRAME.thrustFalloff, 0.08, 1);
    return AIRFRAME.staticThrust * this.rpm * bite * health;
  }

  /** One step of the model, `dt` seconds. Returns the events it raised. */
  step(dt) {
    this.events = [];
    if (this.crashed) {
      this.rpm = Math.max(0, this.rpm - dt * 1.4);
      return this.events;
    }
    this.elapsed += dt;
    const c = this.controls;

    // The engine spools toward the lever, and stops when the tank runs dry.
    if (this.fuel <= 0) {
      this.fuel = 0;
      if (this.engineRunning) {
        this.engineRunning = false;
        this.events.push({ type: 'engine-out' });
      }
    }
    const target = this.engineRunning ? 0.17 + 0.83 * c.throttle : 0;
    this.rpm += (target - this.rpm) * clamp(dt * 2.4, 0, 1);
    if (this.engineRunning) {
      this.fuel = Math.max(0, this.fuel - (AIRFRAME.burnIdle + AIRFRAME.burnFull * c.throttle ** 1.35) * dt);
    }
    this.propPhase = (this.propPhase + this.rpm * dt * 42) % (Math.PI * 2);

    // Relative wind in body axes gives the angle of attack and the sideslip.
    const basis = quatBasis(this.orientation);
    this.basis = basis;
    const wind = this.windAt();
    const relative = add(this.velocity, scale(wind, -1));
    const v = length(relative);
    this.airspeed = v;
    const vb = toLocal(basis, relative);
    this.alpha = v > 1.2 ? Math.atan2(-vb.y, Math.max(vb.z, 0.6)) : 0;
    this.beta = v > 1.2 ? Math.asin(clamp(vb.x / v, -1, 1)) : 0;
    const rho = airDensity(this.position.y);
    const q = 0.5 * rho * v * v;
    const wasStalled = this.stalled;
    this.stalled = Math.abs(this.alpha) > AIRFRAME.stallAlpha && v > 6;
    this.stallFactor = clamp((Math.abs(this.alpha) - AIRFRAME.stallAlpha * 0.78) / (AIRFRAME.stallAlpha * 0.5), 0, 1);
    if (this.stalled && !wasStalled) this.events.push({ type: 'stall' });

    // Aerodynamic forces, body axes: lift across the relative wind, drag along it.
    const cl = liftCoefficient(this.alpha, this.flapAngle);
    const induced = (cl * cl) / (Math.PI * AIRFRAME.aspectRatio * AIRFRAME.oswald);
    const extras =
      (c.gearDown ? 0.019 : 0) + this.flapAngle * 0.00055 + clamp(this.damage, 0, 1) * 0.02 + Math.abs(this.beta) * 0.09;
    const lift = q * AIRFRAME.wingArea * cl;
    this.liftNow = lift;
    const drag = q * AIRFRAME.wingArea * (AIRFRAME.cd0 + induced + extras);
    const side = -q * AIRFRAME.wingArea * 1.1 * this.beta;
    const dragDir = v > 0.2 ? scale(normalize(relative), -1) : vec3(0, 0, 0);
    const liftBody = v > 1.2 ? normalize(vec3(0, vb.z, -vb.y)) : vec3(0, 1, 0);
    let force = scale(basis.forward, this.thrustNow());
    force = add(force, scale(toWorld(basis, liftBody), lift));
    force = add(force, scale(dragDir, drag));
    force = add(force, scale(basis.right, side));
    force = add(force, vec3(0, -AIRFRAME.mass * 9.81, 0));

    // What the pilot feels, and what bends the airframe.
    this.gLoad = mix(this.gLoad, (lift * Math.cos(this.beta)) / (AIRFRAME.mass * 9.81), clamp(dt * 6, 0, 1));
    if (Math.abs(this.gLoad) > 5.2 && !this.onGround) this.addDamage((Math.abs(this.gLoad) - 5.2) * dt * 0.09, 'over-g');
    if (this.overspeed) this.addDamage((this.airspeed - AIRFRAME.vne) * dt * 0.012, 'overspeed');

    this.applyControlRates(dt, q, v);

    const accel = scale(force, 1 / AIRFRAME.mass);
    this.velocity = add(this.velocity, scale(accel, dt));
    const next = add(this.position, scale(this.velocity, dt));
    this.verticalSpeed = mix(this.verticalSpeed, this.velocity.y, clamp(dt * 8, 0, 1));
    this.position = next;
    this.orientation = quatIntegrate(this.orientation, this.rate, dt);
    this.basis = quatBasis(this.orientation);
    this.settleSurfaces(dt);
    this.resolveGround(dt);
    return this.events;
  }

  /** A light, height-dependent breeze, so the air is never perfectly still. */
  windAt() {
    const t = this.elapsed;
    const gust = Math.sin(t * 0.31) * 0.6 + Math.sin(t * 0.77 + 1.3) * 0.35;
    const strength = 1.8 + clamp(this.position.y / 900, 0, 1) * 3.4;
    return vec3(Math.cos(0.9) * strength + gust, gust * 0.22, Math.sin(0.9) * strength);
  }

  /**
   * The stick, the rudder and the aeroplane's own stability, as a body angular velocity.
   *
   * Signs follow the right-hand rule in body axes, which is worth stating once: a positive rate
   * about +x (the right wing) pitches the nose DOWN, about +y (the canopy) yaws RIGHT, and about
   * +z (the nose) rolls LEFT. Control power follows dynamic pressure, so the same stick deflection
   * does far less at 50 kt than at 130 kt, and a stalled wing barely answers at all.
   */
  applyControlRates(dt, q, v) {
    const c = this.controls;
    const authority = clamp(q / 1500, 0, 1.35);
    const slack = this.stalled ? 0.3 : 1 - this.stallFactor * 0.45;
    const damaged = 1 - clamp(this.damage, 0, 1) * 0.35;
    const power = authority * slack * damaged;

    const pitchCommand = -c.pitch * 1.2 * power; // stick back is nose up
    const rollCommand = -c.roll * 1.95 * power; // stick right rolls right, about 110 deg/s
    const yawCommand = c.yaw * 0.78 * power;

    // Static stability: the fin turns the nose into the relative wind, the dihedral rolls level,
    // and the tailplane pushes the nose down whenever the angle of attack grows. The pitch gain is
    // stiff enough that stick position sets an angle of attack rather than a rate, which is how a
    // trimmed aeroplane really answers, and why the nose does not wander off on its own.
    const weathercock = this.beta * 1.35 * authority;
    const pitchStability = (this.alpha - 0.05) * 2.4 * authority;
    // Pitch damping, two terms. The tailplane answers how fast the angle of attack is changing,
    // which settles the quick wobble after a stick input; and it answers the flight path itself,
    // which is what damps the long speed-for-height exchange. Without the second term the Kestrel
    // porpoises its way up every climb — the real phugoid, but far too lively to fly.
    const alphaRate = (this.alpha - this.lastAlpha) / Math.max(dt, 1e-4);
    this.lastAlpha = this.alpha;
    const pitchDamping =
      clamp(alphaRate, -4, 4) * 0.42 * authority + clamp(this.velocity.y / 14, -1.2, 1.2) * 0.34 * authority;
    const rollLevelling = -this.basis.right.y * 0.42 * authority * (this.onGround ? 0 : 1);
    const adverseYaw = -c.roll * 0.16 * authority;

    const desired = vec3(
      pitchCommand + pitchStability + pitchDamping,
      yawCommand + weathercock + adverseYaw,
      rollCommand + rollLevelling,
    );
    // A stall drops the low wing and breaks the nose down; the airframe's own small asymmetry
    // decides the rest, so two stalls are never quite the same.
    if (this.stalled) {
      const bias = (this.noise() - 0.5) * 0.06;
      desired.z += (this.basis.right.y > 0 ? 0.9 : -0.9) * this.stallFactor * 0.7 + bias;
      desired.x += this.stallFactor * 0.55;
    }
    if (this.onGround) {
      desired.z *= 0.25;
      desired.x = clamp(desired.x, -0.9, 0.6);
      // Nosewheel steering, strong when rolling slowly.
      desired.y = c.yaw * clamp(1.6 - v / 24, 0.1, 1.6) + desired.y * 0.3;
    }
    const smoothing = clamp(dt * 7.5, 0, 1);
    this.rate = vec3(
      mix(this.rate.x, desired.x, smoothing),
      mix(this.rate.y, desired.y, smoothing),
      mix(this.rate.z, desired.z, smoothing),
    );
  }

  /** The control surfaces lag the stick a little, which is what the chase camera shows. */
  settleSurfaces(dt) {
    const k = clamp(dt * 9, 0, 1);
    const s = this.surfaces;
    s.elevator = mix(s.elevator, this.controls.pitch, k);
    s.aileron = mix(s.aileron, this.controls.roll, k);
    s.rudder = mix(s.rudder, this.controls.yaw, k);
    s.flap = mix(s.flap, this.flapAngle / 38, clamp(dt * 1.6, 0, 1));
  }

  /** Wheels, water and rock: what happens when the aeroplane meets the ground. */
  resolveGround(dt) {
    const ground = this.groundHeight();
    const floor = Math.max(ground, WATER_LEVEL) + AIRFRAME.gearHeight;
    if (this.position.y > floor + 0.02) {
      if (this.onGround) {
        this.onGround = false;
        this.events.push({ type: 'liftoff', speed: this.airspeed });
      }
      return;
    }
    const sink = -this.velocity.y;
    const att = this.attitude;
    const onPavement = this.terrain.runway.contains(this.position.x, this.position.z);
    const overWater = ground < WATER_LEVEL;
    const flat = this.terrain.slopeAt(this.position.x, this.position.z) < 0.09;
    const wheelsReady = this.controls.gearDown && Math.abs(att.bank) < 14 && att.pitch > -9 && att.pitch < 16;
    const gentle = sink < 4.2;

    if (overWater || !wheelsReady || !gentle || (!onPavement && !flat)) {
      this.crash(
        overWater ? 'ditched in the lake' : !this.controls.gearDown ? 'landed with the gear up' : !gentle ? 'hit the ground too hard' : 'ran into rising ground',
      );
      return;
    }

    if (!this.onGround) {
      this.onGround = true;
      this.lastTouchdownRate = sink;
      this.events.push({ type: 'touchdown', sink, onPavement, speed: this.airspeed, centre: this.terrain.runway.localOf(this.position.x, this.position.z) });
    }
    // How much of the aeroplane's weight the wheels are still carrying. As the wing takes over, the
    // undercarriage stops holding the nose down and stops scrubbing speed off — which is exactly
    // what lets the Kestrel rotate and fly away instead of being pinned to the tarmac.
    const weightOnWheels = clamp(1 - this.liftNow / (AIRFRAME.mass * 9.81), 0, 1);
    this.weightOnWheels = weightOnWheels;
    this.position.y = Math.max(this.position.y, floor);
    // The wheels stop it sinking; they never hold it down once it wants to climb.
    if (this.velocity.y < 0) this.velocity.y = 0;
    const rollingDrag = (onPavement ? 0.42 : 1.25) * weightOnWheels;
    const brake = this.controls.brake * (onPavement ? 5.6 : 3.4) * weightOnWheels;
    const speed = Math.sqrt(this.velocity.x ** 2 + this.velocity.z ** 2);
    if (speed > 0.05) {
      const decel = clamp(((rollingDrag + brake) * dt) / Math.max(speed, 1), 0, 1);
      this.velocity.x -= this.velocity.x * decel;
      this.velocity.z -= this.velocity.z * decel;
      // The wheels hold the aeroplane straight: side velocity is scrubbed off.
      const sideways = dot(this.velocity, this.basis.right);
      this.velocity = add(this.velocity, scale(this.basis.right, -sideways * clamp(dt * 4.5 * weightOnWheels, 0, 1)));
    }
    this.alignToGround(dt * weightOnWheels);
  }

  /**
   * Sitting on its wheels the aeroplane takes the ground's attitude, not the air's: the body up axis
   * is turned a little of the way toward the surface normal each step, about the axis between them.
   */
  alignToGround(dt) {
    const level = this.terrain.normalAt(this.position.x, this.position.z);
    const axis = cross(this.basis.up, level);
    const sin = length(axis);
    if (sin < 1e-5) return;
    const angle = Math.atan2(sin, clamp(dot(this.basis.up, level), -1, 1));
    const step = angle * clamp(dt * 2.4, 0, 1);
    if (Math.abs(step) < 1e-6) return;
    this.orientation = quatMul(quatFromAxis(scale(axis, 1 / sin), step), this.orientation);
    this.basis = quatBasis(this.orientation);
  }

  /** Bends the airframe, and gives up when there is nothing left to bend. */
  addDamage(amount, reason) {
    if (amount <= 0) return;
    this.damage = clamp(this.damage + amount, 0, 1);
    if (this.damage >= 1 && !this.crashed) this.crash(reason === 'overspeed' ? 'tore the wings off' : 'broke the airframe');
  }

  /** Ends the sortie the hard way. */
  crash(reason) {
    if (this.crashed) return;
    this.crashed = true;
    this.crashReason = reason;
    this.damage = 1;
    this.engineRunning = false;
    this.velocity = scale(this.velocity, 0.08);
    this.events.push({ type: 'crash', reason, speed: this.airspeed });
  }

  /** A short line of numbers for the debug readout and the smoke test. */
  describe() {
    const a = this.attitude;
    return `${(this.indicatedAirspeed * MS_TO_KT).toFixed(0)}kt ${(this.altitude * M_TO_FT).toFixed(0)}ft hdg${a.heading.toFixed(0)} aoa${(this.alpha * DEG).toFixed(1)}`;
  }
}

/** The glide the Kestrel makes with the engine stopped, used by the briefing and the smoke test. */
export function bestGlideSpeed() {
  const clBest = Math.sqrt(AIRFRAME.cd0 * Math.PI * AIRFRAME.aspectRatio * AIRFRAME.oswald);
  return Math.sqrt((2 * AIRFRAME.mass * 9.81) / (1.225 * AIRFRAME.wingArea * clBest));
}
