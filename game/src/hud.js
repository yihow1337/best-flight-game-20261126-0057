// hud.js — the head-up display: airspeed, altitude, heading, the artificial horizon and the cues.
//
// Everything is laid out for a 1280x720 frame and drawn in one phosphor green, over dark plates so
// the numbers stay readable against snow, water or a sunlit ridge. The three readings a pilot
// never flies without — speed, altitude, heading — are deliberately the largest things on screen.

import { clamp, headingDelta, wrapHeading, RAD } from './math3d.js';
import { AIRFRAME, MS_TO_KT, M_TO_FT } from './flight.js';

/** The display's own colours: one green, one amber for cautions, one red for warnings. */
const GREEN = '#7dffa8';
const GREEN_DIM = 'rgba(125,255,168,0.45)';
const AMBER = '#ffcf4d';
const RED = '#ff5b50';
const PLATE = 'rgba(6,20,14,0.55)';
const PLATE_HARD = 'rgba(4,16,11,0.74)';

const MONO = '"DejaVu Sans Mono","Liberation Mono",Menlo,Consolas,monospace';
const SANS = '"DejaVu Sans","Liberation Sans",Helvetica,Arial,sans-serif';

/** The compass points written on the heading tape. */
const CARDINALS = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };

/** A rounded rectangle, the shape every plate and box on the display is made of. */
function plate(ctx, x, y, w, h, r, fill = PLATE, stroke = null) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  if (fill !== null) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke !== null) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

/** The head-up display. It reads the aeroplane and the sortie; it changes neither. */
export class Hud {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.cx = width * 0.5;
    this.cy = height * 0.5 - 14;
    this.flash = 0;
  }

  /**
   * Draws the whole display for one frame. In the cockpit the engine and airframe blocks are left
   * out: the panel's own gauges and annunciators say the same things far better, and the display
   * keeps only what a head-up display is for — speed, height, heading, attitude and the cues.
   */
  draw(ctx, state) {
    const { aircraft, camera } = state;
    this.flash = state.time;
    this.compact = state.view === 'cockpit';
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    this.drawHorizon(ctx, aircraft, camera);
    this.drawBankScale(ctx, aircraft);
    this.drawFlightPath(ctx, aircraft, camera);
    this.drawSpeedTape(ctx, aircraft);
    this.drawAltitudeTape(ctx, aircraft);
    this.drawHeadingTape(ctx, aircraft);
    if (!this.compact) {
      this.drawEngineBlock(ctx, aircraft);
      this.drawStatusBlock(ctx, aircraft, state);
    }
    this.drawTargetCue(ctx, state);
    this.drawSortieBlock(ctx, state);
    this.drawApproachBlock(ctx, state);
    this.drawWarnings(ctx, aircraft, state);
    ctx.restore();
  }

  /**
   * The artificial horizon: a pitch ladder and a horizon bar drawn where the real horizon is, so the
   * display and the world outside agree even in a 70-degree bank.
   */
  drawHorizon(ctx, aircraft, camera) {
    const att = aircraft.attitude;
    const ppd = camera.pixelsPerDegree;
    ctx.save();
    ctx.beginPath();
    // In the cockpit the ladder stops at the glare shield: a pitch bar drawn across the
    // instrument panel is a pitch bar drawn through solid metal.
    const bottom = this.compact ? 486 : this.cy + 212;
    ctx.rect(this.cx - 268, this.cy - 212, 536, bottom - (this.cy - 212));
    ctx.clip();
    ctx.translate(this.cx, this.cy);
    ctx.rotate(-att.bank * RAD);
    ctx.lineWidth = 2.6;
    ctx.font = `600 17px ${MONO}`;
    ctx.textBaseline = 'middle';
    for (let a = -60; a <= 60; a += 10) {
      const y = (att.pitch - a) * ppd;
      if (Math.abs(y) > 230) continue;
      const half = a === 0 ? 250 : Math.abs(a) >= 30 ? 70 : 100;
      const gap = a === 0 ? 0 : 34;
      ctx.strokeStyle = a === 0 ? GREEN : GREEN_DIM;
      ctx.globalAlpha = a === 0 ? 1 : 0.85;
      if (a < 0) ctx.setLineDash([11, 9]);
      else ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(-half, y);
      ctx.lineTo(-gap, y);
      ctx.moveTo(gap, y);
      ctx.lineTo(half, y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (a !== 0) {
        // The little tails on the ends of a ladder bar always point toward the horizon.
        const tail = a > 0 ? 9 : -9;
        ctx.beginPath();
        ctx.moveTo(-half, y);
        ctx.lineTo(-half, y + tail);
        ctx.moveTo(half, y);
        ctx.lineTo(half, y + tail);
        ctx.stroke();
        ctx.fillStyle = GREEN;
        ctx.textAlign = 'right';
        ctx.fillText(String(Math.abs(a)), -half - 8, y);
        ctx.textAlign = 'left';
        ctx.fillText(String(Math.abs(a)), half + 8, y);
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    // The boresight: where the nose is pointing, fixed to the airframe.
    ctx.strokeStyle = GREEN;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(this.cx - 62, this.cy);
    ctx.lineTo(this.cx - 26, this.cy);
    ctx.lineTo(this.cx - 14, this.cy + 12);
    ctx.moveTo(this.cx + 62, this.cy);
    ctx.lineTo(this.cx + 26, this.cy);
    ctx.lineTo(this.cx + 14, this.cy + 12);
    ctx.stroke();
    ctx.fillStyle = GREEN;
    ctx.fillRect(this.cx - 2.5, this.cy - 2.5, 5, 5);
  }

  /** The bank scale over the horizon, and the pointer that hangs from it. */
  drawBankScale(ctx, aircraft) {
    const att = aircraft.attitude;
    const r = 206;
    ctx.save();
    ctx.translate(this.cx, this.cy);
    ctx.strokeStyle = GREEN_DIM;
    ctx.lineWidth = 2.4;
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const len = a === 0 ? 16 : a % 30 === 0 ? 13 : 8;
      const s = Math.sin(a * RAD);
      const c = Math.cos(a * RAD);
      ctx.beginPath();
      ctx.moveTo(s * r, -c * r);
      ctx.lineTo(s * (r + len), -c * (r + len));
      ctx.stroke();
    }
    ctx.rotate(-att.bank * RAD);
    ctx.fillStyle = Math.abs(att.bank) > 55 ? AMBER : GREEN;
    ctx.beginPath();
    ctx.moveTo(0, -r + 3);
    ctx.lineTo(-10, -r + 21);
    ctx.lineTo(10, -r + 21);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** The flight path marker: the little circle that shows where the aeroplane is actually going. */
  drawFlightPath(ctx, aircraft, camera) {
    const speed = Math.hypot(aircraft.velocity.x, aircraft.velocity.y, aircraft.velocity.z);
    if (speed < 6) return;
    const dir = {
      x: aircraft.velocity.x / speed,
      y: aircraft.velocity.y / speed,
      z: aircraft.velocity.z / speed,
    };
    const p = camera.projectDirection(dir);
    if (p === null) return;
    const x = clamp(p.x, 40, this.width - 40);
    const y = clamp(p.y, 40, this.height - 40);
    ctx.strokeStyle = GREEN;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.moveTo(x - 20, y);
    ctx.lineTo(x - 9, y);
    ctx.moveTo(x + 9, y);
    ctx.lineTo(x + 20, y);
    ctx.moveTo(x, y - 9);
    ctx.lineTo(x, y - 18);
    ctx.stroke();
  }

  /** A sliding ribbon of numbers, the shape both the speed and the altitude tape are built from. */
  ribbon(ctx, x, y, w, h, value, perTick, pixelsPerUnit, format, align) {
    plate(ctx, x, y, w, h, 7, PLATE);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const mid = y + h * 0.5;
    const first = Math.ceil((value - (h * 0.5) / pixelsPerUnit) / perTick) * perTick;
    ctx.font = `600 19px ${MONO}`;
    ctx.textBaseline = 'middle';
    for (let v = first; (v - value) * pixelsPerUnit < h * 0.5; v += perTick) {
      const ty = mid - (v - value) * pixelsPerUnit;
      const major = v % (perTick * 2) === 0;
      ctx.strokeStyle = GREEN_DIM;
      ctx.lineWidth = major ? 2.4 : 1.6;
      ctx.beginPath();
      if (align === 'left') {
        ctx.moveTo(x + w - (major ? 22 : 13), ty);
        ctx.lineTo(x + w, ty);
      } else {
        ctx.moveTo(x, ty);
        ctx.lineTo(x + (major ? 22 : 13), ty);
      }
      ctx.stroke();
      if (major && v >= 0) {
        ctx.fillStyle = GREEN;
        ctx.textAlign = align === 'left' ? 'right' : 'left';
        ctx.fillText(format(v), align === 'left' ? x + w - 28 : x + 28, ty);
      }
    }
    ctx.restore();
  }

  /** Indicated airspeed, in knots, with the stall and never-exceed bands beside it. */
  drawSpeedTape(ctx, aircraft) {
    const kt = aircraft.indicatedAirspeed * MS_TO_KT;
    const x = 44;
    const y = this.cy - 140;
    const h = 292;
    this.ribbon(ctx, x, y, 92, h, kt, 10, 2.6, (v) => String(v), 'left');
    // The bands: white below the stall speed, amber above the never-exceed speed.
    const stall = 48;
    const ceiling = AIRFRAME.vne * MS_TO_KT;
    const toY = (v) => y + h * 0.5 - (v - kt) * 2.6;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, 92, h);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,91,80,0.6)';
    ctx.fillRect(x + 84, toY(stall), 7, Math.max(0, y + h - toY(stall)));
    ctx.fillStyle = 'rgba(255,207,77,0.6)';
    ctx.fillRect(x + 84, y, 7, Math.max(0, toY(ceiling) - y));
    ctx.restore();

    plate(ctx, x - 6, this.cy - 31, 122, 62, 8, PLATE_HARD, GREEN);
    ctx.fillStyle = GREEN;
    ctx.font = `700 42px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(kt)).padStart(3, ' '), x + 104, this.cy + 1);
    ctx.font = `600 15px ${SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('SPD', x - 2, y - 16);
    ctx.textAlign = 'right';
    ctx.fillStyle = GREEN_DIM;
    ctx.fillText('KT', x + 90, y - 16);
    // Ground speed, which differs from indicated speed in a wind: below the tape, or above it when
    // the instrument panel has taken the bottom of the frame.
    const ground = Math.hypot(aircraft.velocity.x, aircraft.velocity.z) * MS_TO_KT;
    ctx.fillStyle = GREEN_DIM;
    ctx.font = `600 15px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.fillText(`GS ${Math.round(ground)}`, x - 2, this.compact ? y - 38 : y + h + 20);
  }

  /** Altitude above the lake, in feet, with the vertical speed beside it and the radio height under. */
  drawAltitudeTape(ctx, aircraft) {
    const ft = aircraft.altitude * M_TO_FT;
    const w = 108;
    const x = this.width - 44 - w;
    const y = this.cy - 140;
    const h = 292;
    this.ribbon(ctx, x, y, w, h, ft, 100, 0.26, (v) => String(v), 'right');

    plate(ctx, x - 10, this.cy - 31, 136, 62, 8, PLATE_HARD, GREEN);
    ctx.fillStyle = GREEN;
    ctx.font = `700 42px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(ft)).padStart(4, ' '), x - 2, this.cy + 1);
    ctx.font = `600 15px ${SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText('ALT', x + w + 2, y - 16);
    ctx.textAlign = 'left';
    ctx.fillStyle = GREEN_DIM;
    ctx.fillText('FT', x + 6, y - 16);

    // Vertical speed: a bar that grows up or down from the middle, in thousands of feet a minute.
    const fpm = aircraft.verticalSpeed * M_TO_FT * 60;
    const vx = x + w + 16;
    plate(ctx, vx, y + 20, 20, h - 40, 6, PLATE);
    const midY = y + h * 0.5;
    const bar = clamp(fpm / 2000, -1, 1) * (h * 0.5 - 24);
    ctx.fillStyle = Math.abs(fpm) > 1800 ? AMBER : GREEN;
    ctx.fillRect(vx + 4, midY - Math.max(bar, 0), 12, Math.abs(bar));
    ctx.strokeStyle = GREEN_DIM;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(vx, midY);
    ctx.lineTo(vx + 20, midY);
    ctx.stroke();
    ctx.fillStyle = GREEN;
    ctx.font = `600 15px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${fpm >= 0 ? '+' : '-'}${Math.abs(Math.round(fpm / 10) * 10)}`, x + w + 36, y + 12);
    ctx.fillStyle = GREEN_DIM;
    ctx.fillText('FPM', x + w + 36, y + h - 4);

    const ra = aircraft.radarAltitude * M_TO_FT;
    if (ra < 2600) {
      plate(ctx, x - 10, this.cy + 38, 136, 30, 6, PLATE);
      ctx.fillStyle = ra < 160 ? AMBER : GREEN;
      ctx.font = `700 20px ${MONO}`;
      ctx.textAlign = 'left';
      ctx.fillText(`RA ${Math.max(0, Math.round(ra))}`, x - 2, this.cy + 54);
    }
  }

  /** The compass tape across the top, with the heading the aeroplane is actually on boxed in it. */
  drawHeadingTape(ctx, aircraft) {
    const hdg = aircraft.attitude.heading;
    const w = 540;
    const x = this.cx - w * 0.5;
    const y = 26;
    const h = 46;
    plate(ctx, x, y, w, h, 7, PLATE);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const pxPerDeg = 6.2;
    const start = Math.ceil((hdg - w * 0.5 / pxPerDeg) / 5) * 5;
    ctx.textBaseline = 'alphabetic';
    for (let d = start; (d - hdg) * pxPerDeg < w * 0.5; d += 5) {
      const tx = this.cx + headingDelta(hdg, d) * pxPerDeg;
      const deg = wrapHeading(d);
      const major = deg % 30 === 0;
      ctx.strokeStyle = GREEN_DIM;
      ctx.lineWidth = major ? 2.4 : 1.5;
      ctx.beginPath();
      ctx.moveTo(tx, y + h);
      ctx.lineTo(tx, y + h - (major ? 16 : 9));
      ctx.stroke();
      if (major) {
        ctx.fillStyle = GREEN;
        ctx.font = CARDINALS[deg] ? `700 21px ${SANS}` : `600 17px ${MONO}`;
        ctx.textAlign = 'center';
        ctx.fillText(CARDINALS[deg] ?? String(deg / 10).padStart(2, '0'), tx, y + 20);
      }
    }
    ctx.restore();
    plate(ctx, this.cx - 60, y + h - 6, 120, 44, 8, PLATE_HARD, GREEN);
    ctx.fillStyle = GREEN;
    ctx.font = `700 32px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(hdg) % 360).padStart(3, '0'), this.cx, y + h + 17);
    ctx.font = `600 15px ${SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('HDG', x + 4, y - 10);
  }

  /** Throttle, propeller and fuel: the left-hand block a pilot manages a sortie with. */
  drawEngineBlock(ctx, aircraft) {
    const x = 44;
    const y = this.height - 150;
    plate(ctx, x, y, 236, 118, 9, PLATE_HARD, GREEN_DIM);
    ctx.fillStyle = GREEN;
    ctx.font = `600 15px ${SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('THROTTLE', x + 12, y + 24);
    ctx.font = `700 30px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(aircraft.controls.throttle * 100)}%`, x + 224, y + 28);

    // The throttle bar, with the propeller's own needle riding behind it.
    const barY = y + 38;
    ctx.fillStyle = 'rgba(125,255,168,0.16)';
    ctx.fillRect(x + 12, barY, 212, 16);
    ctx.fillStyle = aircraft.engineRunning ? GREEN : RED;
    ctx.fillRect(x + 12, barY, 212 * clamp(aircraft.controls.throttle, 0, 1), 16);
    ctx.fillStyle = AMBER;
    ctx.fillRect(x + 12 + 212 * clamp(aircraft.rpm, 0, 1) - 2, barY - 4, 4, 24);

    const rows = [
      { label: 'FUEL', value: `${Math.round(aircraft.fuelFraction * 100)}%`, fraction: aircraft.fuelFraction, warn: aircraft.fuelFraction < 0.18 },
      { label: 'HULL', value: `${Math.round((1 - aircraft.damage) * 100)}%`, fraction: 1 - aircraft.damage, warn: aircraft.damage > 0.45 },
    ];
    rows.forEach((row, i) => {
      const ry = y + 72 + i * 24;
      ctx.fillStyle = row.warn ? AMBER : GREEN_DIM;
      ctx.font = `600 14px ${SANS}`;
      ctx.textAlign = 'left';
      ctx.fillText(row.label, x + 12, ry + 12);
      ctx.fillStyle = 'rgba(125,255,168,0.16)';
      ctx.fillRect(x + 62, ry + 2, 110, 11);
      ctx.fillStyle = row.warn ? AMBER : GREEN;
      ctx.fillRect(x + 62, ry + 2, 110 * clamp(row.fraction, 0, 1), 11);
      ctx.font = `700 15px ${MONO}`;
      ctx.textAlign = 'right';
      ctx.fillText(row.value, x + 224, ry + 13);
    });
  }

  /** Gear, flap, brakes, load factor: the right-hand block of what the airframe is doing. */
  drawStatusBlock(ctx, aircraft, state) {
    const w = 236;
    const x = this.width - 44 - w;
    const y = this.height - 150;
    plate(ctx, x, y, w, 118, 9, PLATE_HARD, GREEN_DIM);
    const gearText = aircraft.controls.gearDown ? 'GEAR DOWN' : 'GEAR UP';
    const items = [
      { label: gearText, colour: aircraft.controls.gearDown ? GREEN : AMBER },
      { label: `FLAP ${Math.round(aircraft.flapAngle)}°`, colour: aircraft.flapAngle > 0 ? AMBER : GREEN_DIM },
      { label: `BRAKE ${aircraft.controls.brake > 0.1 ? 'ON' : 'OFF'}`, colour: aircraft.controls.brake > 0.1 ? AMBER : GREEN_DIM },
    ];
    ctx.textAlign = 'left';
    items.forEach((item, i) => {
      ctx.fillStyle = item.colour;
      ctx.font = `700 17px ${MONO}`;
      ctx.fillText(item.label, x + 12, y + 26 + i * 25);
    });
    ctx.textAlign = 'right';
    ctx.fillStyle = Math.abs(aircraft.gLoad) > 4.4 ? AMBER : GREEN;
    ctx.font = `700 28px ${MONO}`;
    ctx.fillText(`${aircraft.gLoad >= 0 ? '' : '-'}${Math.abs(aircraft.gLoad).toFixed(1)}G`, x + w - 12, y + 34);
    ctx.fillStyle = GREEN_DIM;
    ctx.font = `600 14px ${SANS}`;
    ctx.fillText(`AOA ${(aircraft.alpha / RAD).toFixed(1)}°`, x + w - 12, y + 58);
    ctx.fillText(state.view === 'cockpit' ? 'VIEW COCKPIT' : 'VIEW CHASE', x + w - 12, y + 80);
    ctx.fillText(`${AIRFRAME.name}`, x + w - 12, y + 102);
  }

  /** The diamond on the next thing to fly at, with its bearing, range and the turn needed. */
  drawTargetCue(ctx, state) {
    const target = state.target;
    if (!target) return;
    const { camera, aircraft } = state;
    const p = camera.projectPoint(target.position);
    const hdg = aircraft.attitude.heading;
    const bearing = wrapHeading(Math.atan2(target.position.x - aircraft.position.x, target.position.z - aircraft.position.z) / RAD);
    const off = headingDelta(hdg, bearing);
    const range = Math.hypot(target.position.x - aircraft.position.x, target.position.z - aircraft.position.z);

    if (p !== null && p.x > 10 && p.x < this.width - 10 && p.y > 10 && p.y < this.height - 10) {
      ctx.strokeStyle = target.colour ?? AMBER;
      ctx.lineWidth = 2.8;
      const r = clamp(2400 / Math.max(p.distance, 40), 11, 44);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - r);
      ctx.lineTo(p.x + r, p.y);
      ctx.lineTo(p.x, p.y + r);
      ctx.lineTo(p.x - r, p.y);
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = target.colour ?? AMBER;
      ctx.font = `700 16px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(`${(range / 1000).toFixed(1)} KM`, p.x, p.y + r + 20);
    } else {
      // Off the glass: an arrow on the heading tape saying which way to turn.
      const side = off > 0 ? 1 : -1;
      const ax = clamp(this.cx + off * 6.2, this.cx - 268, this.cx + 268);
      ctx.fillStyle = AMBER;
      ctx.beginPath();
      ctx.moveTo(ax + side * 22, 96);
      ctx.lineTo(ax, 84);
      ctx.lineTo(ax, 108);
      ctx.closePath();
      ctx.fill();
    }
    // The steering bug on the heading tape, always drawn.
    const bugX = clamp(this.cx + off * 6.2, this.cx - 266, this.cx + 266);
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.moveTo(bugX, 74);
    ctx.lineTo(bugX - 8, 62);
    ctx.lineTo(bugX + 8, 62);
    ctx.closePath();
    ctx.fill();
  }

  /** What the sortie wants, how it is going, and how long is left. */
  drawSortieBlock(ctx, state) {
    const mission = state.mission;
    if (!mission) return;
    const x = 44;
    const y = 90;
    plate(ctx, x, y, 320, 84, 9, PLATE_HARD, GREEN_DIM);
    ctx.textAlign = 'left';
    ctx.fillStyle = AMBER;
    ctx.font = `700 19px ${SANS}`;
    ctx.fillText(mission.title.toUpperCase(), x + 12, y + 24);
    ctx.fillStyle = GREEN;
    ctx.font = `600 16px ${MONO}`;
    ctx.fillText(mission.objectiveLine(), x + 12, y + 46);
    ctx.font = `700 22px ${MONO}`;
    ctx.fillText(`SCORE ${String(Math.round(mission.score)).padStart(5, '0')}`, x + 12, y + 72);
    ctx.textAlign = 'right';
    const clock = mission.clockLine();
    ctx.fillStyle = mission.timeLow() ? RED : GREEN;
    ctx.font = `700 24px ${MONO}`;
    ctx.fillText(clock, x + 308, y + 72);
    ctx.fillStyle = GREEN_DIM;
    ctx.font = `600 14px ${SANS}`;
    ctx.fillText(mission.statusLine(), x + 308, y + 24);
  }

  /**
   * On final approach the display turns into a landing aid: slope, PAPI and distance to run. The
   * PAPI reading is handed in rather than worked out here — the display reports what the airfield
   * is showing, it does not own the airfield.
   */
  drawApproachBlock(ctx, state) {
    const { aircraft, terrain, papi } = state;
    if (!papi) return;
    const runway = terrain.runway;
    const local = runway.localOf(aircraft.position.x, aircraft.position.z);
    const beyond = local.along < -runway.length * 0.5;
    const distance = Math.hypot(aircraft.position.x - runway.threshold.x, aircraft.position.z - runway.threshold.z);
    // The landing aid belongs on an approach, not on every pass that happens to be south-west of
    // the field. It shows once the strip is what the sortie wants next, or whenever the aeroplane
    // is lined up with 07 and low enough that it is plainly going there.
    const lined = Math.abs(headingDelta(aircraft.attitude.heading, runway.heading)) < 50;
    const comingHome = state.target !== null && state.target.kind === 'runway';
    const committed = lined && distance < 3000 && aircraft.radarAltitude * M_TO_FT < 1000;
    if (!beyond || aircraft.onGround || distance > 5200) return;
    if (!comingHome && !committed) return;
    const w = 266;
    const x = this.compact ? this.width - 44 - w : this.cx - w * 0.5;
    const y = this.compact ? 100 : this.height - 210;
    plate(ctx, x, y, w, 52, 8, PLATE_HARD, GREEN_DIM);
    ctx.textAlign = 'left';
    ctx.fillStyle = GREEN;
    ctx.font = `700 15px ${SANS}`;
    ctx.fillText(`RWY ${runway.name}`, x + 12, y + 19);
    ctx.fillStyle = GREEN_DIM;
    ctx.font = `600 14px ${MONO}`;
    ctx.fillText(`${(distance / 1000).toFixed(1)} KM`, x + 80, y + 19);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i < papi.white ? '#f4f6f2' : RED;
      ctx.beginPath();
      ctx.arc(x + 23 + i * 21, y + 38, 7.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = papi.white === 2 ? GREEN : AMBER;
    ctx.font = `700 18px ${MONO}`;
    ctx.fillText(`${papi.angle.toFixed(1)}°`, x + w - 12, y + 44);
    ctx.fillStyle = papi.white === 2 ? GREEN : AMBER;
    ctx.font = `700 14px ${SANS}`;
    ctx.fillText(papi.white === 2 ? 'ON SLOPE' : papi.white > 2 ? 'HIGH' : 'LOW', x + w - 12, y + 19);
  }

  /** Stall, overspeed, engine, ground: the banners that interrupt everything else. */
  drawWarnings(ctx, aircraft, state) {
    const banners = [];
    if (aircraft.stalled) banners.push({ text: 'STALL', colour: RED });
    else if (aircraft.stallWarning) banners.push({ text: 'STALL WARN', colour: AMBER });
    if (aircraft.overspeed) banners.push({ text: 'OVERSPEED', colour: RED });
    if (!aircraft.engineRunning && !aircraft.crashed) banners.push({ text: 'ENGINE OUT', colour: RED });
    if (aircraft.fuelFraction < 0.12 && aircraft.engineRunning) banners.push({ text: 'FUEL LOW', colour: AMBER });
    if (aircraft.radarAltitude < 90 && aircraft.verticalSpeed < -5 && !aircraft.onGround) {
      banners.push({ text: 'PULL UP', colour: RED });
    }
    const blink = Math.sin(this.flash * 7) > -0.25;
    let y = this.cy - 250;
    for (const banner of banners) {
      if (banner.colour === RED && !blink) {
        y += 44;
        continue;
      }
      ctx.font = `800 30px ${SANS}`;
      ctx.textAlign = 'center';
      const w = ctx.measureText(banner.text).width + 32;
      plate(ctx, this.cx - w * 0.5, y - 28, w, 38, 6, 'rgba(32,4,4,0.72)', banner.colour);
      ctx.fillStyle = banner.colour;
      ctx.fillText(banner.text, this.cx, y);
      y += 44;
    }
    if (state.message) {
      const my = this.compact ? 430 : this.height - 258;
      ctx.font = `700 24px ${SANS}`;
      ctx.textAlign = 'center';
      const w = ctx.measureText(state.message).width + 40;
      plate(ctx, this.cx - w * 0.5, my, w, 40, 8, PLATE_HARD, AMBER);
      ctx.fillStyle = AMBER;
      ctx.fillText(state.message, this.cx, my + 27);
    }
  }
}
