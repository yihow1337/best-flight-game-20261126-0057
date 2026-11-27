// main.js — Cirrus Seven: boot, the fixed-step loop, the cameras and the state machine.
//
// The canvas is always 1280x720 and CSS scales it to the window, so the display's layout is the
// same everywhere and a screenshot is the same pixels on any machine. The simulation runs on a
// fixed 1/120 s step with an accumulator, so the flight model never sees a frame-rate-shaped dt,
// and the renderer draws whatever the latest step left behind.

// The import order here is also the order the dossier lists the game's sources in, so the modules
// are named from the smallest and most self-contained outward: the maths, then what the pilot
// touches, then the aeroplane, the world, the display, and last the renderer that draws it all.
import { add, clamp, cross, mix, normalize, scale, sub, vec3, wrapHeading } from './math3d.js';
import { Input } from './input.js';
import { SoundSystem } from './audio.js';
import { Aircraft, AIRFRAME, MS_TO_KT, M_TO_FT } from './flight.js';
import { Terrain } from './terrain.js';
import { Mission, SORTIES, legTo } from './mission.js';
import { Hud } from './hud.js';
import { Cockpit } from './cockpit.js';
import { Screens, titleOrbit } from './screens.js';
import { SHOTS, applyShot, shotRequest, sortieOf } from './shots.js';
import { papiSignal } from './scenery.js';
import { Renderer } from './render.js';
import { CHASE_OFFSET, EYE_POINT } from './aircraft.js';

/** The simulation's step, and the most of them one frame will ever run. */
const SIM_STEP = 1 / 120;
const MAX_STEPS = 10;

/** The game: one valley, one aeroplane, one sortie at a time. */
export class Game {
  constructor(canvas, seed = 7) {
    this.canvas = canvas;
    this.seed = seed;
    this.width = canvas.width;
    this.height = canvas.height;
    this.terrain = new Terrain(seed);
    this.aircraft = new Aircraft(this.terrain, seed);
    this.renderer = new Renderer(canvas, this.terrain);
    this.ctx = this.renderer.ctx;
    this.hud = new Hud(this.width, this.height);
    this.cockpitPanel = new Cockpit(this.width, this.height);
    this.screens = new Screens(this.width, this.height);
    this.sound = new SoundSystem();
    this.input = new Input(canvas);
    this.state = 'title';
    this.choice = 0;
    this.view = 'chase';
    this.time = 0;
    this.accumulator = 0;
    this.lastFrame = 0;
    this.muted = false;
    this.chase = { back: CHASE_OFFSET.z, up: CHASE_OFFSET.y, lag: 0.16 };
    this.cameraPosition = vec3(0, 200, -400);
    this.cameraBasis = { right: vec3(1, 0, 0), up: vec3(0, 1, 0), forward: vec3(0, 0, 1) };
    this.mission = new Mission(SORTIES[0], this.terrain, seed);
    this.fov = 66;
    this.frames = 0;
  }

  /** Starts listening and running. */
  boot() {
    this.input.attach();
    this.prepareSortie(this.choice);
    this.placeForOrbit(0);
    this.lastFrame = performance.now();
    const frame = (now) => {
      this.tick((now - this.lastFrame) / 1000);
      this.lastFrame = now;
      this.animation = window.requestAnimationFrame(frame);
    };
    this.animation = window.requestAnimationFrame(frame);
  }

  /** Builds the sortie at `index` and puts the aeroplane on the threshold of 07. */
  prepareSortie(index) {
    this.choice = ((index % SORTIES.length) + SORTIES.length) % SORTIES.length;
    const sortie = SORTIES[this.choice];
    this.mission = new Mission(sortie, this.terrain, this.seed);
    const runway = this.terrain.runway;
    this.aircraft.reset({
      position: vec3(
        runway.threshold.x + runway.axis.x * 70,
        runway.elevation + AIRFRAME.gearHeight,
        runway.threshold.z + runway.axis.z * 70,
      ),
      heading: runway.heading,
      speed: 0,
      throttle: 0,
      gearDown: true,
      flapStage: 1,
      fuel: sortie.fuel,
    });
    this.updateCamera(0.1);
  }

  /** The first legs of the route, as the briefing prints them. */
  routeLines() {
    const from = this.aircraft.position;
    return this.mission.objectives.slice(0, 5).map((objective, i) => {
      const leg = legTo(i === 0 ? from : this.mission.objectives[i - 1].position, objective.position);
      const label = objective.kind === 'drop' ? 'OUTPOST' : 'GATE';
      return `${label} ${i + 1}  ${String(Math.round(leg.bearing)).padStart(3, '0')}°  ${(leg.range / 1000).toFixed(1)} km`;
    });
  }

  /** One frame: advance whatever the current state advances, then draw it. */
  tick(elapsed) {
    const dt = clamp(elapsed, 0, 0.1);
    this.time += dt;
    switch (this.state) {
      case 'title':
        this.tickTitle(dt);
        break;
      case 'briefing':
        this.tickBriefing(dt);
        break;
      case 'flying':
        this.tickFlying(dt);
        break;
      case 'paused':
        this.tickPaused(dt);
        break;
      default:
        this.tickResult(dt);
        break;
    }
    this.input.endFrame();
    this.frames++;
  }

  /** The hangar: choose a sortie while the camera drifts round the basin. */
  tickTitle(dt) {
    const menu = this.input.menuActions();
    if (this.input.anyInput) this.sound.resume();
    if (menu.up) {
      this.prepareSortie(this.choice - 1);
      this.sound.click();
    }
    if (menu.down) {
      this.prepareSortie(this.choice + 1);
      this.sound.click();
    }
    if (menu.one) this.prepareSortie(0);
    if (menu.two) this.prepareSortie(1);
    if (menu.three) this.prepareSortie(2);
    if (this.input.tapped('KeyC')) this.view = this.view === 'chase' ? 'cockpit' : 'chase';
    if (menu.mute) this.toggleMute();
    if (menu.confirm) {
      this.state = 'briefing';
      this.sound.click();
    }
    this.placeForOrbit(this.time);
    this.drawWorld({ showAircraft: false, view: 'chase' });
    this.screens.drawTitle(this.ctx, { time: this.time, choice: this.choice, seed: this.seed, view: this.view });
    void dt;
  }

  /** The briefing card, over the same drifting valley. */
  tickBriefing(dt) {
    const menu = this.input.menuActions();
    if (menu.confirm) {
      this.startSortie();
      return;
    }
    if (menu.back) {
      this.state = 'title';
      return;
    }
    this.placeForOrbit(this.time);
    this.drawWorld({ showAircraft: false, view: 'chase' });
    this.screens.drawBriefing(this.ctx, { time: this.time, mission: this.mission, route: this.routeLines() });
    void dt;
  }

  /** Rolling: the sortie is live. */
  startSortie() {
    this.prepareSortie(this.choice);
    this.mission.begin();
    this.state = 'flying';
    this.sound.resume();
    this.accumulator = 0;
  }

  /** The flying state: input, the fixed-step model, the sortie, then the frame. */
  tickFlying(dt) {
    const actions = this.input.applyTo(this.aircraft, dt);
    this.handleActions(actions);
    if (this.state !== 'flying') return;

    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= SIM_STEP && steps < MAX_STEPS) {
      const events = this.aircraft.step(SIM_STEP);
      for (const event of events) this.reactTo(event);
      this.mission.update(this.aircraft, SIM_STEP, events);
      this.accumulator -= SIM_STEP;
      steps++;
    }
    // A long stall of the page (a background tab) must not be paid off in one burst of steps.
    if (steps >= MAX_STEPS) this.accumulator = 0;
    this.updateCamera(dt);
    this.sound.update(this.aircraft, dt);
    if (this.mission.outcome === 'won' || this.mission.outcome === 'lost') {
      this.state = 'result';
      if (this.mission.outcome === 'won') this.sound.fanfare();
    }
    this.drawFlightFrame();
  }

  /** Paused: the world is still drawn, nothing moves. */
  tickPaused(dt) {
    const menu = this.input.menuActions();
    if (this.input.tapped('KeyP')) this.state = 'flying';
    if (this.input.tapped('KeyR')) {
      this.startSortie();
      return;
    }
    if (menu.back) {
      this.state = 'title';
      this.prepareSortie(this.choice);
      return;
    }
    this.drawFlightFrame();
    this.screens.drawPause(this.ctx, { time: this.time, mission: this.mission });
    void dt;
  }

  /** The report, with the last frame of the sortie behind it. */
  tickResult(dt) {
    const menu = this.input.menuActions();
    if (this.input.tapped('KeyR')) {
      this.startSortie();
      return;
    }
    if (menu.back || menu.confirm) {
      this.state = 'title';
      this.prepareSortie(this.choice);
      return;
    }
    // The world keeps turning over: the wreck settles, the propeller winds down.
    this.aircraft.step(Math.min(dt, SIM_STEP * 4));
    this.updateCamera(dt);
    this.sound.update(this.aircraft, dt);
    this.drawFlightFrame();
    this.screens.drawResult(this.ctx, {
      time: this.time,
      mission: this.mission,
      report: this.mission.report(this.aircraft),
    });
    void dt;
  }

  /** The one-shot keys: gear, flaps, view, pause, restart, mute. */
  handleActions(actions) {
    if (actions.gear && !this.aircraft.onGround) {
      this.aircraft.controls.gearDown = !this.aircraft.controls.gearDown;
      this.sound.gear(this.aircraft.controls.gearDown);
    } else if (actions.gear) {
      this.mission.say('Wheels are on the ground', 1.6);
    }
    if (actions.flapsDown || actions.flapsUp) {
      const stage = clamp(
        this.aircraft.controls.flapStage + (actions.flapsDown ? 1 : -1),
        0,
        AIRFRAME.flapStages.length - 1,
      );
      if (stage !== this.aircraft.controls.flapStage) {
        this.aircraft.controls.flapStage = stage;
        this.sound.flaps();
      }
    }
    if (actions.view) this.view = this.view === 'chase' ? 'cockpit' : 'chase';
    if (actions.mute) this.toggleMute();
    if (actions.restart) this.startSortie();
    else if (actions.pause) this.state = 'paused';
  }

  /** Turns a flight-model event into a sound. */
  reactTo(event) {
    if (event.type === 'touchdown') this.sound.touchdown(event.sink);
    else if (event.type === 'crash') this.sound.crash();
    else if (event.type === 'liftoff') this.sound.gear(false);
  }

  toggleMute() {
    this.muted = !this.muted;
    this.sound.setMuted(this.muted);
  }

  /**
   * The cameras. The cockpit sits at the pilot's eye and shares the airframe's attitude exactly.
   * The chase camera hangs behind and above on a spring, and takes only part of the aeroplane's
   * roll — enough to feel the bank, not enough to throw the horizon over and fight the pilot.
   */
  updateCamera(dt, snap = false) {
    const aircraft = this.aircraft;
    const basis = aircraft.basis;
    if (this.view === 'cockpit') {
      this.cameraPosition = add(
        aircraft.position,
        vec3(
          basis.right.x * EYE_POINT.x + basis.up.x * EYE_POINT.y + basis.forward.x * EYE_POINT.z,
          basis.right.y * EYE_POINT.x + basis.up.y * EYE_POINT.y + basis.forward.y * EYE_POINT.z,
          basis.right.z * EYE_POINT.x + basis.up.z * EYE_POINT.y + basis.forward.z * EYE_POINT.z,
        ),
      );
      this.cameraBasis = basis;
      this.fov = 70;
      return;
    }
    // Where the camera wants to be: behind the nose, above the spine, mostly level. Taking only
    // 40 % of the airframe's up axis is what keeps the horizon from rolling over in a hard bank.
    const upRef = normalize(vec3(basis.up.x * 0.4, mix(1, basis.up.y, 0.4), basis.up.z * 0.4));
    const behind = normalize(vec3(basis.forward.x, basis.forward.y * 0.72, basis.forward.z));
    const want = add(add(aircraft.position, scale(behind, -this.chase.back)), scale(upRef, this.chase.up));
    const ground = this.terrain.heightAt(want.x, want.z) + 3.4;
    if (want.y < ground) want.y = ground;
    // The spring is what makes the chase camera feel attached rather than welded; a screenshot pose
    // asks it to snap, since there is no previous frame for it to swing in from.
    const lag = snap ? 1 : clamp(dt / Math.max(this.chase.lag, 0.001), 0, 1);
    this.cameraPosition = add(this.cameraPosition, scale(sub(want, this.cameraPosition), lag));
    // Look at a point a little ahead of the aeroplane, so it sits low in the frame with the
    // horizon and whatever it is flying at above it.
    const look = add(aircraft.position, scale(basis.forward, 7.5));
    const forward = normalize(sub(look, this.cameraPosition));
    const right = normalize(cross(upRef, forward));
    this.cameraBasis = { right, up: cross(forward, right), forward };
    this.fov = 66;
  }

  /** Parks the camera on a slow orbit of the basin, for the title and briefing cards. */
  placeForOrbit(time) {
    const orbit = titleOrbit(time);
    const centre = this.terrain.runway.centre;
    this.cameraPosition = vec3(
      centre.x + Math.sin(orbit.angle) * orbit.radius,
      this.terrain.runway.elevation + orbit.height,
      centre.z + Math.cos(orbit.angle) * orbit.radius,
    );
    const look = vec3(centre.x, this.terrain.runway.elevation + 40, centre.z);
    const forward = normalize(sub(look, this.cameraPosition));
    const right = normalize(cross(vec3(0, 1, 0), forward));
    this.cameraBasis = { right, up: cross(forward, right), forward };
    this.fov = 66;
  }

  /** Draws the world from the current camera. */
  drawWorld(options = {}) {
    this.renderer.renderFrame({
      eye: this.cameraPosition,
      basis: this.cameraBasis,
      fov: options.fov ?? this.fov,
      aircraft: this.aircraft,
      showAircraft: options.showAircraft ?? true,
      view: options.view ?? this.view,
      gates: this.mission ? this.mission.objectives : [],
      time: this.time,
    });
  }

  /** Everything the display and the panel read, gathered in one place and owned by neither. */
  readout() {
    return {
      aircraft: this.aircraft,
      camera: this.renderer.camera,
      mission: this.mission,
      terrain: this.terrain,
      view: this.view,
      time: this.time,
      papi: papiSignal(this.aircraft.position, this.terrain.runway),
      target: this.mission ? this.mission.target : null,
      message: this.mission ? this.mission.message : '',
    };
  }

  /** The world, then the display, then the panel if the pilot is sitting behind one. */
  drawFlightFrame() {
    this.drawWorld();
    const state = this.readout();
    if (this.view === 'cockpit') this.cockpitPanel.draw(this.ctx, state);
    this.hud.draw(this.ctx, state);
  }

  /** Renders exactly one frame of a named shot, for the screenshots. */
  renderShot(request) {
    const shot = SHOTS[request.name];
    this.seed = request.seed;
    this.terrain = new Terrain(request.seed);
    this.aircraft = new Aircraft(this.terrain, request.seed);
    this.renderer = new Renderer(this.canvas, this.terrain);
    this.ctx = this.renderer.ctx;
    this.mission = new Mission(sortieOf(shot), this.terrain, request.seed);
    this.fov = shot.fov;
    applyShot(shot, this);
    if (shot.screen === 'title') {
      this.placeForOrbit(shot.time);
      this.drawWorld({ showAircraft: false, view: 'chase' });
      this.screens.drawTitle(this.ctx, { time: shot.time, choice: 0, seed: this.seed, view: this.view });
    } else {
      this.drawWorld({ fov: shot.fov });
      if (request.hud) {
        const state = { ...this.readout(), time: shot.time };
        if (this.view === 'cockpit') this.cockpitPanel.draw(this.ctx, state);
        this.hud.draw(this.ctx, state);
      }
    }
    return {
      shot: request.name,
      seed: request.seed,
      polygons: this.renderer.stats.polygons,
      trees: this.renderer.stats.trees,
      readout: this.aircraft.describe(),
    };
  }
}

/**
 * Flies a sortie with no one at the controls, for `seconds` of simulated time, drawing every frame
 * exactly as the game does. Open ?selftest=40 and the console reports what happened: it exercises
 * the loop, the cameras, both views, the renderer, the display and the panel together, which is
 * the part a test of the flight model alone can never reach.
 */
export function runSelfTest(game, seconds) {
  const step = 1 / 60;
  const frames = Math.round(seconds / step);
  game.startSortie();
  let swapped = 0;
  for (let i = 0; i < frames; i++) {
    const t = i * step;
    const a = game.aircraft;
    // A crude autopilot: full power, rotate, climb away, then weave through the valley.
    a.controls.throttle = 1;
    a.controls.pitch = a.airspeed < AIRFRAME.rotate ? 0 : a.radarAltitude < 160 ? 0.3 : 0.1;
    a.controls.roll = a.radarAltitude > 220 ? Math.sin(t * 0.4) * 0.45 : 0;
    a.controls.yaw = 0;
    a.controls.gearDown = a.radarAltitude < 40;
    // Swap views every few seconds so the cockpit panel is drawn as often as the chase view.
    if (i % 180 === 0) {
      game.view = game.view === 'chase' ? 'cockpit' : 'chase';
      swapped++;
    }
    game.tick(step);
  }
  const att = game.aircraft.attitude;
  return {
    frames,
    viewSwaps: swapped,
    state: game.state,
    outcome: game.mission.outcome,
    score: Math.round(game.mission.score),
    altitudeFt: Math.round(game.aircraft.altitude * M_TO_FT),
    speedKt: Math.round(game.aircraft.indicatedAirspeed * MS_TO_KT),
    heading: Math.round(att.heading),
    polygons: game.renderer.stats.polygons,
    finite:
      Number.isFinite(game.aircraft.position.y) && Number.isFinite(att.bank) && Number.isFinite(game.aircraft.gLoad),
  };
}

/** A short line of the airframe's numbers, handy from the console. */
export function aircraftCard() {
  return `${AIRFRAME.name}: ${AIRFRAME.mass} kg, ${AIRFRAME.wingArea} m2 wing, VNE ${Math.round(AIRFRAME.vne * MS_TO_KT)} kt`;
}

/** Boots the game, or draws a single screenshot pose when the page is asked for one. */
function launch() {
  const canvas = document.getElementById('screen');
  if (!(canvas instanceof HTMLCanvasElement)) return;
  const request = shotRequest(window.location.search);
  const game = new Game(canvas, request.seed);
  window.cirrus = game;
  const selfTest = new URLSearchParams(window.location.search).get('selftest');
  if (selfTest !== null) {
    const report = runSelfTest(game, Math.min(Math.max(Number(selfTest) || 30, 1), 300));
    window.cirrusSelfTest = report;
    console.log(`cirrus selftest ${JSON.stringify(report)}`);
    document.title = `Cirrus Seven — selftest ${report.outcome}`;
    return;
  }
  if (request.name !== null) {
    const info = game.renderShot(request);
    document.title = `Cirrus Seven — ${info.shot}`;
    document.body.classList.add('shot');
    window.cirrusShot = info;
    return;
  }
  game.boot();
  const hint = document.getElementById('hint');
  if (hint) {
    window.setTimeout(() => hint.classList.add('faded'), 7000);
  }
}

/** The bearing from the strip to the highest summit, printed on the loading line. */
export function summitLine(terrain) {
  const peak = terrain.peaks[0];
  if (!peak) return '';
  return `${Math.round(peak.h)} m at ${String(Math.round(wrapHeading(peak.bearing))).padStart(3, '0')}°`;
}

launch();
