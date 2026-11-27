// screens.js — the title card, the briefing, the pause card and the end-of-sortie report.
//
// Every screen is drawn over a live frame of the valley, not over a flat colour: the title screen
// orbits the basin while you choose a sortie, so the game is always showing you what it is. The
// panels are the same dark glass the head-up display uses, so the whole thing reads as one object.

import { BINDINGS } from './input.js';
import { SORTIES } from './mission.js';
import { AIRFRAME, bestGlideSpeed, MS_TO_KT } from './flight.js';
import { clamp } from './math3d.js';

const SANS = '"DejaVu Sans","Liberation Sans",Helvetica,Arial,sans-serif';
const MONO = '"DejaVu Sans Mono","Liberation Mono",Menlo,Consolas,monospace';
const GREEN = '#7dffa8';
const AMBER = '#ffcf4d';
const INK = 'rgba(5,14,12,0.82)';
const INK_SOFT = 'rgba(5,14,12,0.62)';

/** A dark glass panel with a thin lit edge: the shape every card is cut from. */
function card(ctx, x, y, w, h, fill = INK, edge = 'rgba(125,255,168,0.4)') {
  const r = 12;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

/** The game's screens. They draw; they never decide anything. */
export class Screens {
  constructor(width, height) {
    this.width = width;
    this.height = height;
  }

  /** A wash over the whole frame, so text on top of bright snow still reads. */
  scrim(ctx, strength = 0.42) {
    const g = ctx.createLinearGradient(0, 0, 0, this.height);
    g.addColorStop(0, `rgba(4,10,16,${strength + 0.12})`);
    g.addColorStop(0.45, `rgba(4,10,16,${strength * 0.5})`);
    g.addColorStop(1, `rgba(4,10,16,${strength + 0.2})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  /** The title card: the name, the aeroplane, the three sorties and the controls. */
  drawTitle(ctx, state) {
    this.scrim(ctx, 0.4);
    const cx = this.width * 0.5;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // The name, with the valley showing through behind it.
    ctx.fillStyle = '#f2f7f4';
    ctx.font = `800 76px ${SANS}`;
    ctx.fillText('CIRRUS SEVEN', 72, 136);
    ctx.fillStyle = AMBER;
    ctx.font = `700 21px ${SANS}`;
    ctx.fillText('BUSH FLYING OVER HOLLOWMERE BASIN', 76, 170);
    ctx.fillStyle = 'rgba(226,236,232,0.72)';
    ctx.font = `600 16px ${SANS}`;
    ctx.fillText(
      `${AIRFRAME.name} · ${AIRFRAME.mass} kg · ${AIRFRAME.wingSpan} m span · best glide ${Math.round(bestGlideSpeed() * MS_TO_KT)} kt`,
      76,
      196,
    );

    // The sortie list.
    card(ctx, 72, 228, 540, 272);
    ctx.fillStyle = GREEN;
    ctx.font = `700 16px ${SANS}`;
    ctx.fillText('CHOOSE A SORTIE', 96, 260);
    SORTIES.forEach((sortie, i) => {
      const y = 282 + i * 70;
      const chosen = i === state.choice;
      if (chosen) {
        card(ctx, 88, y, 508, 60, 'rgba(125,255,168,0.14)', GREEN);
      }
      ctx.fillStyle = chosen ? '#eafff2' : 'rgba(226,236,232,0.8)';
      ctx.font = `700 22px ${SANS}`;
      ctx.fillText(`${i + 1}. ${sortie.title}`, 104, y + 27);
      ctx.fillStyle = chosen ? 'rgba(234,255,242,0.86)' : 'rgba(200,214,208,0.6)';
      ctx.font = `600 13px ${SANS}`;
      this.wrap(ctx, sortie.blurb, 104, y + 47, 476, 16);
    });

    // The controls, in two columns wide enough that the first column's wording cannot run into
    // the second column's keys.
    card(ctx, 640, 228, 584, 272, INK_SOFT);
    ctx.fillStyle = GREEN;
    ctx.font = `700 16px ${SANS}`;
    ctx.fillText('CONTROLS', 664, 260);
    BINDINGS.forEach((binding, i) => {
      const col = i < 7 ? 0 : 1;
      const row = i % 7;
      const x = 664 + col * 296;
      const y = 286 + row * 28;
      ctx.fillStyle = AMBER;
      ctx.font = `700 13px ${MONO}`;
      ctx.fillText(binding.keys, x, y);
      ctx.fillStyle = 'rgba(214,226,220,0.74)';
      ctx.font = `600 12px ${SANS}`;
      ctx.fillText(binding.does, x + 102, y);
    });

    const blink = Math.sin(state.time * 3.4) > -0.4;
    ctx.textAlign = 'center';
    if (blink) {
      ctx.fillStyle = '#f2f7f4';
      ctx.font = `700 23px ${SANS}`;
      ctx.fillText('ENTER to fly  ·  1-3 to pick a sortie  ·  C for cockpit or chase', cx, 556);
    }
    ctx.fillStyle = 'rgba(206,220,214,0.6)';
    ctx.font = `600 14px ${SANS}`;
    ctx.fillText('Keyboard and mouse. Everything you see is drawn by the game, in canvas 2D.', cx, 586);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(206,220,214,0.5)';
    ctx.font = `600 13px ${MONO}`;
    ctx.fillText(`SEED ${state.seed}  ·  ${state.view.toUpperCase()} VIEW`, this.width - 72, 674);
  }

  /** The briefing: what this sortie is, the route, and the numbers that matter. */
  drawBriefing(ctx, state) {
    this.scrim(ctx, 0.5);
    const mission = state.mission;
    const w = 760;
    const x = (this.width - w) * 0.5;
    card(ctx, x, 128, w, 440);
    ctx.textAlign = 'left';
    ctx.fillStyle = AMBER;
    ctx.font = `700 15px ${SANS}`;
    ctx.fillText('SORTIE BRIEFING · STRIP 07 · HOLLOWMERE', x + 32, 166);
    ctx.fillStyle = '#f2f7f4';
    ctx.font = `800 44px ${SANS}`;
    ctx.fillText(mission.title, x + 32, 214);
    ctx.fillStyle = 'rgba(226,236,232,0.84)';
    ctx.font = `600 17px ${SANS}`;
    this.wrap(ctx, mission.sortie.detail, x + 32, 248, w - 64, 24);

    const rows = [
      ['Objectives', `${mission.objectives.length} ${mission.objectives[0]?.kind === 'drop' ? 'outposts' : 'gates'}`],
      ['Clock', mission.sortie.timeLimit > 0 ? `${Math.round(mission.sortie.timeLimit / 60)} minutes` : 'none'],
      ['Fuel loaded', `${mission.sortie.fuel} kg`],
      ['Runway', `07 · ${mission.terrain.runway.length} m · elevation ${Math.round(mission.terrain.runway.elevation * 3.28084)} ft`],
      ['Rotate at', `${Math.round(AIRFRAME.rotate * MS_TO_KT)} kt`],
      ['Never exceed', `${Math.round(AIRFRAME.vne * MS_TO_KT)} kt`],
    ];
    rows.forEach((row, i) => {
      const y = 320 + i * 32;
      ctx.fillStyle = 'rgba(125,255,168,0.7)';
      ctx.font = `600 15px ${SANS}`;
      ctx.fillText(row[0], x + 32, y);
      ctx.fillStyle = '#eafff2';
      ctx.font = `700 16px ${MONO}`;
      ctx.fillText(row[1], x + 220, y);
    });

    const route = state.route ?? [];
    ctx.fillStyle = 'rgba(125,255,168,0.7)';
    ctx.font = `600 15px ${SANS}`;
    ctx.fillText('FIRST LEG', x + 450, 320);
    route.slice(0, 5).forEach((leg, i) => {
      ctx.fillStyle = '#eafff2';
      ctx.font = `700 15px ${MONO}`;
      ctx.fillText(leg, x + 450, 348 + i * 26);
    });

    ctx.textAlign = 'center';
    ctx.fillStyle = Math.sin(state.time * 3.6) > -0.4 ? '#f2f7f4' : 'rgba(242,247,244,0.35)';
    ctx.font = `700 22px ${SANS}`;
    ctx.fillText('ENTER to roll  ·  ESC back to the hangar', this.width * 0.5, 536);
  }

  /** Paused: the one card that says nothing is happening. */
  drawPause(ctx, state) {
    this.scrim(ctx, 0.46);
    const w = 440;
    const x = (this.width - w) * 0.5;
    card(ctx, x, 268, w, 184);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f2f7f4';
    ctx.font = `800 46px ${SANS}`;
    ctx.fillText('PAUSED', this.width * 0.5, 334);
    ctx.fillStyle = 'rgba(226,236,232,0.8)';
    ctx.font = `600 17px ${SANS}`;
    ctx.fillText('P to fly on · R to restart the sortie', this.width * 0.5, 374);
    ctx.fillText('ESC for the hangar', this.width * 0.5, 402);
    ctx.fillStyle = 'rgba(125,255,168,0.65)';
    ctx.font = `600 15px ${MONO}`;
    ctx.fillText(`${state.mission.title.toUpperCase()} · SCORE ${Math.round(state.mission.score)}`, this.width * 0.5, 430);
  }

  /** The report: whether it was banked, what it paid, and what the examiner thought. */
  drawResult(ctx, state) {
    const mission = state.mission;
    const won = mission.outcome === 'won';
    this.scrim(ctx, 0.52);
    const w = 660;
    const x = (this.width - w) * 0.5;
    card(ctx, x, 136, w, 424, INK, won ? GREEN : '#ff6a5e');
    ctx.textAlign = 'center';
    ctx.fillStyle = won ? GREEN : '#ff8a7e';
    ctx.font = `700 17px ${SANS}`;
    ctx.fillText(won ? 'SORTIE BANKED' : 'SORTIE LOST', this.width * 0.5, 178);
    ctx.fillStyle = '#f4f8f6';
    ctx.font = `800 52px ${SANS}`;
    ctx.fillText(won ? 'DOWN SAFE' : 'DOWN HARD', this.width * 0.5, 232);
    ctx.fillStyle = 'rgba(230,240,236,0.86)';
    ctx.font = `600 18px ${SANS}`;
    ctx.fillText(mission.verdict || (won ? 'Shut down on the apron' : ''), this.width * 0.5, 264);

    ctx.font = `800 70px ${MONO}`;
    ctx.fillStyle = won ? GREEN : '#ffb0a6';
    ctx.fillText(String(Math.round(mission.score)), this.width * 0.5, 342);
    ctx.fillStyle = 'rgba(206,220,214,0.7)';
    ctx.font = `600 14px ${SANS}`;
    ctx.fillText('POINTS', this.width * 0.5, 364);

    const report = state.report ?? [];
    ctx.textAlign = 'left';
    report.forEach((row, i) => {
      const col = i % 2;
      const line = Math.floor(i / 2);
      const rx = x + 54 + col * 300;
      const ry = 404 + line * 30;
      ctx.fillStyle = 'rgba(125,255,168,0.68)';
      ctx.font = `600 14px ${SANS}`;
      ctx.fillText(row.label, rx, ry);
      ctx.fillStyle = '#eafff2';
      ctx.font = `700 15px ${MONO}`;
      ctx.fillText(row.value, rx + 150, ry);
    });

    ctx.textAlign = 'center';
    ctx.fillStyle = Math.sin(state.time * 3.6) > -0.4 ? '#f2f7f4' : 'rgba(242,247,244,0.4)';
    ctx.font = `700 21px ${SANS}`;
    ctx.fillText('R to fly it again  ·  ESC for the hangar', this.width * 0.5, 538);
  }

  /** Wraps a line of prose to a width, the only text here long enough to need it. */
  wrap(ctx, text, x, y, width, lineHeight) {
    const words = text.split(' ');
    let line = '';
    let cursor = y;
    for (const word of words) {
      const next = line === '' ? word : `${line} ${word}`;
      if (ctx.measureText(next).width > width && line !== '') {
        ctx.fillText(line, x, cursor);
        line = word;
        cursor += lineHeight;
      } else {
        line = next;
      }
    }
    if (line !== '') ctx.fillText(line, x, cursor);
    return cursor;
  }

  /** A small banner the loader shows if a browser cannot give us a 2D context. */
  drawFailure(ctx, message) {
    ctx.fillStyle = '#0b0f14';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#ff8a7e';
    ctx.font = `700 24px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(message, this.width * 0.5, this.height * 0.5);
  }
}

/** How bright the title screen's orbit should be, given the time: a slow day-lit drift. */
export function titleOrbit(time) {
  const angle = time * 0.055;
  return {
    angle,
    radius: 1150 + Math.sin(time * 0.07) * 180,
    height: clamp(430 + Math.sin(time * 0.045) * 120, 200, 700),
  };
}
