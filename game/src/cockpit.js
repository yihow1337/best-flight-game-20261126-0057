// cockpit.js — the Kestrel's front office: canopy frame, glare shield and a lit instrument panel.
//
// Six round instruments, an annunciator block and the throttle quadrant, all driven by the same
// aircraft state the flight model integrates — the attitude indicator is tipped by the real bank
// angle, the altimeter's two needles wind off the real altitude, the tachometer follows the real
// shaft. Instrument lighting is a warm wash inside each bezel, which is what makes a night-black
// gauge face read as powered rather than painted.

import { clamp, wrapHeading, RAD } from './math3d.js';
import { AIRFRAME, MS_TO_KT, M_TO_FT } from './flight.js';

/** Where the panel sits in a 720-pixel frame. */
export const PANEL_TOP = 498;

const FACE = '#0e1116';
const FACE_EDGE = '#05070a';
const BEZEL = '#2d3239';
const BEZEL_LIT = '#454c55';
const MARK = '#e8ecef';
const MARK_DIM = '#9aa3ad';
const NEEDLE = '#f4f6f8';
const NEEDLE_HOT = '#ff8a3c';
const LAMP_GREEN = '#5dff9a';
const LAMP_AMBER = '#ffc244';
const LAMP_RED = '#ff5244';
const PANEL_METAL = '#23262c';
const MONO = '"DejaVu Sans Mono","Liberation Mono",Menlo,Consolas,monospace';
const SANS = '"DejaVu Sans","Liberation Sans",Helvetica,Arial,sans-serif';

/** The six instruments, left to right, as they are screwed into the panel. */
const INSTRUMENTS = [
  { key: 'asi', x: 300, label: 'AIRSPEED' },
  { key: 'attitude', x: 430, label: 'ATTITUDE' },
  { key: 'altimeter', x: 560, label: 'ALTITUDE' },
  { key: 'heading', x: 690, label: 'HEADING' },
  { key: 'vsi', x: 820, label: 'VERT SPEED' },
  { key: 'tach', x: 950, label: 'ENGINE' },
];
const GAUGE_Y = 606;
const GAUGE_R = 52;

/** The panel, the frame around it, and the glass the pilot looks through. */
export class Cockpit {
  constructor(width, height) {
    this.width = width;
    this.height = height;
  }

  /** Draws the canopy frame over the world, then the panel over the bottom of the frame. */
  draw(ctx, state) {
    this.drawCanopy(ctx);
    this.drawPanel(ctx, state);
  }

  /** The windscreen bow, the side pillars and the sill: what a bubble canopy looks like from inside. */
  drawCanopy(ctx) {
    const w = this.width;
    const frame = ctx.createLinearGradient(0, 0, 0, PANEL_TOP);
    frame.addColorStop(0, '#2a2e35');
    frame.addColorStop(1, '#15181d');
    ctx.fillStyle = frame;
    // The windscreen bow: an arch, thin over the pilot's eyeline and thickening into the corners,
    // which is the way round a bubble canopy's frame actually goes.
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w, 0);
    ctx.lineTo(w, 86);
    ctx.quadraticCurveTo(w * 0.5, 4, 0, 86);
    ctx.closePath();
    ctx.fill();
    // Side pillars, widening toward the sill.
    for (const side of [0, 1]) {
      const x = side === 0 ? 0 : w;
      const dir = side === 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(x, 20);
      ctx.lineTo(x + dir * 54, 72);
      ctx.quadraticCurveTo(x + dir * 112, 320, x + dir * 150, PANEL_TOP);
      ctx.lineTo(x, PANEL_TOP);
      ctx.closePath();
      ctx.fill();
    }
    // A hint of glass: a soft reflection band across the windscreen.
    const sheen = ctx.createLinearGradient(w * 0.2, 60, w * 0.62, 300);
    sheen.addColorStop(0, 'rgba(226,240,255,0.1)');
    sheen.addColorStop(0.5, 'rgba(226,240,255,0.02)');
    sheen.addColorStop(1, 'rgba(226,240,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 44, w, 320);
  }

  /** The panel itself: metal, placards, six instruments, the annunciators and the levers. */
  drawPanel(ctx, state) {
    const { aircraft } = state;
    const w = this.width;
    const h = this.height;
    const metal = ctx.createLinearGradient(0, PANEL_TOP - 26, 0, h);
    metal.addColorStop(0, '#31353c');
    metal.addColorStop(0.12, PANEL_METAL);
    metal.addColorStop(1, '#171a1f');
    ctx.fillStyle = metal;
    // The glare shield's curved lip, then the panel below it.
    ctx.beginPath();
    ctx.moveTo(0, PANEL_TOP + 8);
    ctx.quadraticCurveTo(w * 0.5, PANEL_TOP - 48, w, PANEL_TOP + 8);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(12,14,18,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, PANEL_TOP + 8);
    ctx.quadraticCurveTo(w * 0.5, PANEL_TOP - 48, w, PANEL_TOP + 8);
    ctx.stroke();

    for (const slot of INSTRUMENTS) {
      this.drawInstrument(ctx, slot, state);
    }
    this.drawAnnunciators(ctx, aircraft);
    this.drawQuadrant(ctx, aircraft);
    this.drawPlacard(ctx, state);
  }

  /** One instrument: bezel, lit face, its own markings, then its glass. */
  drawInstrument(ctx, slot, state) {
    const x = slot.x;
    const y = GAUGE_Y;
    const r = GAUGE_R;
    ctx.save();
    // Bezel.
    const bezel = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
    bezel.addColorStop(0, BEZEL_LIT);
    bezel.addColorStop(1, BEZEL);
    ctx.fillStyle = bezel;
    ctx.beginPath();
    ctx.arc(x, y, r + 7, 0, Math.PI * 2);
    ctx.fill();
    // Face, with the instrument lighting washing it from the top.
    const face = ctx.createRadialGradient(x, y - r * 0.4, r * 0.1, x, y, r);
    face.addColorStop(0, '#1b2129');
    face.addColorStop(0.55, FACE);
    face.addColorStop(1, FACE_EDGE);
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    switch (slot.key) {
      case 'asi':
        this.faceAirspeed(ctx, x, y, r, state.aircraft);
        break;
      case 'attitude':
        this.faceAttitude(ctx, x, y, r, state.aircraft);
        break;
      case 'altimeter':
        this.faceAltimeter(ctx, x, y, r, state.aircraft);
        break;
      case 'heading':
        this.faceHeading(ctx, x, y, r, state);
        break;
      case 'vsi':
        this.faceVerticalSpeed(ctx, x, y, r, state.aircraft);
        break;
      default:
        this.faceTachometer(ctx, x, y, r, state.aircraft);
        break;
    }
    // The lamp's warm pool inside the glass.
    const lit = ctx.createRadialGradient(x - r * 0.3, y - r * 0.6, 1, x, y, r * 1.2);
    lit.addColorStop(0, 'rgba(255,214,150,0.16)');
    lit.addColorStop(1, 'rgba(255,196,120,0)');
    ctx.fillStyle = lit;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.restore();
    ctx.strokeStyle = 'rgba(8,10,14,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = MARK_DIM;
    ctx.font = `600 10px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(slot.label, x, y + r + 22);
    ctx.restore();
  }

  /** A needle from the hub, with a counterweight tail. */
  needle(ctx, x, y, angle, len, width, colour, tail = 0.22) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(-width, len * tail);
    ctx.lineTo(-width * 0.55, -len);
    ctx.lineTo(width * 0.55, -len);
    ctx.lineTo(width, len * tail);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** The hub cap every round instrument has in the middle. */
  hub(ctx, x, y, r = 5) {
    ctx.fillStyle = '#4a5058';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Ticks and numbers around a dial, from `from` to `to` over a sweep of degrees. */
  dial(ctx, x, y, r, from, to, startDeg, sweepDeg, step, labelStep, format = String) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let v = from; v <= to + 1e-6; v += step) {
      const t = (v - from) / (to - from);
      const a = (startDeg + sweepDeg * t) * RAD;
      const major = Math.abs(v % labelStep) < 1e-6;
      const r0 = r - (major ? 13 : 8);
      ctx.strokeStyle = major ? MARK : MARK_DIM;
      ctx.lineWidth = major ? 2.2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(x + Math.sin(a) * r0, y - Math.cos(a) * r0);
      ctx.lineTo(x + Math.sin(a) * (r - 3), y - Math.cos(a) * (r - 3));
      ctx.stroke();
      if (major) {
        ctx.fillStyle = MARK;
        ctx.font = `700 11px ${MONO}`;
        ctx.fillText(format(v), x + Math.sin(a) * (r - 26), y - Math.cos(a) * (r - 26));
      }
    }
  }

  /** An arc of colour on the rim: the green band, the flap band, the red line. */
  band(ctx, x, y, r, from, to, v0, v1, startDeg, sweepDeg, colour, width = 5) {
    const a0 = (startDeg + sweepDeg * ((v0 - from) / (to - from))) * RAD;
    const a1 = (startDeg + sweepDeg * ((v1 - from) / (to - from))) * RAD;
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, r - 3, a0 - Math.PI / 2, a1 - Math.PI / 2);
    ctx.stroke();
  }

  /** Airspeed, 0 to 180 knots, with the operating bands painted on the rim. */
  faceAirspeed(ctx, x, y, r, aircraft) {
    const kt = clamp(aircraft.indicatedAirspeed * MS_TO_KT, 0, 185);
    this.band(ctx, x, y, r, 0, 180, 42, 78, -150, 300, 'rgba(240,244,248,0.7)', 4);
    this.band(ctx, x, y, r, 0, 180, 52, 150, -150, 300, 'rgba(93,255,154,0.75)');
    this.band(ctx, x, y, r, 0, 180, 150, 172, -150, 300, 'rgba(255,194,68,0.8)');
    this.band(ctx, x, y, r, 0, 180, 174, 180, -150, 300, 'rgba(255,82,68,0.9)');
    this.dial(ctx, x, y, r, 0, 180, -150, 300, 10, 20, (v) => String(v));
    this.needle(ctx, x, y, (-150 + 300 * (kt / 180)) * RAD, r - 10, 3.6, NEEDLE);
    this.hub(ctx, x, y);
    ctx.fillStyle = MARK_DIM;
    ctx.font = `600 9px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText('KNOTS', x, y + r * 0.56);
  }

  /** The attitude indicator: the horizon tips and slides exactly as the aeroplane does. */
  faceAttitude(ctx, x, y, r, aircraft) {
    const att = aircraft.attitude;
    const ppd = r / 26;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-att.bank * RAD);
    ctx.translate(0, att.pitch * ppd);
    ctx.fillStyle = '#2f7fc4';
    ctx.fillRect(-r * 2, -r * 3, r * 4, r * 3);
    ctx.fillStyle = '#7a5231';
    ctx.fillRect(-r * 2, 0, r * 4, r * 3);
    ctx.strokeStyle = MARK;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-r * 1.6, 0);
    ctx.lineTo(r * 1.6, 0);
    ctx.stroke();
    ctx.lineWidth = 1.8;
    for (const p of [-20, -10, 10, 20]) {
      const half = p % 20 === 0 ? 17 : 10;
      ctx.beginPath();
      ctx.moveTo(-half, -p * ppd);
      ctx.lineTo(half, -p * ppd);
      ctx.stroke();
    }
    ctx.restore();
    // The bank pointer and the fixed aeroplane symbol.
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = MARK;
    ctx.lineWidth = 1.6;
    for (const a of [-60, -30, -20, -10, 0, 10, 20, 30, 60]) {
      const rad = a * RAD;
      const len = a % 30 === 0 ? 9 : 5;
      ctx.beginPath();
      ctx.moveTo(Math.sin(rad) * (r - 2), -Math.cos(rad) * (r - 2));
      ctx.lineTo(Math.sin(rad) * (r - 2 - len), -Math.cos(rad) * (r - 2 - len));
      ctx.stroke();
    }
    ctx.rotate(-att.bank * RAD);
    ctx.fillStyle = NEEDLE_HOT;
    ctx.beginPath();
    ctx.moveTo(0, -r + 4);
    ctx.lineTo(-5, -r + 15);
    ctx.lineTo(5, -r + 15);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = NEEDLE_HOT;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x - 24, y);
    ctx.lineTo(x - 7, y);
    ctx.moveTo(x + 7, y);
    ctx.lineTo(x + 24, y);
    ctx.moveTo(x, y - 3);
    ctx.lineTo(x, y + 3);
    ctx.stroke();
  }

  /** The altimeter: hundreds on the long needle, thousands on the short one, feet in the window. */
  faceAltimeter(ctx, x, y, r, aircraft) {
    const ft = aircraft.altitude * M_TO_FT;
    this.dial(ctx, x, y, r, 0, 10, 0, 360, 0.5, 1, (v) => (v >= 10 ? '0' : String(v)));
    const thousands = (ft / 10000) % 1;
    const hundreds = (ft / 1000) % 1;
    this.needle(ctx, x, y, thousands * Math.PI * 2, r * 0.58, 4.4, MARK_DIM);
    this.needle(ctx, x, y, hundreds * Math.PI * 2, r - 9, 3.2, NEEDLE);
    this.hub(ctx, x, y);
    ctx.fillStyle = '#05070a';
    ctx.fillRect(x + 8, y - 8, 36, 16);
    ctx.strokeStyle = MARK_DIM;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 8, y - 8, 36, 16);
    ctx.fillStyle = LAMP_GREEN;
    ctx.font = `700 12px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.max(0, Math.round(ft))), x + 41, y);
    ctx.fillStyle = MARK_DIM;
    ctx.font = `600 9px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText('FEET x100', x, y + r * 0.58);
  }

  /** The directional gyro: a card that turns under a fixed lubber line. */
  faceHeading(ctx, x, y, r, state) {
    const aircraft = state.aircraft;
    const hdg = aircraft.attitude.heading;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-hdg * RAD);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let d = 0; d < 360; d += 10) {
      const a = d * RAD;
      const major = d % 30 === 0;
      const r0 = r - (major ? 13 : 7);
      ctx.strokeStyle = major ? MARK : MARK_DIM;
      ctx.lineWidth = major ? 2.2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * r0, -Math.cos(a) * r0);
      ctx.lineTo(Math.sin(a) * (r - 3), -Math.cos(a) * (r - 3));
      ctx.stroke();
      if (major) {
        const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[d] ?? String(d / 10);
        ctx.save();
        ctx.translate(Math.sin(a) * (r - 26), -Math.cos(a) * (r - 26));
        ctx.rotate(a);
        ctx.fillStyle = label.length === 1 ? NEEDLE_HOT : MARK;
        ctx.font = label.length === 1 ? `700 13px ${SANS}` : `700 11px ${MONO}`;
        ctx.fillText(label, 0, 0);
        ctx.restore();
      }
    }
    ctx.restore();
    // The course bug, parked on the next thing to fly at.
    if (state.target) {
      const bearing = wrapHeading(
        Math.atan2(state.target.position.x - aircraft.position.x, state.target.position.z - aircraft.position.z) / RAD,
      );
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((bearing - hdg) * RAD);
      ctx.fillStyle = LAMP_AMBER;
      ctx.beginPath();
      ctx.moveTo(0, -r + 2);
      ctx.lineTo(-6, -r + 12);
      ctx.lineTo(6, -r + 12);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // The aeroplane symbol and the lubber line.
    ctx.strokeStyle = NEEDLE;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(x, y - 16);
    ctx.lineTo(x, y + 14);
    ctx.moveTo(x - 13, y + 2);
    ctx.lineTo(x + 13, y + 2);
    ctx.moveTo(x - 6, y + 12);
    ctx.lineTo(x + 6, y + 12);
    ctx.stroke();
    ctx.fillStyle = NEEDLE_HOT;
    ctx.beginPath();
    ctx.moveTo(x, y - r + 1);
    ctx.lineTo(x - 5, y - r + 10);
    ctx.lineTo(x + 5, y - r + 10);
    ctx.closePath();
    ctx.fill();
  }

  /** Rate of climb, plus or minus two thousand feet a minute. */
  faceVerticalSpeed(ctx, x, y, r, aircraft) {
    const fpm = clamp((aircraft.verticalSpeed * M_TO_FT * 60) / 1000, -2.2, 2.2);
    this.dial(ctx, x, y, r, -2, 2, -160, 320, 0.5, 1, (v) => String(Math.abs(v)));
    this.band(ctx, x, y, r, -2, 2, -0.1, 0.1, -160, 320, 'rgba(93,255,154,0.8)', 4);
    this.needle(ctx, x, y, (-160 + 320 * ((fpm + 2) / 4)) * RAD, r - 10, 3.2, NEEDLE);
    this.hub(ctx, x, y);
    ctx.fillStyle = MARK_DIM;
    ctx.font = `600 9px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText('1000 FT/MIN', x, y + r * 0.56);
  }

  /** Shaft speed, with the fuel state crammed in beside it the way small aeroplanes do. */
  faceTachometer(ctx, x, y, r, aircraft) {
    const rpm = 500 + aircraft.rpm * 2200;
    this.band(ctx, x, y, r, 0, 2800, 1900, 2500, -150, 300, 'rgba(93,255,154,0.75)');
    this.band(ctx, x, y, r, 0, 2800, 2500, 2800, -150, 300, 'rgba(255,82,68,0.85)');
    this.dial(ctx, x, y, r, 0, 2800, -150, 300, 200, 400, (v) => String(Math.round(v / 100)));
    this.needle(ctx, x, y, (-150 + 300 * (rpm / 2800)) * RAD, r - 10, 3.4, aircraft.engineRunning ? NEEDLE : LAMP_RED);
    this.hub(ctx, x, y);
    ctx.fillStyle = MARK_DIM;
    ctx.font = `600 9px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText('RPM x100', x, y + r * 0.42);
    // A fuel bar across the bottom of the face.
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x - 26, y + r * 0.62, 52, 7);
    ctx.fillStyle = aircraft.fuelFraction < 0.18 ? LAMP_AMBER : LAMP_GREEN;
    ctx.fillRect(x - 26, y + r * 0.62, 52 * aircraft.fuelFraction, 7);
  }

  /** The annunciator block: the lamps that tell a pilot what the aeroplane is unhappy about. */
  drawAnnunciators(ctx, aircraft) {
    const lamps = [
      { text: 'STALL', on: aircraft.stallWarning || aircraft.stalled, colour: LAMP_RED },
      { text: 'GEAR', on: aircraft.controls.gearDown, colour: LAMP_GREEN },
      { text: 'FLAP', on: aircraft.flapAngle > 0, colour: LAMP_AMBER },
      { text: 'FUEL', on: aircraft.fuelFraction < 0.18, colour: LAMP_AMBER },
      { text: 'ENG', on: !aircraft.engineRunning, colour: LAMP_RED },
      { text: 'BRK', on: aircraft.controls.brake > 0.1, colour: LAMP_AMBER },
    ];
    const x = 118;
    const y = 578;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lamps.forEach((lamp, i) => {
      const lx = x + (i % 2) * 62;
      const ly = y + Math.floor(i / 2) * 34;
      ctx.fillStyle = lamp.on ? lamp.colour : 'rgba(255,255,255,0.05)';
      ctx.strokeStyle = '#11141a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.rect(lx - 27, ly - 12, 54, 24);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = lamp.on ? '#101317' : 'rgba(220,226,232,0.3)';
      ctx.font = `700 12px ${SANS}`;
      ctx.fillText(lamp.text, lx, ly + 1);
    });
  }

  /** The throttle quadrant and the flap lever, on the right of the panel where a hand finds them. */
  drawQuadrant(ctx, aircraft) {
    const x = 1086;
    const top = 540;
    const height = 118;
    ctx.fillStyle = '#1a1d22';
    ctx.strokeStyle = '#0c0e12';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.rect(x - 70, top - 16, 150, height + 44);
    ctx.fill();
    ctx.stroke();
    const levers = [
      { label: 'THR', value: aircraft.controls.throttle, knob: '#1b1d20' },
      { label: 'PRP', value: clamp(aircraft.rpm, 0, 1), knob: '#2b3a52' },
      { label: 'MIX', value: aircraft.engineRunning ? 0.86 : 0.04, knob: '#8a2c22' },
    ];
    levers.forEach((lever, i) => {
      const lx = x - 44 + i * 40;
      ctx.strokeStyle = '#3a3f47';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(lx, top + 6);
      ctx.lineTo(lx, top + height - 6);
      ctx.stroke();
      const ly = top + height - 6 - (height - 12) * clamp(lever.value, 0, 1);
      ctx.fillStyle = lever.knob;
      ctx.strokeStyle = '#c8cdd4';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(lx, ly, 11, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = MARK_DIM;
      ctx.font = `700 10px ${SANS}`;
      ctx.textAlign = 'center';
      ctx.fillText(lever.label, lx, top + height + 18);
    });
    // The flap lever, in detents.
    const fx = x + 56;
    ctx.strokeStyle = '#3a3f47';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(fx, top + 6);
    ctx.lineTo(fx, top + height - 6);
    ctx.stroke();
    const stage = AIRFRAME.flapStages.indexOf(aircraft.flapAngle);
    const fy = top + 6 + ((height - 12) * Math.max(stage, 0)) / (AIRFRAME.flapStages.length - 1);
    ctx.fillStyle = '#d8dde3';
    ctx.beginPath();
    ctx.ellipse(fx, fy, 9, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = MARK_DIM;
    ctx.font = `700 10px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText('FLAP', fx, top + height + 18);
  }

  /** The placards: who built the aeroplane, and what the sortie is.  */
  drawPlacard(ctx, state) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#8d949c';
    ctx.font = `700 13px ${SANS}`;
    ctx.fillText('KESTREL VX-2', 36, 536);
    ctx.font = `600 10px ${SANS}`;
    ctx.fillText('HOLLOWMERE AIR SERVICE', 36, 550);
    if (state.mission) {
      ctx.fillStyle = '#6f7780';
      ctx.font = `600 11px ${MONO}`;
      ctx.fillText(state.mission.title.toUpperCase(), 36, 700);
    }
  }
}
