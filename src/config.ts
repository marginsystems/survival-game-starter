export interface GameConfig {
  name: string;
  tagline: string;
  accentColor: string;
  dayLengthSec: number;
  startingWood: number;
  coldDrain: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  name: 'Ember Watch Starter',
  tagline: 'Gather timber and shards. Tend the hearth. Survive the cold night.',
  accentColor: '#f59e0b',
  dayLengthSec: 40,
  startingWood: 4,
  coldDrain: 4.2,
};

export interface HearthTier {
  level: number;
  maxFuel: number;
  burnRate: number;
  radiusBonus: number;
  shardCost: number;
  label: string;
}

export const HEARTH_TIERS: readonly HearthTier[] = [
  {
    level: 1,
    maxFuel: 100,
    burnRate: 2.35,
    radiusBonus: 0,
    shardCost: 0,
    label: 'Campfire',
  },
  {
    level: 2,
    maxFuel: 135,
    burnRate: 1.85,
    radiusBonus: 1.9,
    shardCost: 3,
    label: 'Stone Hearth',
  },
  {
    level: 3,
    maxFuel: 175,
    burnRate: 1.45,
    radiusBonus: 3.8,
    shardCost: 5,
    label: 'Ember Beacon',
  },
];

export const SIM_RULES = {
  clearingRadius: 17.2,
  firepitRadius: 1.4,
  autoStokeRadius: 2.95,
  manualStokeRadius: 4.2,
  craftRadius: 6.2,
  playerRadius: 0.52,
  playerSpeed: 6.4,
  harvestReach: 1.35,
  autoHarvestInterval: 0.5,
  manualHarvestCooldown: 0.24,
  autoStokeInterval: 0.45,
  woodFuelValue: 22,
  startingFuel: 68,
  startingTimeOfDay: 0.18,
  pulseStaminaCost: 24,
  pulseCooldown: 0.85,
  pulseBaseRadius: 4.9,
  pulseTorchBonusRadius: 1.3,
  staminaRegenPerSec: 22,
  torchShardCost: 3,
  torchColdMultiplier: 0.5,
  pineRespawnSec: 18,
  crystalRespawnSec: 22,
  freezeDamagePerSec: 5.5,
  wispContactDamage: 12,
  scores: {
    woodGather: 15,
    shardGather: 25,
    nodeDeplete: 10,
    stoke: 20,
    wispBanish: 50,
    upgrade: 120,
    dawnBase: 150,
  },
} as const;

export type DayPhase = 'afternoon' | 'dusk' | 'night' | 'dawn';

export function getDayPhase(timeOfDay: number): DayPhase {
  const t = ((timeOfDay % 1) + 1) % 1;
  if (t < 0.38) return 'afternoon';
  if (t < 0.54) return 'dusk';
  if (t < 0.86) return 'night';
  return 'dawn';
}

export function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function parseConfig(raw?: Partial<GameConfig> | null): GameConfig {
  const src = raw ?? {};
  const name = typeof src.name === 'string' && src.name.trim() ? src.name.trim() : DEFAULT_CONFIG.name;
  const tagline =
    typeof src.tagline === 'string' && src.tagline.trim() ? src.tagline.trim() : DEFAULT_CONFIG.tagline;
  const accentColor =
    typeof src.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.accentColor)
      ? src.accentColor
      : DEFAULT_CONFIG.accentColor;

  return {
    name,
    tagline,
    accentColor,
    dayLengthSec: clampNumber(src.dayLengthSec, DEFAULT_CONFIG.dayLengthSec, 15, 600),
    startingWood: Math.round(clampNumber(src.startingWood, DEFAULT_CONFIG.startingWood, 0, 50)),
    coldDrain: clampNumber(src.coldDrain, DEFAULT_CONFIG.coldDrain, 0.5, 25),
  };
}
