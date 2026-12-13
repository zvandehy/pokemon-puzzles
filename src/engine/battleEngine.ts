import type { BattleActor, BattleFieldState, BattleMove, PokemonSlotId } from '../types';

export interface TurnResolutionStep {
  orderIndex: number;
  slot: PokemonSlotId;
  species: string;
  side: 'ally' | 'foe';
  moveName: string;
  moveType: string;
  effectivePriority: number;
  effectiveSpeed: number;
  trickRoomActive: boolean;
  priorityReasons: string[];
  speedReasons: string[];
  dynamicNote?: string;
}

const HEALING_MOVES = new Set([
  'Draining Kiss',
  'Giga Drain',
  'Synthesis',
  'Recover',
  'Roost',
  'Moonlight',
  'Floral Healing',
  'Strength Sap',
]);

/** Convert a stat boost stage (-6..+6) to the standard Pokémon multiplier. */
export function getStageMultiplier(stage: number): number {
  const clamped = Math.max(-6, Math.min(6, Math.trunc(stage)));
  return clamped >= 0 ? (2 + clamped) / 2 : 2 / (2 - clamped);
}

/** Compute effective move priority accounting for abilities and terrain. */
export function getEffectivePriority(
  actor: BattleActor,
  move: BattleMove,
  field: BattleFieldState
): { priority: number; reasons: string[] } {
  let priority = move.priority;
  const reasons: string[] = [];

  if (move.priority !== 0) {
    reasons.push(`Base priority ${move.priority > 0 ? `+${move.priority}` : move.priority}`);
  } else {
    reasons.push('Base priority 0');
  }

  if (actor.ability === 'Prankster' && move.category === 'Status') {
    priority += 1;
    reasons.push('Prankster (+1)');
  }

  if (move.name === 'Grassy Glide' && field.terrain === 'Grassy') {
    priority += 1;
    reasons.push('Grassy Terrain (+1)');
  }

  const isFullHp = actor.flags?.fullHp ?? actor.hpPercent === 100;
  if (actor.ability === 'Gale Wings' && move.type === 'Flying' && isFullHp) {
    priority += 1;
    reasons.push('Gale Wings at 100% HP (+1)');
  }

  if (actor.ability === 'Triage' && HEALING_MOVES.has(move.name)) {
    priority += 3;
    reasons.push('Triage (+3)');
  }

  return { priority, reasons };
}

export interface TurnTierEntry {
  slot: PokemonSlotId;
  species: string;
  side: 'ally' | 'foe';
  moveName: string;
  moveType: string;
  effectivePriority: number;
  exactSpeed: number;
  speedMin: number;
  speedMax: number;
  isRange: boolean;
  priorityReasons: string[];
  speedReasons: string[];
  dynamicNote?: string;
}

export interface TurnTierStep {
  tierIndex: number;
  trickRoomActive: boolean;
  isOverlappingTier: boolean;
  overlapReason?: string;
  entries: TurnTierEntry[];
}

export interface Lv50SpeedBenchmarks {
  minMinus: number;
  neutral0: number;
  neutral32: number;
  maxPlus: number;
}

/** Return Lv.50 Speed benchmarks from 0 SP (-Spe) through 0->32 SP Neutral to 32 SP (+Spe). */
export function getLv50SpeedBenchmarks(baseSpeed: number): Lv50SpeedBenchmarks {
  const minMinus = Math.floor((baseSpeed + 5) * 0.9);
  const neutral0 = baseSpeed + 20;
  const neutral32 = baseSpeed + 52;
  const maxPlus = Math.floor(neutral32 * 1.1);
  return { minMinus, neutral0, neutral32, maxPlus };
}

/** Return the full legal Lv.50 Speed range (Min -Spe/0 SP to Max +Spe/32 SP). */
export function getLv50SpeedRange(baseSpeed: number): { min: number; max: number } {
  const { minMinus, maxPlus } = getLv50SpeedBenchmarks(baseSpeed);
  return { min: minMinus, max: maxPlus };
}

function applySpeedModifiers(
  startSpeed: number,
  actor: BattleActor,
  field: BattleFieldState,
  includeLabels: boolean
): { speed: number; reasons: string[] } {
  let speed = startSpeed;
  const reasons: string[] = [];

  const speStage = actor.statBoosts?.Spe ?? 0;
  if (speStage !== 0) {
    speed = Math.floor(speed * getStageMultiplier(speStage));
    if (includeLabels) reasons.push(`${speStage > 0 ? `+${speStage}` : speStage} Spe stage → ${speed}`);
  }

  if (actor.ability === 'Chlorophyll' && field.weather === 'Sun') {
    speed = Math.floor(speed * 2);
    if (includeLabels) reasons.push(`Chlorophyll in Sun (×2) → ${speed}`);
  } else if (actor.ability === 'Swift Swim' && field.weather === 'Rain') {
    speed = Math.floor(speed * 2);
    if (includeLabels) reasons.push(`Swift Swim in Rain (×2) → ${speed}`);
  } else if (actor.ability === 'Sand Rush' && field.weather === 'Sand') {
    speed = Math.floor(speed * 2);
    if (includeLabels) reasons.push(`Sand Rush in Sand (×2) → ${speed}`);
  } else if (actor.ability === 'Slush Rush' && field.weather === 'Snow') {
    speed = Math.floor(speed * 2);
    if (includeLabels) reasons.push(`Slush Rush in Snow (×2) → ${speed}`);
  }

  if (actor.ability === 'Unburden' && actor.flags?.unburdenActive) {
    speed = Math.floor(speed * 2);
    if (includeLabels) reasons.push(`Unburden (×2) → ${speed}`);
  }

  if (
    (actor.side === 'ally' && field.allyTailwind) ||
    (actor.side === 'foe' && field.foeTailwind)
  ) {
    speed = Math.floor(speed * 2);
    if (includeLabels) reasons.push(`Tailwind (×2) → ${speed}`);
  }

  if (actor.item === 'Choice Scarf') {
    speed = Math.floor(speed * 1.5);
    if (includeLabels) reasons.push(`Choice Scarf (×1.5) → ${speed}`);
  } else if (actor.item === 'Iron Ball') {
    speed = Math.floor(speed * 0.5);
    if (includeLabels) reasons.push(`Iron Ball (×0.5) → ${speed}`);
  }

  if (actor.status === 'PAR') {
    if (actor.ability === 'Quick Feet') {
      speed = Math.floor(speed * 1.5);
      if (includeLabels) reasons.push(`Quick Feet (×1.5, ignores PAR) → ${speed}`);
    } else {
      speed = Math.floor(speed * 0.5);
      if (includeLabels) reasons.push(`Paralysis (×0.5) → ${speed}`);
    }
  } else if (actor.status && actor.ability === 'Quick Feet') {
    speed = Math.floor(speed * 1.5);
    if (includeLabels) reasons.push(`Quick Feet (×1.5) → ${speed}`);
  }

  return { speed, reasons };
}

/** Compute effective Speed stat under stages, abilities, weather, Tailwind, items, and status. */
export function getEffectiveSpeed(
  actor: BattleActor,
  field: BattleFieldState
): { speed: number; reasons: string[] } {
  const mod = applySpeedModifiers(actor.speedStat, actor, field, true);
  return {
    speed: mod.speed,
    reasons: [`Lv.50 Spe ${actor.speedStat}`, ...mod.reasons],
  };
}

/**
 * Compute effective Speed interval: exact for allies (or when revealed),
 * and full legal Lv.50 min–max range for hidden opponents.
 */
export function getEffectiveSpeedRange(
  actor: BattleActor,
  field: BattleFieldState,
  revealFoeSpeed: boolean
): { min: number; max: number; isRange: boolean; reasons: string[] } {
  if (actor.side === 'ally' || revealFoeSpeed || !actor.baseSpeed) {
    const exact = getEffectiveSpeed(actor, field);
    return { min: exact.speed, max: exact.speed, isRange: false, reasons: exact.reasons };
  }
  const baseRange = getLv50SpeedRange(actor.baseSpeed);
  const minMod = applySpeedModifiers(baseRange.min, actor, field, false);
  const maxMod = applySpeedModifiers(baseRange.max, actor, field, true);
  const rangeLabel = `Base ${actor.baseSpeed} (${baseRange.min}–${baseRange.max})`;
  const modLabels = maxMod.reasons.map((r) => r.replace(/ → \d+$/, ''));
  return {
    min: minMod.speed,
    max: maxMod.speed,
    isRange: true,
    reasons: [rangeLabel, ...modLabels, `Effective ${minMod.speed}–${maxMod.speed}`],
  };
}

/**
 * Simulate turn execution order step-by-step, modeling Gen 8+ dynamic Speed
 * (e.g. Tailwind set mid-turn immediately doubles allies' Speed for the same turn).
 */
export function resolveTurnOrder(
  actors: BattleActor[],
  initialField: BattleFieldState
): TurnResolutionStep[] {
  const remaining = actors.filter((a) => Boolean(a.selectedMove));
  const field: BattleFieldState = { ...initialField };
  const steps: TurnResolutionStep[] = [];

  while (remaining.length > 0) {
    const scored = remaining.map((actor, idx) => {
      const move = actor.selectedMove!;
      const prio = getEffectivePriority(actor, move, field);
      const spe = getEffectiveSpeed(actor, field);
      return { actor, move, prio, spe, idx };
    });

    scored.sort((a, b) => {
      if (a.prio.priority !== b.prio.priority) {
        return b.prio.priority - a.prio.priority;
      }
      if (field.trickRoom) {
        return a.spe.speed - b.spe.speed;
      }
      return b.spe.speed - a.spe.speed;
    });

    const winner = scored[0];
    remaining.splice(winner.idx, 1);

    let dynamicNote: string | undefined;
    const moveNameLower = winner.move.name.toLowerCase();
    const trickRoomDuringCheck = Boolean(field.trickRoom);

    if (moveNameLower === 'tailwind') {
      if (winner.actor.side === 'ally' && !field.allyTailwind) {
        field.allyTailwind = true;
        dynamicNote =
          'Your side’s Tailwind activates immediately — partner’s Speed doubles right now (Gen 8+ dynamic Speed).';
      } else if (winner.actor.side === 'foe' && !field.foeTailwind) {
        field.foeTailwind = true;
        dynamicNote =
          'Opposing Tailwind activates immediately — partner’s Speed doubles right now (Gen 8+ dynamic Speed).';
      }
    } else if (moveNameLower === 'trick room') {
      field.trickRoom = !field.trickRoom;
      dynamicNote = field.trickRoom
        ? 'Trick Room warps dimensions at -7 priority (flips Speed order starting next turn).'
        : 'Trick Room ends at -7 priority.';
    }

    steps.push({
      orderIndex: steps.length + 1,
      slot: winner.actor.slot,
      species: winner.actor.species,
      side: winner.actor.side,
      moveName: winner.move.name,
      moveType: winner.move.type,
      effectivePriority: winner.prio.priority,
      effectiveSpeed: winner.spe.speed,
      trickRoomActive: trickRoomDuringCheck,
      priorityReasons: winner.prio.reasons,
      speedReasons: winner.spe.reasons,
      dynamicNote,
    });
  }

  return steps;
}

/**
 * Group turn execution into ordered Tiers, merging any Pokémon within the same
 * priority bracket whose Lv.50 Speed ranges overlap (when foe Speed is hidden).
 */
export function resolveTurnTiers(
  actors: BattleActor[],
  initialField: BattleFieldState,
  revealFoeSpeed: boolean
): TurnTierStep[] {
  const remaining = actors.filter((a) => Boolean(a.selectedMove));
  const field: BattleFieldState = { ...initialField };
  const tiers: TurnTierStep[] = [];

  while (remaining.length > 0) {
    const scored = remaining.map((actor) => {
      const move = actor.selectedMove!;
      const prio = getEffectivePriority(actor, move, field);
      const exactSpe = getEffectiveSpeed(actor, field);
      const range = getEffectiveSpeedRange(actor, field, revealFoeSpeed);
      return { actor, move, prio, exactSpe, range };
    });

    const maxPrio = Math.max(...scored.map((s) => s.prio.priority));
    const bucket = scored.filter((s) => s.prio.priority === maxPrio);

    // Sort bucket by speed range
    bucket.sort((a, b) => {
      if (field.trickRoom) {
        return a.range.min !== b.range.min
          ? a.range.min - b.range.min
          : a.range.max - b.range.max;
      }
      return b.range.max !== a.range.max
        ? b.range.max - a.range.max
        : b.range.min - a.range.min;
    });

    // Build first tier from overlapping intervals in this priority bucket
    const first = bucket[0];
    const currentGroup = [first];
    let envMin = first.range.min;
    let envMax = first.range.max;

    for (let i = 1; i < bucket.length; i++) {
      const cand = bucket[i];
      if (cand.range.min <= envMax && envMin <= cand.range.max) {
        currentGroup.push(cand);
        envMin = Math.min(envMin, cand.range.min);
        envMax = Math.max(envMax, cand.range.max);
      } else {
        break;
      }
    }

    // Order entries inside an overlapping tier by actual resolved Speed for clean display
    currentGroup.sort((a, b) =>
      field.trickRoom
        ? a.exactSpe.speed - b.exactSpe.speed
        : b.exactSpe.speed - a.exactSpe.speed
    );

    const trickRoomDuringCheck = Boolean(field.trickRoom);
    const entries: TurnTierEntry[] = [];

    for (const item of currentGroup) {
      const remIdx = remaining.indexOf(item.actor);
      if (remIdx !== -1) remaining.splice(remIdx, 1);

      let dynamicNote: string | undefined;
      const moveNameLower = item.move.name.toLowerCase();
      if (moveNameLower === 'tailwind') {
        if (item.actor.side === 'ally' && !field.allyTailwind) {
          field.allyTailwind = true;
          dynamicNote =
            'Your side’s Tailwind activates immediately — partner’s Speed doubles right now (Gen 8+ dynamic Speed).';
        } else if (item.actor.side === 'foe' && !field.foeTailwind) {
          field.foeTailwind = true;
          dynamicNote =
            'Opposing Tailwind activates immediately — partner’s Speed doubles right now (Gen 8+ dynamic Speed).';
        }
      } else if (moveNameLower === 'trick room') {
        field.trickRoom = !field.trickRoom;
        dynamicNote = field.trickRoom
          ? 'Trick Room warps dimensions at -7 priority (flips Speed order starting next turn).'
          : 'Trick Room ends at -7 priority.';
      }

      entries.push({
        slot: item.actor.slot,
        species: item.actor.species,
        side: item.actor.side,
        moveName: item.move.name,
        moveType: item.move.type,
        effectivePriority: item.prio.priority,
        exactSpeed: item.exactSpe.speed,
        speedMin: item.range.min,
        speedMax: item.range.max,
        isRange: item.range.isRange,
        priorityReasons: item.prio.reasons,
        speedReasons: item.range.reasons,
        dynamicNote,
      });
    }

    const isOverlappingTier = entries.length > 1;
    const overlapReason = isOverlappingTier
      ? `${entries.map((e) => e.species).join(' & ')} share an overlapping Lv.50 Speed range in this priority bracket, so who moves first depends on training/SP!`
      : undefined;

    tiers.push({
      tierIndex: tiers.length + 1,
      trickRoomActive: trickRoomDuringCheck,
      isOverlappingTier,
      overlapReason,
      entries,
    });
  }

  return tiers;
}

const TYPE_CHART: Record<string, Record<string, number>> = {
  Normal: { Rock: 0.5, Ghost: 0, Steel: 0.5 },
  Fire: { Fire: 0.5, Water: 0.5, Grass: 2, Ice: 2, Bug: 2, Rock: 0.5, Dragon: 0.5, Steel: 2 },
  Water: { Fire: 2, Water: 0.5, Grass: 0.5, Ground: 2, Rock: 2, Dragon: 0.5 },
  Electric: { Water: 2, Electric: 0.5, Grass: 0.5, Ground: 0, Flying: 2, Dragon: 0.5 },
  Grass: { Fire: 0.5, Water: 2, Grass: 0.5, Poison: 0.5, Ground: 2, Flying: 0.5, Bug: 0.5, Rock: 2, Dragon: 0.5, Steel: 0.5 },
  Ice: { Fire: 0.5, Water: 0.5, Grass: 2, Ice: 0.5, Ground: 2, Flying: 2, Dragon: 2, Steel: 0.5 },
  Fighting: { Normal: 2, Ice: 2, Poison: 0.5, Flying: 0.5, Psychic: 0.5, Bug: 0.5, Rock: 2, Ghost: 0, Dark: 2, Steel: 2, Fairy: 0.5 },
  Poison: { Grass: 2, Poison: 0.5, Ground: 0.5, Rock: 0.5, Ghost: 0.5, Steel: 0, Fairy: 2 },
  Ground: { Fire: 2, Electric: 2, Grass: 0.5, Poison: 2, Flying: 0, Bug: 0.5, Rock: 2, Steel: 2 },
  Flying: { Electric: 0.5, Grass: 2, Fighting: 2, Bug: 2, Rock: 0.5, Steel: 0.5 },
  Psychic: { Fighting: 2, Poison: 2, Psychic: 0.5, Dark: 0, Steel: 0.5 },
  Bug: { Fire: 0.5, Grass: 2, Fighting: 0.5, Poison: 0.5, Flying: 0.5, Psychic: 2, Ghost: 0.5, Dark: 2, Steel: 0.5, Fairy: 0.5 },
  Rock: { Fire: 2, Ice: 2, Fighting: 0.5, Ground: 0.5, Flying: 2, Bug: 2, Steel: 0.5 },
  Ghost: { Normal: 0, Psychic: 2, Ghost: 2, Dark: 0.5 },
  Dragon: { Dragon: 2, Steel: 0.5, Fairy: 0 },
  Dark: { Fighting: 0.5, Psychic: 2, Ghost: 2, Dark: 0.5, Fairy: 0.5 },
  Steel: { Fire: 0.5, Water: 0.5, Electric: 0.5, Ice: 2, Rock: 2, Steel: 0.5, Fairy: 2 },
  Fairy: { Fire: 0.5, Fighting: 2, Poison: 0.5, Dragon: 2, Dark: 2, Steel: 0.5 },
};

/** Compute type chart multiplier for an attack type against defender's types. */
export function getTypeEffectiveness(moveType: string, defenderTypes: string[]): number {
  const row = TYPE_CHART[moveType];
  if (!row) return 1;
  return defenderTypes.reduce((mult, defType) => mult * (row[defType] ?? 1), 1);
}

export interface CombatStatBlock {
  hpStat: number;
  atkStat: number;
  defStat: number;
  spaStat: number;
  spdStat: number;
}

export interface DamageEstimate {
  minPct: number;
  maxPct: number;
  effectiveness: number;
  immuneReason?: string;
}

/**
 * Estimate Lv.50 min (0.85×) and max (1.0×) damage as % of defender max HP,
 * modeling STAB, type chart, spread penalty, weather/terrain, items, status, and abilities.
 */
export function estimateDamagePercent(
  attacker: BattleActor,
  defender: BattleActor,
  move: BattleMove,
  field: BattleFieldState,
  attackerStats: CombatStatBlock,
  defenderStats: CombatStatBlock
): DamageEstimate {
  if (move.category === 'Status' || move.power === null) {
    if (defender.ability === 'Good as Gold' && attacker.side !== defender.side) {
      return {
        minPct: 0,
        maxPct: 0,
        effectiveness: 1,
        immuneReason: `${defender.species}'s Good as Gold blocks all opposing status moves!`,
      };
    }
    return { minPct: 0, maxPct: 0, effectiveness: 1 };
  }

  // Ability immunities
  if (defender.ability === 'Flash Fire' && move.type === 'Fire') {
    return {
      minPct: 0,
      maxPct: 0,
      effectiveness: 0,
      immuneReason: `${defender.species}'s Flash Fire absorbs Fire moves and boosts its Fire attacks by 50%!`,
    };
  }
  if (
    (defender.ability === 'Storm Drain' || defender.ability === 'Water Absorb') &&
    move.type === 'Water'
  ) {
    return {
      minPct: 0,
      maxPct: 0,
      effectiveness: 0,
      immuneReason:
        defender.ability === 'Storm Drain'
          ? `${defender.species}'s Storm Drain absorbs Water moves for +1 SpA!`
          : `${defender.species}'s Water Absorb heals instead of taking Water damage!`,
    };
  }
  if (
    (defender.ability === 'Volt Absorb' || defender.ability === 'Lightning Rod') &&
    move.type === 'Electric'
  ) {
    return {
      minPct: 0,
      maxPct: 0,
      effectiveness: 0,
      immuneReason: `${defender.species}'s ${defender.ability} absorbs Electric moves!`,
    };
  }
  if (defender.ability === 'Levitate' && move.type === 'Ground') {
    return {
      minPct: 0,
      maxPct: 0,
      effectiveness: 0,
      immuneReason: `${defender.species}'s Levitate grants Ground immunity!`,
    };
  }
  if (defender.ability === 'Sap Sipper' && move.type === 'Grass') {
    return {
      minPct: 0,
      maxPct: 0,
      effectiveness: 0,
      immuneReason: `${defender.species}'s Sap Sipper absorbs Grass moves for +1 Attack!`,
    };
  }

  const effectiveness = getTypeEffectiveness(move.type, defender.types);
  if (effectiveness === 0) {
    return {
      minPct: 0,
      maxPct: 0,
      effectiveness: 0,
      immuneReason: `${defender.species} (${defender.types.join('/')}) is immune to ${move.type}-type moves!`,
    };
  }

  let power = move.power;
  if (move.name === 'Facade' && attacker.status) {
    power = 140;
  } else if (move.name === 'Knock Off' && defender.item) {
    power = Math.floor(power * 1.5);
  }

  if (field.terrain === 'Grassy' && move.type === 'Grass') {
    power = Math.floor(power * 1.3);
  } else if (field.terrain === 'Grassy' && (move.name === 'Earthquake' || move.name === 'Bulldoze')) {
    power = Math.floor(power * 0.5);
  } else if (field.terrain === 'Electric' && move.type === 'Electric') {
    power = Math.floor(power * 1.3);
  } else if (field.terrain === 'Psychic' && move.type === 'Psychic') {
    power = Math.floor(power * 1.3);
  }

  const isPhysical = move.category === 'Physical';
  let atk = isPhysical ? attackerStats.atkStat : attackerStats.spaStat;
  let def = isPhysical ? defenderStats.defStat : defenderStats.spdStat;

  const atkStage = isPhysical ? attacker.statBoosts?.Atk ?? 0 : attacker.statBoosts?.SpA ?? 0;
  const defStage = isPhysical ? defender.statBoosts?.Def ?? 0 : defender.statBoosts?.SpD ?? 0;
  atk = Math.floor(atk * getStageMultiplier(atkStage));
  if (attacker.ability !== 'Unaware') {
    def = Math.floor(def * getStageMultiplier(defStage));
  }

  if (isPhysical && attacker.ability === 'Huge Power') {
    atk = Math.floor(atk * 2);
  }
  if (isPhysical && attacker.ability === 'Guts' && attacker.status) {
    atk = Math.floor(atk * 1.5);
  }
  if (move.type === 'Dragon' && attacker.ability === "Dragon's Maw") {
    atk = Math.floor(atk * 1.5);
  }
  if (move.type === 'Electric' && attacker.ability === 'Transistor') {
    atk = Math.floor(atk * 1.3);
  }

  if (isPhysical && attacker.item === 'Choice Band') {
    atk = Math.floor(atk * 1.5);
  } else if (!isPhysical && attacker.item === 'Choice Specs') {
    atk = Math.floor(atk * 1.5);
  } else if (
    attacker.item === 'Soul Dew' &&
    (move.type === 'Dragon' || move.type === 'Psychic')
  ) {
    atk = Math.floor(atk * 1.2);
  }

  if (!isPhysical && defender.item === 'Assault Vest') {
    def = Math.floor(def * 1.5);
  } else if (defender.item === 'Eviolite') {
    def = Math.floor(def * 1.5);
  }

  let baseDamage = Math.floor((Math.floor((22 * power * atk) / Math.max(1, def)) / 50) + 2);

  if (move.target === 'all-foes' || move.target === 'all-adjacent') {
    baseDamage = Math.floor(baseDamage * 0.75);
  }

  if (field.weather === 'Sun') {
    if (move.type === 'Fire') baseDamage = Math.floor(baseDamage * 1.5);
    if (move.type === 'Water') baseDamage = Math.floor(baseDamage * 0.5);
  } else if (field.weather === 'Rain') {
    if (move.type === 'Water') baseDamage = Math.floor(baseDamage * 1.5);
    if (move.type === 'Fire') baseDamage = Math.floor(baseDamage * 0.5);
  }

  if (attacker.types.includes(move.type)) {
    baseDamage = Math.floor(baseDamage * 1.5);
  }

  baseDamage = Math.floor(baseDamage * effectiveness);

  if (field.terrain === 'Misty' && move.type === 'Dragon') {
    baseDamage = Math.floor(baseDamage * 0.5);
  }

  if (isPhysical && attacker.status === 'BRN' && attacker.ability !== 'Guts') {
    baseDamage = Math.floor(baseDamage * 0.5);
  }

  if (attacker.item === 'Life Orb') {
    baseDamage = Math.floor(baseDamage * 1.3);
  }

  const maxDamage = Math.max(1, baseDamage);
  const minDamage = Math.max(1, Math.floor(baseDamage * 0.85));

  return {
    minPct: Math.min(100, Math.round((minDamage / defenderStats.hpStat) * 100)),
    maxPct: Math.min(100, Math.round((maxDamage / defenderStats.hpStat) * 100)),
    effectiveness,
  };
}
