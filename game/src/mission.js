// mission.js — the three sorties, what each one wants, and what it pays.
//
// A sortie is a small state machine over the same aeroplane and the same valley. Gate Run is a race
// through eight gates; Supply Run is low navigation to three outposts on a fixed fuel load; the
// Checkride is a circuit judged on how well it is flown and how gently it ends. All three bank
// nothing until the Kestrel is back on Strip 07 with the wheels down, which is what makes the
// last two minutes of a good run tense.

import { clamp, dot, randomStream, sub, vec3, wrapHeading, RAD } from './math3d.js';
import { MS_TO_KT, M_TO_FT } from './flight.js';

/** The sorties a pilot can sign out, in the order the title screen lists them. */
export const SORTIES = [
  {
    id: 'gate-run',
    title: 'Gate Run',
    blurb: 'Eight gates round the basin, then home to Strip 07.',
    detail: 'Each gate pays 500 and the clock pays what is left. Miss one and you fly it again.',
    timeLimit: 330,
    fuel: 92,
  },
  {
    id: 'supply-run',
    title: 'Supply Run',
    blurb: 'Three outposts, one low pass each. Fuel is short.',
    detail: 'Drop below 1,000 ft above ground within 150 m of each marker. No clock, but no spare fuel.',
    timeLimit: 0,
    fuel: 52,
  },
  {
    id: 'checkride',
    title: 'Checkride',
    blurb: 'A circuit, a gate at 1,500 ft, and a real landing.',
    detail: 'Scored on the slope you fly, the centreline you hold and how softly the wheels touch.',
    timeLimit: 420,
    fuel: 70,
  },
];

/** One gate of a course, or one outpost of a supply run. */
class Objective {
  constructor(position, normal, radius, kind) {
    this.position = position;
    this.normal = normal;
    this.radius = radius;
    this.kind = kind; // 'gate' or 'drop'
    this.state = 'later'; // 'later' | 'next' | 'done'
  }
}

/** How well the landing went, which is most of what a sortie is scored on. */
function gradeLanding(touchdown, runway) {
  const sink = Math.abs(touchdown.sink);
  const offCentre = Math.abs(touchdown.centre.across);
  const smooth = clamp(1 - sink / 3.2, 0, 1);
  const straight = clamp(1 - offCentre / (runway.width * 0.5), 0, 1);
  const speed = clamp(1 - Math.abs(touchdown.speed * MS_TO_KT - 58) / 40, 0, 1);
  const score = Math.round(600 * smooth + 500 * straight + 400 * speed);
  const words =
    sink < 0.9 && offCentre < 8
      ? 'A landing the examiner would sign off'
      : sink < 1.8
        ? 'Firm but tidy'
        : sink < 3
          ? 'You will hear about that one'
          : 'The undercarriage forgives you, barely';
  return { score, words, smooth, straight, speed };
}

/** A sortie in progress: its objectives, its clock, its score and its verdict. */
export class Mission {
  constructor(sortie, terrain, seed = 7) {
    this.sortie = sortie;
    this.id = sortie.id;
    this.title = sortie.title;
    this.terrain = terrain;
    this.rng = randomStream(seed * 31 + sortie.id.length * 977);
    this.objectives = this.layOutCourse();
    this.index = 0;
    this.score = 0;
    this.bonus = 0;
    this.clock = sortie.timeLimit;
    this.elapsed = 0;
    this.outcome = 'briefing';
    this.verdict = '';
    this.message = '';
    this.messageUntil = 0;
    this.landing = null;
    this.previousPosition = null;
    this.hasLeftGround = false;
    this.missedGates = 0;
    this.bestSlope = 0;
    this.slopeSamples = 0;
    this.slopeTotal = 0;
    if (this.objectives.length > 0) this.objectives[0].state = 'next';
  }

  /** Builds the course this sortie flies, deterministically from the seed. */
  layOutCourse() {
    const terrain = this.terrain;
    const runway = terrain.runway;
    const rng = this.rng;
    const objectives = [];
    if (this.id === 'gate-run') {
      // A ring of gates round the basin, each one square to the leg that follows it.
      const legs = 8;
      const points = [];
      for (let i = 0; i < legs; i++) {
        const sweep = (i / legs) * Math.PI * 2 + 0.55;
        const reach = 1150 + rng() * 1050;
        const x = runway.centre.x + Math.sin(sweep) * reach;
        const z = runway.centre.z + Math.cos(sweep) * reach;
        const ground = terrain.heightAt(x, z);
        const agl = 110 + rng() * 170;
        points.push(vec3(x, Math.max(ground, 0) + agl, z));
      }
      for (let i = 0; i < points.length; i++) {
        const here = points[i];
        const next = points[(i + 1) % points.length];
        const normal = {
          x: next.x - here.x,
          y: (next.y - here.y) * 0.3,
          z: next.z - here.z,
        };
        const n = Math.hypot(normal.x, normal.y, normal.z) || 1;
        objectives.push(
          new Objective(here, vec3(normal.x / n, normal.y / n, normal.z / n), 52 + rng() * 22, 'gate'),
        );
      }
      return objectives;
    }
    if (this.id === 'supply-run') {
      // Three outposts: one on the far lake shore, one on a saddle, one down a valley.
      const spots = [
        { bearing: 318, reach: 1850 },
        { bearing: 92, reach: 2250 },
        { bearing: 206, reach: 1600 },
      ];
      for (const spot of spots) {
        const a = spot.bearing * RAD;
        const x = runway.centre.x + Math.sin(a) * spot.reach;
        const z = runway.centre.z + Math.cos(a) * spot.reach;
        const ground = Math.max(terrain.heightAt(x, z), 0);
        objectives.push(new Objective(vec3(x, ground + 26, z), vec3(0, 1, 0), 150, 'drop'));
      }
      return objectives;
    }
    // The checkride: one gate on the downwind leg, at circuit height.
    const a = (runway.heading + 118) * RAD;
    const x = runway.centre.x + Math.sin(a) * 1500;
    const z = runway.centre.z + Math.cos(a) * 1500;
    objectives.push(
      new Objective(
        vec3(x, runway.elevation + 1500 / M_TO_FT, z),
        vec3(Math.sin((runway.heading + 180) * RAD), 0, Math.cos((runway.heading + 180) * RAD)),
        78,
        'gate',
      ),
    );
    return objectives;
  }

  /** The objective the HUD should be pointing at: the next gate, or the runway once they are flown. */
  get target() {
    const live = this.objectives[this.index];
    if (live !== undefined) {
      return { position: live.position, colour: '#ffcf4d', kind: live.kind };
    }
    const runway = this.terrain.runway;
    return {
      position: vec3(runway.threshold.x, runway.elevation + 30, runway.threshold.z),
      colour: '#5dff9a',
      kind: 'runway',
    };
  }

  /** The gates as the renderer wants them, with the live one marked. */
  get gates() {
    return this.objectives.filter((o) => o.kind === 'gate');
  }

  /** The outposts, which are drawn as ground markers rather than rings. */
  get drops() {
    return this.objectives.filter((o) => o.kind === 'drop');
  }

  /** Puts a line on the display for a few seconds. */
  say(text, seconds = 3.4) {
    this.message = text;
    this.messageUntil = this.elapsed + seconds;
  }

  /** One step of the sortie: objectives, clock, and whether it is over. */
  update(aircraft, dt, events) {
    if (this.outcome !== 'flying') return;
    this.elapsed += dt;
    if (this.messageUntil < this.elapsed) this.message = '';
    if (this.sortie.timeLimit > 0) {
      this.clock = Math.max(0, this.sortie.timeLimit - this.elapsed);
      if (this.clock <= 0) {
        this.fail('Out of time');
        return;
      }
    }
    if (!aircraft.onGround) this.hasLeftGround = true;

    for (const event of events) {
      if (event.type === 'crash') {
        this.fail(`Wrecked: ${event.reason}`);
        return;
      }
      if (event.type === 'engine-out') this.say('Engine out — find a field');
      if (event.type === 'stall') this.say('Stall — ease off and let the nose drop', 2.2);
      if (event.type === 'touchdown') this.handleTouchdown(aircraft, event);
    }
    if (this.outcome !== 'flying') return;

    this.checkObjectives(aircraft);
    if (this.id === 'checkride') this.sampleApproach(aircraft);
    this.previousPosition = vec3(aircraft.position.x, aircraft.position.y, aircraft.position.z);
  }

  /** Did the aeroplane fly through the live gate, or over the live outpost, this step? */
  checkObjectives(aircraft) {
    const live = this.objectives[this.index];
    if (live === undefined) return;
    const previous = this.previousPosition;
    if (live.kind === 'drop') {
      const flat = Math.hypot(aircraft.position.x - live.position.x, aircraft.position.z - live.position.z);
      if (flat < live.radius && aircraft.radarAltitude * M_TO_FT < 1000 && this.hasLeftGround) {
        this.completeObjective(live, 420, `Delivered — ${this.index + 1} of ${this.objectives.length}`);
      }
      return;
    }
    if (previous === null) return;
    const before = dot(sub(previous, live.position), live.normal);
    const after = dot(sub(aircraft.position, live.position), live.normal);
    if (before >= 0 || after < 0) return;
    // It crossed the gate's plane this step: find where, and see if it fitted through the hoop.
    const t = before / (before - after);
    const crossing = vec3(
      previous.x + (aircraft.position.x - previous.x) * t,
      previous.y + (aircraft.position.y - previous.y) * t,
      previous.z + (aircraft.position.z - previous.z) * t,
    );
    const offset = sub(crossing, live.position);
    const along = dot(offset, live.normal);
    const radial = Math.hypot(
      offset.x - live.normal.x * along,
      offset.y - live.normal.y * along,
      offset.z - live.normal.z * along,
    );
    if (radial <= live.radius) {
      const tight = clamp(1 - radial / live.radius, 0, 1);
      const fast = clamp((aircraft.indicatedAirspeed * MS_TO_KT - 60) / 90, 0, 1);
      this.completeObjective(live, Math.round(500 + 220 * tight + 180 * fast), this.gateWords(tight));
    } else if (radial < live.radius * 2.4) {
      this.missedGates++;
      this.say('Missed the gate — come round again', 3);
    }
  }

  /** What the radio says when a gate is flown, which depends on how neatly it was flown. */
  gateWords(tight) {
    const left = this.objectives.length - this.index - 1;
    if (left === 0) return 'Last gate — bring it home to Strip 07';
    if (tight > 0.78) return `Dead centre. ${left} to go`;
    if (tight > 0.4) return `Gate ${this.index + 1} good. ${left} to go`;
    return `Clipped it. ${left} to go`;
  }

  /** Marks an objective flown, pays for it and arms the next one. */
  completeObjective(objective, points, words) {
    objective.state = 'done';
    this.score += points;
    this.index++;
    const next = this.objectives[this.index];
    if (next !== undefined) next.state = 'next';
    this.say(words);
  }

  /** The checkride watches the approach slope, not just the touchdown. */
  sampleApproach(aircraft) {
    const runway = this.terrain.runway;
    const local = runway.localOf(aircraft.position.x, aircraft.position.z);
    if (local.along > -runway.length * 0.5 || aircraft.onGround) return;
    const distance = Math.hypot(aircraft.position.x - runway.threshold.x, aircraft.position.z - runway.threshold.z);
    if (distance > 4000 || distance < 120) return;
    const slope = Math.atan2(aircraft.position.y - runway.elevation, distance) / RAD;
    this.slopeTotal += Math.abs(slope - 3);
    this.slopeSamples++;
  }

  /** The wheels are down: bank the sortie, or say what still has to be done. */
  handleTouchdown(aircraft, event) {
    const runway = this.terrain.runway;
    if (!event.onPavement) {
      this.say('Down, but not on the strip — that does not count');
      return;
    }
    if (!this.hasLeftGround) return;
    const grade = gradeLanding(event, runway);
    this.landing = grade;
    if (this.index < this.objectives.length) {
      this.say(`${this.objectives.length - this.index} objective(s) still out there`);
      return;
    }
    this.score += grade.score;
    if (this.sortie.timeLimit > 0) this.bonus += Math.round(this.clock * 9);
    this.bonus += Math.round(aircraft.fuelFraction * 600);
    if (this.id === 'checkride' && this.slopeSamples > 0) {
      const error = this.slopeTotal / this.slopeSamples;
      this.bonus += Math.round(clamp(1 - error / 2.4, 0, 1) * 800);
    }
    this.bonus -= this.missedGates * 120;
    this.bonus -= Math.round(aircraft.damage * 500);
    this.score += this.bonus;
    this.outcome = 'won';
    this.verdict = grade.words;
  }

  /** Ends the sortie badly. */
  fail(reason) {
    this.outcome = 'lost';
    this.verdict = reason;
    this.say(reason, 8);
  }

  /** The sortie starts flying. */
  begin() {
    this.outcome = 'flying';
    this.elapsed = 0;
    this.previousPosition = null;
    this.say(this.id === 'gate-run' ? 'Full throttle, rotate at 56 knots' : 'Strip 07, cleared for takeoff', 5);
  }

  /** One line saying what to do next. */
  objectiveLine() {
    const live = this.objectives[this.index];
    if (live === undefined) return 'LAND ON STRIP 07';
    if (live.kind === 'drop') return `OUTPOST ${this.index + 1}/${this.objectives.length}  LOW PASS`;
    return `GATE ${this.index + 1}/${this.objectives.length}`;
  }

  /** The clock, or the fuel when a sortie has no clock. */
  clockLine() {
    if (this.sortie.timeLimit <= 0) return 'NO CLOCK';
    const t = Math.max(0, this.clock);
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  }

  /** Whether the clock should be shouting. */
  timeLow() {
    return this.sortie.timeLimit > 0 && this.clock < 45;
  }

  /** A short right-aligned note: how many objectives are left, or that it is time to come home. */
  statusLine() {
    const left = this.objectives.length - this.index;
    if (left <= 0) return 'RETURN AND LAND';
    return `${left} LEFT`;
  }

  /** The end-of-sortie report the result screen reads out. */
  report(aircraft) {
    const lines = [];
    const flown = this.objectives.filter((o) => o.state === 'done').length;
    lines.push({ label: 'Objectives flown', value: `${flown} of ${this.objectives.length}` });
    if (this.landing) lines.push({ label: 'Touchdown', value: this.landing.words });
    lines.push({ label: 'Bonus', value: String(this.bonus) });
    lines.push({ label: 'Fuel left', value: `${Math.round(aircraft.fuelFraction * 100)}%` });
    lines.push({ label: 'Hull', value: `${Math.round((1 - aircraft.damage) * 100)}%` });
    lines.push({ label: 'Time', value: `${Math.floor(this.elapsed / 60)}m ${Math.round(this.elapsed % 60)}s` });
    return lines;
  }
}

/** The bearing and range from the aeroplane to a point, for the briefing's route list. */
export function legTo(from, to) {
  const flat = Math.hypot(to.x - from.x, to.z - from.z);
  return {
    bearing: wrapHeading(Math.atan2(to.x - from.x, to.z - from.z) / RAD),
    range: flat,
  };
}
