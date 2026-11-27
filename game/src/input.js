// input.js — keyboard and mouse, turned into stick, rudder and throttle.
//
// Keys do not snap the controls to their limits: each axis ramps toward what is being asked for and
// springs back to centre when it is let go, which is why keyboard flying here does not feel like a
// switch. Holding the left mouse button flies the stick directly from the pointer's offset, and the
// wheel is the throttle lever.

import { clamp, mix } from './math3d.js';

/** Every binding in one place, so the title screen can print the same list the code obeys. */
export const BINDINGS = [
  { keys: 'S / ↓', does: 'Pull up (elevator back)' },
  { keys: 'W / ↑', does: 'Push down' },
  { keys: 'A / D', does: 'Roll left and right' },
  { keys: 'Q / E', does: 'Rudder left and right' },
  { keys: 'Shift / Ctrl', does: 'Throttle up and down' },
  { keys: 'Mouse drag', does: 'Fly the stick' },
  { keys: 'Wheel', does: 'Throttle' },
  { keys: 'G', does: 'Undercarriage up/down' },
  { keys: 'F / V', does: 'Flaps down and up' },
  { keys: 'Space', does: 'Wheel brakes' },
  { keys: 'C', does: 'Cockpit or chase view' },
  { keys: 'P', does: 'Pause' },
  { keys: 'R', does: 'Restart the sortie' },
  { keys: 'M', does: 'Mute' },
];

/** The keys held, the keys just struck, and where the mouse is. */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.held = new Set();
    this.struck = new Set();
    this.mouse = { active: false, x: 0, y: 0, inside: false };
    this.wheel = 0;
    this.axes = { pitch: 0, roll: 0, yaw: 0 };
    this.anyInput = false;
    this.handlers = [];
  }

  /** Listens for everything. Returns itself so a caller can chain. */
  attach(target = window) {
    const onKeyDown = (e) => {
      if (e.repeat) {
        e.preventDefault();
        return;
      }
      const code = e.code;
      this.held.add(code);
      this.struck.add(code);
      this.anyInput = true;
      if (
        [
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'Space',
          'Tab',
          'KeyW',
          'KeyA',
          'KeyS',
          'KeyD',
        ].includes(code)
      ) {
        e.preventDefault();
      }
    };
    const onKeyUp = (e) => this.held.delete(e.code);
    const onBlur = () => this.held.clear();
    const onDown = (e) => {
      if (e.button === 0) {
        this.mouse.active = true;
        this.anyInput = true;
      }
      this.trackMouse(e);
    };
    const onUp = (e) => {
      if (e.button === 0) this.mouse.active = false;
    };
    const onMove = (e) => this.trackMouse(e);
    const onWheel = (e) => {
      this.wheel += e.deltaY;
      this.anyInput = true;
      e.preventDefault();
    };
    const onContext = (e) => e.preventDefault();
    const add = (node, type, fn, options) => {
      node.addEventListener(type, fn, options);
      this.handlers.push(() => node.removeEventListener(type, fn, options));
    };
    add(target, 'keydown', onKeyDown);
    add(target, 'keyup', onKeyUp);
    add(target, 'blur', onBlur);
    add(this.canvas, 'mousedown', onDown);
    add(window, 'mouseup', onUp);
    add(window, 'mousemove', onMove);
    add(this.canvas, 'wheel', onWheel, { passive: false });
    add(this.canvas, 'contextmenu', onContext);
    return this;
  }

  /** Stops listening. */
  detach() {
    for (const off of this.handlers) off();
    this.handlers.length = 0;
  }

  /** Keeps the pointer's place on the canvas in the canvas' own coordinates. */
  trackMouse(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    this.mouse.inside = Math.abs(this.mouse.x) <= 1 && Math.abs(this.mouse.y) <= 1;
  }

  /** Whether a key is down now. */
  down(...codes) {
    return codes.some((c) => this.held.has(c));
  }

  /** Whether a key was struck since the last frame, consuming it. */
  tapped(...codes) {
    for (const c of codes) {
      if (this.struck.has(c)) {
        this.struck.delete(c);
        return true;
      }
    }
    return false;
  }

  /** Clears the one-shot sets at the end of a frame. */
  endFrame() {
    this.struck.clear();
    this.wheel = 0;
  }

  /**
   * Moves the control axes toward what is being asked for. Keys ramp and spring back; the mouse,
   * while its button is held, takes over the stick directly.
   */
  updateAxes(dt) {
    const ramp = clamp(dt * 3.4, 0, 1);
    const centre = clamp(dt * 5.2, 0, 1);
    const want = {
      pitch: (this.down('KeyS', 'ArrowDown') ? 1 : 0) - (this.down('KeyW', 'ArrowUp') ? 1 : 0),
      roll: (this.down('KeyD', 'ArrowRight') ? 1 : 0) - (this.down('KeyA', 'ArrowLeft') ? 1 : 0),
      yaw: (this.down('KeyE') ? 1 : 0) - (this.down('KeyQ') ? 1 : 0),
    };
    for (const axis of ['pitch', 'roll', 'yaw']) {
      const target = want[axis];
      this.axes[axis] = mix(this.axes[axis], target, target === 0 ? centre : ramp);
      if (target === 0 && Math.abs(this.axes[axis]) < 0.01) this.axes[axis] = 0;
    }
    if (this.mouse.active && this.mouse.inside) {
      const dead = 0.06;
      const shape = (v) => {
        const a = Math.abs(v);
        return a < dead ? 0 : Math.sign(v) * clamp((a - dead) / (0.72 - dead), 0, 1) ** 1.4;
      };
      this.axes.pitch = shape(this.mouse.y);
      this.axes.roll = shape(this.mouse.x);
    }
    return this.axes;
  }

  /**
   * Writes the pilot's intentions onto the aeroplane's controls and reports the one-shot actions a
   * frame has to deal with: the gear, the flaps, the view, the pause.
   */
  applyTo(aircraft, dt) {
    const controls = aircraft.controls;
    const axes = this.updateAxes(dt);
    controls.pitch = clamp(axes.pitch, -1, 1);
    controls.roll = clamp(axes.roll, -1, 1);
    controls.yaw = clamp(axes.yaw, -1, 1);
    const lever = (this.down('ShiftLeft', 'ShiftRight') ? 1 : 0) - (this.down('ControlLeft', 'ControlRight') ? 1 : 0);
    let throttle = controls.throttle + lever * dt * 0.75 - this.wheel * 0.0012;
    controls.throttle = clamp(throttle, 0, 1);
    controls.brake = this.down('Space', 'KeyB') ? 1 : 0;

    const actions = {
      gear: this.tapped('KeyG'),
      flapsDown: this.tapped('KeyF'),
      flapsUp: this.tapped('KeyV'),
      view: this.tapped('KeyC'),
      pause: this.tapped('KeyP', 'Escape'),
      restart: this.tapped('KeyR'),
      mute: this.tapped('KeyM'),
      confirm: this.tapped('Enter', 'NumpadEnter', 'Space'),
      up: this.tapped('ArrowUp', 'KeyW'),
      down: this.tapped('ArrowDown', 'KeyS'),
    };
    return actions;
  }

  /** The menus read the same keys, but as a short list of choices. */
  menuActions() {
    return {
      up: this.tapped('ArrowUp', 'KeyW'),
      down: this.tapped('ArrowDown', 'KeyS'),
      confirm: this.tapped('Enter', 'NumpadEnter', 'Space'),
      back: this.tapped('Escape'),
      one: this.tapped('Digit1'),
      two: this.tapped('Digit2'),
      three: this.tapped('Digit3'),
      mute: this.tapped('KeyM'),
    };
  }
}
