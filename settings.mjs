import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(ROOT, 'game.json');

const DEFAULTS = {
  name: 'Ember Watch Starter',
  tagline: 'Gather timber and shards. Tend the hearth. Survive the cold night.',
  accentColor: '#f59e0b',
  dayLengthSec: 40,
  startingWood: 4,
  coldDrain: 4.2,
};

function readConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    return { ...DEFAULTS };
  }
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  return { ...DEFAULTS, ...raw };
}

function writeConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
}

function coerceValue(key, rawValue) {
  if (key === 'dayLengthSec') {
    const n = Number(rawValue);
    if (!Number.isFinite(n) || n < 15 || n > 600) {
      throw new Error('dayLengthSec must be a number between 15 and 600.');
    }
    return n;
  }
  if (key === 'startingWood') {
    const n = Math.round(Number(rawValue));
    if (!Number.isFinite(n) || n < 0 || n > 50) {
      throw new Error('startingWood must be an integer between 0 and 50.');
    }
    return n;
  }
  if (key === 'coldDrain') {
    const n = Number(rawValue);
    if (!Number.isFinite(n) || n < 0.5 || n > 25) {
      throw new Error('coldDrain must be a number between 0.5 and 25.');
    }
    return n;
  }
  if (key === 'accentColor') {
    if (!/^#[0-9a-fA-F]{6}$/.test(rawValue)) {
      throw new Error('accentColor must be a 6-digit hex color like #f59e0b.');
    }
    return rawValue;
  }
  if (key === 'name' || key === 'tagline') {
    const trimmed = String(rawValue).trim();
    if (!trimmed) {
      throw new Error(`${key} must be a non-empty string.`);
    }
    return trimmed;
  }
  throw new Error(`Unknown setting "${key}". Allowed keys: ${Object.keys(DEFAULTS).join(', ')}`);
}

const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: npm run settings [-- --set key=value ...] [-- --reset]');
  console.log('Keys:', Object.keys(DEFAULTS).join(', '));
  process.exit(0);
}

let cfg = readConfig();
let mutated = false;

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--reset') {
    cfg = { ...DEFAULTS };
    mutated = true;
  } else if (arg === '--set') {
    const pair = args[i + 1];
    i += 1;
    if (!pair || !pair.includes('=')) {
      throw new Error('Expected key=value after --set.');
    }
    const eqIndex = pair.indexOf('=');
    const key = pair.slice(0, eqIndex).trim();
    const val = pair.slice(eqIndex + 1);
    cfg[key] = coerceValue(key, val);
    mutated = true;
  } else {
    throw new Error(`Unrecognized argument: ${arg}`);
  }
}

if (mutated) {
  writeConfig(cfg);
  console.log('Updated game.json:');
} else {
  console.log('Current game.json settings:');
}

for (const [k, v] of Object.entries(cfg)) {
  console.log(`  ${k}: ${JSON.stringify(v)}`);
}
