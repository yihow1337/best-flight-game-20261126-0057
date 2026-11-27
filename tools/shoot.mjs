// shoot.mjs — drives headless Chrome over the game's deterministic shot poses.
//
//   node tools/shoot.mjs --port 8137 --out /tmp/fgshots [--seed 7] [shot ...]
//
// Every frame comes out of the game's own code at ?shot=<name>&seed=<n>, at a 1280x720 viewport.
// It only ever asks the browser to write a PNG; turning those into the entry's screenshots is
// tools/encode.py's job. Console output is echoed so a JavaScript error cannot pass unnoticed.

import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CHROME = '/usr/bin/google-chrome';
const DEFAULT_SHOTS = ['cover', 'cockpit', 'approach', 'landing', 'title'];

// Flags take a value, so both the flag and the value have to come out before what is left can be
// read as a list of shot names.
const argv = process.argv.slice(2);
const consumed = new Set();
function argOf(name, fallback) {
  const at = argv.indexOf(`--${name}`);
  if (at === -1) return fallback;
  consumed.add(at).add(at + 1);
  return argv[at + 1];
}

const port = argOf('port', '8137');
const out = argOf('out', '/tmp/fgshots');
const seed = argOf('seed', '7');
const named = argv.filter((a, i) => !consumed.has(i) && !a.startsWith('--'));
const shots = named.length > 0 ? named : DEFAULT_SHOTS;

mkdirSync(out, { recursive: true });

/**
 * Chrome's own chatter, which says nothing about the game. The ANGLE and xcb lines are a headless
 * browser on a box with no display complaining that it cannot open one; the game never asks for
 * WebGL, so they are noise here however loudly they are logged.
 */
const NOISE =
  /GPU|gbm|vulkan|dbus|Fontconfig|egl|sandbox|DevTools|bluetooth|Floss|policy manager|ScreenSaver|sand-webauthn|Failed to connect|SharedImage|angle_platform_impl|DisplayVkXcb|xcb_connect|ANGLE Display|Not initialized/i;

let failures = 0;
for (const shot of shots) {
  const file = join(out, `raw-${shot}.png`);
  const url = `http://localhost:${port}/?shot=${shot}&seed=${seed}`;
  const result = spawnSync(
    CHROME,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--virtual-time-budget=8000',
      '--window-size=1280,720',
      '--enable-logging=stderr',
      '--log-level=0',
      `--screenshot=${file}`,
      url,
    ],
    { encoding: 'utf8', timeout: 120000 },
  );
  const lines = String(result.stderr ?? '')
    .split('\n')
    .filter((line) => line.trim() !== '' && !NOISE.test(line));
  const errors = lines.filter((line) => /ERROR|SEVERE|Uncaught|TypeError|ReferenceError/i.test(line));
  let bytes = 0;
  try {
    bytes = statSync(file).size;
  } catch {
    bytes = 0;
  }
  if (bytes === 0) failures++;
  console.log(`${shot.padEnd(9)} ${String(bytes).padStart(8)} bytes  ${file}`);
  for (const line of errors) {
    failures++;
    console.log(`   console: ${line.trim()}`);
  }
}
console.log(failures === 0 ? '\nno console errors, every frame rendered' : `\n${failures} problem(s)`);
process.exit(failures === 0 ? 0 : 1);
