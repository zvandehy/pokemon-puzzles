import { CHAMPIONS_ROSTER, ROSTER_BY_SPECIES, type RosterMon } from '../data/championsRoster';
import {
  estimateDamagePercent,
  getEffectiveSpeed,
  getTypeEffectiveness,
  resolveTurnOrder,
  resolveTurnTiers,
} from './battleEngine';
import { formatDateLabel } from './dailyGenerator';
import type {
  BattleActor,
  BattleDifficulty,
  BattleFieldState,
  BattleMove,
  BattleStatus,
  BestPlayScenario,
  PokemonSlotId,
  TurnOrderScenario,
} from '../types';

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function baseSpeciesFamily(species: string): string {
  return species.startsWith('Mega ') ? species.slice(5) : species;
}

function pickOne<T>(arr: T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)];
}

function shuffleWithRng<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pickDistinctRoster(
  count: number,
  rng: () => number,
  filter?: (mon: RosterMon) => boolean,
  usedFamilies = new Set<string>()
): RosterMon[] {
  const pool = shuffleWithRng(filter ? CHAMPIONS_ROSTER.filter(filter) : CHAMPIONS_ROSTER, rng);
  const chosen: RosterMon[] = [];
  for (const mon of pool) {
    const fam = baseSpeciesFamily(mon.species);
    if (usedFamilies.has(fam)) continue;
    usedFamilies.add(fam);
    chosen.push(mon);
    if (chosen.length === count) break;
  }
  return chosen;
}

function toBattleActor(
  mon: RosterMon,
  slot: PokemonSlotId,
  side: 'ally' | 'foe',
  overrides: Partial<BattleActor> = {}
): BattleActor {
  return {
    slot,
    side,
    species: mon.species,
    types: [...mon.types],
    hpPercent: overrides.hpPercent ?? 100,
    level: 50,
    baseSpeed: mon.baseSpeed,
    speedStat: overrides.speedStat ?? mon.speedStat,
    ability: overrides.ability ?? mon.abilities[0],
    item: overrides.item !== undefined ? overrides.item : mon.commonItems[0],
    status: overrides.status ?? null,
    statBoosts: overrides.statBoosts,
    selectedMove: overrides.selectedMove,
    moves: overrides.moves,
    flags: overrides.flags,
  };
}

function countSpeedReversals(actors: BattleActor[], resolvedSlots: PokemonSlotId[]): number {
  const rawSorted = [...actors]
    .sort((a, b) => b.speedStat - a.speedStat)
    .map((a) => a.slot);
  let diffs = 0;
  for (let i = 0; i < resolvedSlots.length; i++) {
    if (resolvedSlots[i] !== rawSorted[i]) diffs++;
  }
  return diffs;
}

// ============================================================================
// PROCEDURAL TURN ORDER GENERATOR
// ============================================================================

export function generateTurnOrderScenario(
  seedKey: string,
  difficulty: BattleDifficulty,
  title: string
): TurnOrderScenario {
  const baseRng = mulberry32(hashSeed(`turn-order:${difficulty}:${seedKey}`));

  for (let attempt = 0; attempt < 90; attempt++) {
    const rng = attempt === 0 ? baseRng : mulberry32(hashSeed(`turn-order:${difficulty}:${seedKey}:${attempt}`));
    const usedFamilies = new Set<string>();

    const field: BattleFieldState = {
      trickRoom: false,
      weather: null,
      terrain: null,
      allyTailwind: false,
      foeTailwind: false,
    };

    const chosenMods = new Set<string>();
    const actors: BattleActor[] = [];

    // Seed an interesting field effect based on difficulty
    const fieldRoll = rng();
    if (difficulty === 'Easy') {
      if (fieldRoll < 0.32) {
        field.trickRoom = true;
        chosenMods.add('Trick Room');
      } else if (fieldRoll < 0.58) {
        field.terrain = 'Grassy';
        chosenMods.add('Grassy Terrain');
      } else if (fieldRoll < 0.78) {
        field.allyTailwind = true;
        chosenMods.add('Tailwind');
      }
    } else if (difficulty === 'Medium') {
      if (fieldRoll < 0.34) {
        field.trickRoom = true;
        chosenMods.add('Trick Room');
      } else if (fieldRoll < 0.62) {
        field.terrain = 'Grassy';
        chosenMods.add('Grassy Terrain');
      } else if (fieldRoll < 0.84) {
        if (rng() < 0.5) field.allyTailwind = true;
        else field.foeTailwind = true;
        chosenMods.add('Tailwind');
      }
    } else {
      // Hard
      if (fieldRoll < 0.28) {
        field.weather = 'Sun';
        chosenMods.add('Weather Speed');
      } else if (fieldRoll < 0.52) {
        field.trickRoom = true;
        chosenMods.add('Trick Room');
      } else if (fieldRoll < 0.72) {
        field.terrain = 'Grassy';
        chosenMods.add('Grassy Terrain');
      }
    }

    // Dynamic mid-turn Prankster/Gale Wings Tailwind slot for Hard (~65% of Hard boards without active TR/Tailwind)
    const wantDynamicTailwind =
      difficulty === 'Hard' && !field.trickRoom && !field.allyTailwind && rng() < 0.65;

    const fourMons: Array<{ mon: RosterMon; side: 'ally' | 'foe'; slot: PokemonSlotId }> = [];

    if (wantDynamicTailwind) {
      const setterPool = CHAMPIONS_ROSTER.filter(
        (m) =>
          (m.abilities.includes('Prankster') || m.abilities.includes('Gale Wings')) &&
          m.moves.some((mv) => mv.name === 'Tailwind')
      );
      const setter = pickOne(setterPool, rng);
      usedFamilies.add(baseSpeciesFamily(setter.species));
      fourMons.push({ mon: setter, side: 'ally', slot: 'ally-1' });

      // Pick a middling ally partner (105..155 Spe) that overtakes foes after Tailwind doubles it
      const partnerPool = CHAMPIONS_ROSTER.filter(
        (m) =>
          !usedFamilies.has(baseSpeciesFamily(m.species)) &&
          m.speedStat >= 100 &&
          m.speedStat <= 155
      );
      const partner = pickOne(partnerPool, rng);
      usedFamilies.add(baseSpeciesFamily(partner.species));
      fourMons.push({ mon: partner, side: 'ally', slot: 'ally-2' });

      const foes = pickDistinctRoster(
        2,
        rng,
        (m) => m.speedStat >= 158 && m.speedStat <= 220,
        usedFamilies
      );
      if (foes.length < 2) continue;
      fourMons.push({ mon: foes[0], side: 'foe', slot: 'foe-1' });
      fourMons.push({ mon: foes[1], side: 'foe', slot: 'foe-2' });
      chosenMods.add('Dynamic Tailwind');
    } else {
      const picked = pickDistinctRoster(4, rng, undefined, usedFamilies);
      if (picked.length < 4) continue;
      fourMons.push(
        { mon: picked[0], side: 'ally', slot: 'ally-1' },
        { mon: picked[1], side: 'ally', slot: 'ally-2' },
        { mon: picked[2], side: 'foe', slot: 'foe-1' },
        { mon: picked[3], side: 'foe', slot: 'foe-2' }
      );
    }

    // Assign moves + speed/status modifiers scaled to difficulty
    for (let i = 0; i < fourMons.length; i++) {
      const { mon, side, slot } = fourMons[i];
      let ability = mon.abilities[0];
      let item = mon.commonItems[0];
      let status: BattleStatus | null = null;
      let statBoosts: BattleActor['statBoosts'];
      let flags: BattleActor['flags'];
      let selectedMove: BattleMove;

      if (wantDynamicTailwind && i === 0) {
        selectedMove = mon.moves.find((mv) => mv.name === 'Tailwind')!;
        if (mon.abilities.includes('Prankster')) {
          ability = 'Prankster';
          chosenMods.add('Prankster');
        } else {
          ability = 'Gale Wings';
          flags = { fullHp: true };
          chosenMods.add('Gale Wings');
        }
      } else {
        // Choose move avoiding non-sensical duplicates (like Tailwind if already active on same side)
        const legalMoves = mon.moves.filter((mv) => {
          if (mv.name === 'Tailwind' && ((side === 'ally' && field.allyTailwind) || (side === 'foe' && field.foeTailwind))) {
            return false;
          }
          if (mv.name === 'Doodle') return false;
          if (wantDynamicTailwind && mv.name === 'Tailwind') return false;
          return true;
        });

        // Favor signature priority or terrain interactions on Easy/Medium
        const priorityMoves = legalMoves.filter(
          (mv) => mv.priority !== 0 || (mv.name === 'Grassy Glide' && field.terrain === 'Grassy')
        );
        const nonPrioMoves = legalMoves.filter(
          (mv) => mv.priority === 0 && !(mv.name === 'Grassy Glide' && field.terrain === 'Grassy')
        );

        const wantPrio =
          i === 1 && priorityMoves.length > 0 && rng() < 0.7
            ? true
            : difficulty !== 'Easy' && priorityMoves.length > 0 && rng() < 0.35;

        selectedMove =
          wantPrio && priorityMoves.length > 0
            ? pickOne(priorityMoves, rng)
            : nonPrioMoves.length > 0
              ? pickOne(nonPrioMoves, rng)
              : pickOne(legalMoves, rng);

        if (selectedMove.priority !== 0) chosenMods.add('Priority Brackets');
        if (selectedMove.name === 'Grassy Glide' && field.terrain === 'Grassy') {
          chosenMods.add('Grassy Glide');
        }
        if (ability === 'Prankster' && selectedMove.category === 'Status') {
          chosenMods.add('Prankster');
        }
        if (ability === 'Gale Wings' && selectedMove.type === 'Flying') {
          flags = { fullHp: true };
          chosenMods.add('Gale Wings');
        }
      }

      // Extra modifiers on Medium / Hard
      if (difficulty !== 'Easy' && !(wantDynamicTailwind && i === 0)) {
        const modRoll = rng();
        if (item === 'Choice Scarf' || (modRoll < 0.16 && selectedMove.category !== 'Status' && !item.endsWith('ite'))) {
          item = 'Choice Scarf';
          chosenMods.add('Choice Scarf');
        } else if (field.trickRoom && mon.speedStat >= 85 && mon.speedStat <= 150 && modRoll < 0.45 && !item.endsWith('ite')) {
          item = 'Iron Ball';
          chosenMods.add('Iron Ball');
        } else if (mon.abilities.includes('Unburden') && rng() < 0.55) {
          ability = 'Unburden';
          item = field.terrain === 'Grassy' ? '(Consumed Grassy Seed)' : '(Consumed Focus Sash)';
          flags = { ...flags, unburdenActive: true };
          chosenMods.add('Unburden');
        } else if (modRoll > 0.72 && modRoll <= 0.85) {
          status = 'PAR';
          chosenMods.add('Paralysis');
        } else if (modRoll > 0.85) {
          const st = rng() < 0.5 ? -1 : 1;
          statBoosts = { Spe: st };
          chosenMods.add('Speed Stages');
        }
      }

      if (mon.species === 'Ursaluna') {
        status = 'BRN';
      }
      if (field.weather === 'Sun' && mon.species === 'Venusaur') {
        chosenMods.add('Chlorophyll');
      }

      actors.push(
        toBattleActor(mon, slot, side, {
          ability,
          item,
          status,
          statBoosts,
          flags,
          selectedMove,
        })
      );
    }

    const steps = resolveTurnOrder(actors, field);
    if (steps.length !== 4) continue;

    // Require zero Speed ties within the same priority bracket
    let hasTie = false;
    for (let i = 1; i < steps.length; i++) {
      if (
        steps[i].effectivePriority === steps[i - 1].effectivePriority &&
        steps[i].effectiveSpeed === steps[i - 1].effectiveSpeed
      ) {
        hasTie = true;
        break;
      }
    }
    if (hasTie) continue;

    // Also check Option D+C tier grouping when foe speeds are hidden
    const hiddenTiers = resolveTurnTiers(actors, field, false);
    if (hiddenTiers.length < 2) continue;
    if (difficulty === 'Easy' && hiddenTiers.some((t) => t.entries.length > 2)) continue;

    // Also avoid ties on dynamic intermediate snapshots
    const resolvedOrder = steps.map((s) => s.slot);
    const reversals = countSpeedReversals(actors, resolvedOrder);
    const minReversals = difficulty === 'Easy' ? 1 : 2;
    if (reversals < minReversals) continue;

    // On Hard ensure >= 2 distinct modifiers in play
    if (difficulty === 'Hard' && chosenMods.size < 2) continue;

    // Ensure readable takeaway summarizing the resolved order
    const summarySteps = steps
      .map((s) => `#${s.orderIndex} ${s.species} (${s.moveName}, Prio ${s.effectivePriority > 0 ? `+${s.effectivePriority}` : s.effectivePriority}, Spe ${s.effectiveSpeed})`)
      .join(' → ');

    const hpModSummary = actors
      .map((a) => {
        const eff = getEffectiveSpeed(a, field);
        return `${a.species}: ${eff.reasons[eff.reasons.length - 1]}`;
      })
      .join(' · ');

    const hasHiddenOverlap = hiddenTiers.some((t) => t.isOverlappingTier);

    return {
      id: `gen-to-${difficulty.toLowerCase().replace(/\s+/g, '')}-${seedKey}`,
      title,
      mode: 'turn-order',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: Array.from(chosenMods).slice(0, 4),
      objective:
        'Order all 4 Pokémon into Turn Tiers. Opponents’ exact Speeds are hidden—if two Pokémon in the same priority bracket have overlapping Speed ranges, merge them into the same Tier!',
      setupSummary:
        'Your team’s exact Speeds are visible; opponents show Spe ??? (use Reveal Opponent Speeds to inspect exact numbers). Factor in base Speed tiers, priority, field state, items, and status.',
      hint: hasHiddenOverlap
        ? `At least two Pokémon share overlapping Lv.50 Speed ranges in the same priority bracket—merge them with ⇔ Tie unless modifiers separate them!`
        : steps[0].effectivePriority !== 0
          ? `Highest effective priority acts first (${steps[0].species} is at ${
              steps[0].effectivePriority > 0 ? `+${steps[0].effectivePriority}` : steps[0].effectivePriority
            }). ${field.trickRoom ? 'Inside each priority bracket, Trick Room lets LOWER Speed act first.' : ''}`
          : field.trickRoom
            ? 'Trick Room reverses Speed order inside each priority bracket (slower moves first).'
            : 'Multiply base Speed tiers by Weather/Unburden, Tailwind (2×), Choice Scarf (1.5×), and Iron Ball / Paralysis (0.5×).',
      field,
      actors,
      takeaway: `Exact resolution: ${summarySteps}. (${hpModSummary})`,
    };
  }

  // Deterministic rock-solid fallback
  return generateTurnOrderScenario('2026-12-13', 'Easy', title);
}

// ============================================================================
// PROCEDURAL FIND THE PLAY GENERATOR (7 PARAMETRIC TACTICAL ARCHETYPES)
// ============================================================================

type TacticalArchetype =
  | 'partner-eq-protect'
  | 'ability-immunity-trap'
  | 'terrain-weather-calc'
  | 'prankster-dark-trap'
  | 'good-as-gold-trap'
  | 'priority-denial-trap'
  | 'covert-cloak-tr-stop'
  | 'setup-shutdown'
  | 'dual-helping-hand-ko'
  | 'dual-eq-protect'
  | 'dual-double-target-tr'
  | 'dual-tailwind-sweep'
  | 'dual-commander-haze'
  | 'dual-doodle-gigas';

function pickWeightedArchetype(difficulty: BattleDifficulty, rng: () => number): TacticalArchetype {
  const pools: Record<BattleDifficulty, TacticalArchetype[]> = {
    Easy: [
      'partner-eq-protect',
      'ability-immunity-trap',
      'terrain-weather-calc',
      'prankster-dark-trap',
      'good-as-gold-trap',
      'priority-denial-trap',
    ],
    Medium: [
      'dual-helping-hand-ko',
      'dual-eq-protect',
      'dual-double-target-tr',
      'dual-tailwind-sweep',
    ],
    Hard: [
      'dual-commander-haze',
      'dual-doodle-gigas',
      'dual-helping-hand-ko',
      'dual-double-target-tr',
      'dual-eq-protect',
      'dual-tailwind-sweep',
    ],
  };
  return pickOne(pools[difficulty], rng);
}

function buildBestPlayScenarioFromArchetype(
  archetype: TacticalArchetype,
  seedKey: string,
  difficulty: BattleDifficulty,
  title: string,
  rng: () => number
): BestPlayScenario | null {
  const usedFamilies = new Set<string>();

  // -------------------------------------------------------------------------
  // ARCHETYPE 0 (EASY PARTNER-AWARE): PARTNER LOCKS EARTHQUAKE — PROTECT!
  // -------------------------------------------------------------------------
  if (archetype === 'partner-eq-protect') {
    const eqPartner = ROSTER_BY_SPECIES.get(rng() < 0.5 ? 'Ursaluna' : 'Garchomp')!;
    usedFamilies.add(baseSpeciesFamily(eqPartner.species));
    const fragileAllies = ['Sneasler', 'Regieleki', 'Mega Heatran', 'Gholdengo', 'Zangoose']
      .map((s) => ROSTER_BY_SPECIES.get(s)!)
      .filter(
        (m) =>
          !usedFamilies.has(baseSpeciesFamily(m.species)) &&
          m.moves.some((mv) => mv.id === 'protect') &&
          !m.types.includes('Flying') &&
          !m.abilities.includes('Levitate')
      );
    if (fragileAllies.length === 0) return null;
    const allyMain = pickOne(fragileAllies, rng);
    usedFamilies.add(baseSpeciesFamily(allyMain.species));
    const [foe1, foe2] = pickDistinctRoster(
      2,
      rng,
      (m) => getTypeEffectiveness('Ground', m.types) >= 2 && !m.abilities.includes('Levitate'),
      usedFamilies
    );
    if (!foe1 || !foe2) return null;

    const ally1Actor = toBattleActor(allyMain, 'ally-1', 'ally', { hpPercent: 32 });
    const ally2Actor = toBattleActor(eqPartner, 'ally-2', 'ally', {
      status: eqPartner.species === 'Ursaluna' ? 'BRN' : null,
      hpPercent: 100,
    });
    const eqMove = eqPartner.moves.find((mv) => mv.id === 'earthquake')!;
    const tempFoe1 = toBattleActor(foe1, 'foe-1', 'foe');
    const tempFoe2 = toBattleActor(foe2, 'foe-2', 'foe');
    const eq1 = estimateDamagePercent(ally2Actor, tempFoe1, eqMove, {}, eqPartner, foe1);
    const eq2 = estimateDamagePercent(ally2Actor, tempFoe2, eqMove, {}, eqPartner, foe2);
    if (eq1.immuneReason || eq2.immuneReason || eq1.minPct < 30 || eq2.minPct < 30) {
      return null;
    }
    const hp1 = Math.min(60, eq1.minPct);
    const hp2 = Math.min(60, eq2.minPct);
    const foe1Actor = toBattleActor(foe1, 'foe-1', 'foe', { hpPercent: hp1 });
    const foe2Actor = toBattleActor(foe2, 'foe-2', 'foe', { hpPercent: hp2 });

    const trapFeedback: Record<string, string> = {};
    for (const mv of allyMain.moves) {
      if (mv.id !== 'protect') {
        trapFeedback[mv.id] =
          `${eqPartner.species}'s spread Earthquake hits ALL adjacent Pokémon—clicking ${mv.name} leaves ${allyMain.species} (32% HP) wide open to get KO'd by your own partner!`;
      }
    }

    return {
      id: `gen-bp-peq-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'single',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Friendly Fire', 'Earthquake', 'Protect'],
      objective: `Your partner ${eqPartner.species} is locked into Earthquake! Pick ${allyMain.species}'s move to clean up the board AND keep ${allyMain.species} (32% HP) alive.`,
      setupSummary: `Both opponents (${foe1.species} at ${hp1}% HP & ${foe2.species} at ${hp2}% HP) are vulnerable to Earthquake, while ${allyMain.species} sits grounded at 32% HP.`,
      hint: `Earthquake damages your own grounded partner too! Keep ${allyMain.species} safe while ${eqPartner.species} sweeps.`,
      field: {},
      controlledSlot: 'ally-1',
      allyPartnerAction: `${eqPartner.species} is locked into Earthquake (hits all adjacent Pokémon!).`,
      actors: [ally1Actor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: 'protect' }],
      trapFeedback,
      winningBreakdown: [
        `${allyMain.species} clicks +4 Protect, shielding itself completely from ${eqPartner.species}'s Earthquake.`,
        `${eqPartner.species} sweeps both Ground-weak foes with zero friendly-fire losses!`,
      ],
      takeaway:
        'In Doubles, spread moves like Earthquake and Surf hit your own teammate too—pair them with Protect, Flying-types, or Levitate partners.',
    };
  }

  // -------------------------------------------------------------------------
  // DUAL ARCHETYPE 1: HELPING HAND + KO ROLL
  // -------------------------------------------------------------------------
  if (archetype === 'dual-helping-hand-ko') {
    const supporter = ROSTER_BY_SPECIES.get(rng() < 0.5 ? 'Farigiraf' : 'Indeedee-F')!;
    usedFamilies.add(baseSpeciesFamily(supporter.species));
    const sweeper = ROSTER_BY_SPECIES.get(
      pickOne(['Regidrago', 'Heatran', 'Gholdengo', 'Mega Latios'], rng)
    )!;
    usedFamilies.add(baseSpeciesFamily(sweeper.species));

    const foeCandidates = shuffleWithRng(CHAMPIONS_ROSTER, rng).filter((f) => {
      if (usedFamilies.has(baseSpeciesFamily(f.species))) return false;
      const sweeperActor = toBattleActor(sweeper, 'ally-2', 'ally', { item: 'Life Orb' });
      const foeActor = toBattleActor(f, 'foe-1', 'foe');
      const strongMove = sweeper.moves
        .filter((mv) => mv.target === 'single-foe' && mv.category !== 'Status')
        .map((mv) => ({ mv, d: estimateDamagePercent(sweeperActor, foeActor, mv, {}, sweeper, f) }))
        .sort((a, b) => b.d.minPct - a.d.minPct)[0];
      if (!strongMove || strongMove.d.immuneReason) return false;
      const boostedMin = Math.floor(strongMove.d.minPct * 1.5);
      return strongMove.d.maxPct <= 78 && boostedMin > strongMove.d.maxPct + 12;
    });
    if (foeCandidates.length === 0) return null;
    const foeMain = foeCandidates[0];
    usedFamilies.add(baseSpeciesFamily(foeMain.species));
    const [foePartner] = pickDistinctRoster(1, rng, undefined, usedFamilies);
    if (!foePartner) return null;

    const ally1Actor = toBattleActor(supporter, 'ally-1', 'ally');
    const ally2Actor = toBattleActor(sweeper, 'ally-2', 'ally', { item: 'Life Orb' });
    const tempFoe1 = toBattleActor(foeMain, 'foe-1', 'foe');
    const scored = sweeper.moves
      .filter((mv) => mv.category !== 'Status' && mv.target === 'single-foe')
      .map((mv) => ({ mv, d: estimateDamagePercent(ally2Actor, tempFoe1, mv, {}, sweeper, foeMain) }))
      .sort((a, b) => b.d.minPct - a.d.minPct);
    const best = scored[0];
    const soloMax = best.d.maxPct;
    const hhMin = Math.min(100, Math.floor(best.d.minPct * 1.5));
    const hpPct = Math.min(96, Math.floor((soloMax + hhMin) / 2));

    const foe1Actor = toBattleActor(foeMain, 'foe-1', 'foe', { hpPercent: hpPct });
    const foe2Actor = toBattleActor(foePartner, 'foe-2', 'foe', { hpPercent: 100 });

    const trapFeedback: Record<string, string> = {
      [`a2:${best.mv.id}@foe-2`]: `${foePartner.species} is full HP—focus ${hpPct}% HP ${foeMain.species} for the guaranteed KO!`,
    };
    for (const mv of supporter.moves) {
      if (mv.id !== 'helping-hand') {
        const suppDmg = estimateDamagePercent(ally1Actor, foe1Actor, mv, {}, supporter, foeMain);
        trapFeedback[`a1:${mv.id}`] =
          `${supporter.species}'s ${mv.name} (${suppDmg.minPct}–${suppDmg.maxPct}%) leaves ${sweeper.species} unboosted so ${best.mv.name} caps at ${soloMax}% against ${hpPct}% HP ${foeMain.species}!`;
      }
    }
    for (const mv of sweeper.moves) {
      if (mv.id !== best.mv.id) {
        trapFeedback[`a2:${mv.id}`] =
          `${sweeper.species} needs ${best.mv.name} (${best.d.minPct}–${best.d.maxPct}% unboosted, ${hhMin}%+ with Helping Hand) to KO ${hpPct}% HP ${foeMain.species}!`;
      }
    }

    return {
      id: `gen-bp-dual-hh-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'dual',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Helping Hand', '1.5× Damage Roll', 'Dual Command'],
      objective: `Command BOTH ${supporter.species} and ${sweeper.species} to guarantee an immediate OHKO on ${foeMain.species} (${hpPct}% HP) this turn.`,
      setupSummary: `${sweeper.species}'s strongest solo attack caps around ${soloMax}% against ${hpPct}% HP ${foeMain.species}. Coordinate both allies cleanly!`,
      hint: `Boost ${sweeper.species}'s damage by 50% at +5 priority with ${supporter.species} so your strongest single-target strike clears ${hpPct}% HP!`,
      field: {},
      controlledSlot: 'ally-1',
      actors: [ally1Actor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: 'helping-hand', targetSlot: 'ally-2' }],
      validTurnSolutions: [
        {
          ally1: { moveId: 'helping-hand', targetSlot: 'ally-2' },
          ally2: { moveId: best.mv.id, targetSlot: 'foe-1' },
        },
      ],
      trapFeedback,
      winningBreakdown: [
        `${supporter.species} triggers +5 Helping Hand onto ${sweeper.species}, multiplying its base power by 1.5×.`,
        `${sweeper.species} launches boosted ${best.mv.name} into ${foeMain.species} (${hpPct}% HP), jumping from max ${soloMax}% to ${hhMin}%+ for a clean KO!`,
      ],
      takeaway:
        'Helping Hand (+5 priority, 1.5× power) turns near-miss damage rolls into guaranteed KOs—plus it cannot be blocked by Taunt or redirected by Follow Me.',
    };
  }

  // -------------------------------------------------------------------------
  // DUAL ARCHETYPE 2: EARTHQUAKE + PROTECT FRIENDLY-FIRE COMBO
  // -------------------------------------------------------------------------
  if (archetype === 'dual-eq-protect') {
    const eqMon = ROSTER_BY_SPECIES.get(rng() < 0.5 ? 'Ursaluna' : 'Garchomp')!;
    usedFamilies.add(baseSpeciesFamily(eqMon.species));
    const fragileAllies = ['Mega Heatran', 'Gholdengo', 'Sneasler', 'Zangoose', 'Regieleki']
      .map((s) => ROSTER_BY_SPECIES.get(s)!)
      .filter(
        (m) =>
          !usedFamilies.has(baseSpeciesFamily(m.species)) &&
          m.moves.some((mv) => mv.id === 'protect') &&
          !m.types.includes('Flying') &&
          !m.abilities.includes('Levitate')
      );
    if (fragileAllies.length === 0) return null;
    const allyPartner = pickOne(fragileAllies, rng);
    usedFamilies.add(baseSpeciesFamily(allyPartner.species));
    const [foe1, foe2] = pickDistinctRoster(
      2,
      rng,
      (m) => getTypeEffectiveness('Ground', m.types) >= 2 && !m.abilities.includes('Levitate'),
      usedFamilies
    );
    if (!foe1 || !foe2) return null;

    const ally1Actor = toBattleActor(eqMon, 'ally-1', 'ally', {
      status: eqMon.species === 'Ursaluna' ? 'BRN' : null,
      hpPercent: 100,
    });
    const ally2Actor = toBattleActor(allyPartner, 'ally-2', 'ally', { hpPercent: 30 });
    const tempFoe1 = toBattleActor(foe1, 'foe-1', 'foe');
    const tempFoe2 = toBattleActor(foe2, 'foe-2', 'foe');
    const eqMove = eqMon.moves.find((mv) => mv.id === 'earthquake')!;
    const eq1 = estimateDamagePercent(ally1Actor, tempFoe1, eqMove, {}, eqMon, foe1);
    const eq2 = estimateDamagePercent(ally1Actor, tempFoe2, eqMove, {}, eqMon, foe2);
    if (eq1.immuneReason || eq2.immuneReason || eq1.minPct < 25 || eq2.minPct < 25) {
      return null;
    }
    const hp1 = Math.max(25, Math.min(75, eq1.minPct));
    const hp2 = Math.max(25, Math.min(75, eq2.minPct));

    const foe1Actor = toBattleActor(foe1, 'foe-1', 'foe', { hpPercent: hp1 });
    const foe2Actor = toBattleActor(foe2, 'foe-2', 'foe', { hpPercent: hp2 });

    const trapFeedback: Record<string, string> = {};
    for (const mv of eqMon.moves) {
      if (mv.id !== 'earthquake') {
        trapFeedback[`a1:${mv.id}`] =
          `${mv.name} only hits one Pokémon (or stalls), leaving the other opponent alive—use spread Earthquake while your partner shields itself!`;
      }
    }
    for (const mv of allyPartner.moves) {
      if (mv.id !== 'protect') {
        trapFeedback[`a2:${mv.id}`] =
          `${eqMon.species}'s Earthquake hits ALL adjacent grounded slots—without +4 Protect, ${allyPartner.species} (30% HP) gets KO'd by your own Earthquake!`;
      }
    }

    return {
      id: `gen-bp-dual-eq-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'dual',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Earthquake', 'Protect', 'Spread Synergy'],
      objective: `Command BOTH ${eqMon.species} and ${allyPartner.species} to double-KO ${foe1.species} (${hp1}% HP) & ${foe2.species} (${hp2}% HP) with zero ally losses.`,
      setupSummary: `Both foes are weak to Ground, while grounded ${allyPartner.species} sits at only 30% HP!`,
      hint: `Sweep both foes at once with ${eqMon.species}, and shield fragile grounded ${allyPartner.species} with Protect!`,
      field: {},
      controlledSlot: 'ally-1',
      actors: [ally1Actor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: 'earthquake' }],
      validTurnSolutions: [
        {
          ally1: { moveId: 'earthquake' },
          ally2: { moveId: 'protect' },
        },
      ],
      trapFeedback,
      winningBreakdown: [
        `${allyPartner.species} uses +4 Protect to become untouchable against ${eqMon.species}'s spread Ground hit.`,
        `${eqMon.species} sweeps both ${foe1.species} (${eq1.minPct}–${eq1.maxPct}%) and ${foe2.species} (${eq2.minPct}–${eq2.maxPct}%) in one clean turn!`,
      ],
      takeaway:
        'Earthquake + Protect is a foundational VGC Doubles pairing: clear both opposing slots safely without sacrificing your grounded teammate.',
    };
  }

  // -------------------------------------------------------------------------
  // DUAL ARCHETYPE 3: DOUBLE-TARGET TRICK ROOM SETTER
  // -------------------------------------------------------------------------
  if (archetype === 'dual-double-target-tr') {
    const setter = ROSTER_BY_SPECIES.get(rng() < 0.5 ? 'Farigiraf' : 'Porygon2')!;
    usedFamilies.add(setter.species);
    const ally1Mon = ROSTER_BY_SPECIES.get(pickOne(['Rillaboom', 'Incineroar'], rng))!;
    usedFamilies.add(ally1Mon.species);
    const ally2Mon = ROSTER_BY_SPECIES.get(pickOne(['Gholdengo', 'Heatran', 'Sneasler'], rng))!;
    usedFamilies.add(ally2Mon.species);
    const [foePartner] = pickDistinctRoster(1, rng, (m) => m.speedStat <= 80, usedFamilies);
    if (!foePartner) return null;

    const ally1Actor = toBattleActor(ally1Mon, 'ally-1', 'ally');
    const ally2Actor = toBattleActor(ally2Mon, 'ally-2', 'ally', { item: 'Life Orb' });
    const tempSetter = toBattleActor(setter, 'foe-1', 'foe', {
      item: 'Covert Cloak',
      ability: setter.species === 'Farigiraf' ? 'Cud Chew' : 'Download',
    });

    const m1 = ally1Mon.moves
      .filter((mv) => mv.target === 'single-foe' && mv.category !== 'Status' && mv.id !== 'fake-out')
      .map((mv) => ({ mv, d: estimateDamagePercent(ally1Actor, tempSetter, mv, {}, ally1Mon, setter) }))
      .sort((a, b) => b.d.minPct - a.d.minPct)[0];
    const m2 = ally2Mon.moves
      .filter((mv) => mv.target === 'single-foe' && mv.category !== 'Status')
      .map((mv) => ({ mv, d: estimateDamagePercent(ally2Actor, tempSetter, mv, {}, ally2Mon, setter) }))
      .sort((a, b) => b.d.minPct - a.d.minPct)[0];

    if (!m1 || !m2 || m1.d.immuneReason || m2.d.immuneReason) return null;
    const soloMax = Math.max(m1.d.maxPct, m2.d.maxPct);
    const comboMin = m1.d.minPct + m2.d.minPct;
    if (comboMin <= soloMax + 10) return null;
    const hpPct = Math.min(95, Math.floor((soloMax + comboMin) / 2));

    const foe1Actor = toBattleActor(setter, 'foe-1', 'foe', {
      item: 'Covert Cloak',
      ability: setter.species === 'Farigiraf' ? 'Cud Chew' : 'Download',
      hpPercent: hpPct,
    });
    const foe2Actor = toBattleActor(foePartner, 'foe-2', 'foe', { hpPercent: 100 });

    const trapFeedback: Record<string, string> = {
      'a1:fake-out': `${setter.species} holds Covert Cloak—Fake Out will NOT flinch it, so Trick Room goes up at -7!`,
      [`a1:${m1.mv.id}@foe-2`]: `Splitting damage leaves ${setter.species} (${hpPct}% HP) alive because ${ally2Mon.species} alone caps at ${m2.d.maxPct}%!`,
      [`a2:${m2.mv.id}@foe-2`]: `Splitting targets lets ${setter.species} survive ${ally1Mon.species}'s solo ${m1.mv.name} (${m1.d.maxPct}%) and set Trick Room!`,
    };

    return {
      id: `gen-bp-dual-tr-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'dual',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Double-Target', 'Covert Cloak', 'Trick Room Stop'],
      objective: `Prevent ${setter.species} (${hpPct}% HP) from setting Trick Room before -7 priority using BOTH ${ally1Mon.species} and ${ally2Mon.species}!`,
      setupSummary: `Either ally alone caps under ${soloMax}% against bulky ${setter.species}, and its Covert Cloak ignores Fake Out!`,
      hint: `Focus BOTH ${ally1Mon.species} (${m1.mv.name}) and ${ally2Mon.species} (${m2.mv.name}) into ${setter.species} to combine ${m1.d.minPct}% + ${m2.d.minPct}% damage!`,
      field: {},
      controlledSlot: 'ally-1',
      actors: [ally1Actor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: m1.mv.id, targetSlot: 'foe-1' }],
      validTurnSolutions: [
        {
          ally1: { moveId: m1.mv.id, targetSlot: 'foe-1' },
          ally2: { moveId: m2.mv.id, targetSlot: 'foe-1' },
        },
      ],
      trapFeedback,
      winningBreakdown: [
        `Covert Cloak blocks Fake Out flinches cleanly, and neither ally alone reaches ${hpPct}% HP.`,
        `Double-targeting ${setter.species} combines ${m1.mv.name} (${m1.d.minPct}–${m1.d.maxPct}%) + ${m2.mv.name} (${m2.d.minPct}–${m2.d.maxPct}%) to KO before -7 Trick Room!`,
      ],
      takeaway:
        'When a Trick Room setter wears Covert Cloak, double-targeting with both allies turns two ~45–60% hits into a clean turn-1 KO.',
    };
  }

  // -------------------------------------------------------------------------
  // DUAL ARCHETYPE 4: PRANKSTER TAILWIND + SPREAD SWEEP
  // -------------------------------------------------------------------------
  if (archetype === 'dual-tailwind-sweep') {
    const setter = ROSTER_BY_SPECIES.get(rng() < 0.5 ? 'Whimsicott' : 'Murkrow')!;
    usedFamilies.add(setter.species);
    const sweeper = ROSTER_BY_SPECIES.get(rng() < 0.5 ? 'Regidrago' : 'Heatran')!;
    usedFamilies.add(sweeper.species);
    const [foe1, foe2] = pickDistinctRoster(
      2,
      rng,
      (m) => m.speedStat >= 165 && m.speedStat <= 210 && !m.abilities.includes('Flash Fire'),
      usedFamilies
    );
    if (!foe1 || !foe2) return null;

    const ally1Actor = toBattleActor(setter, 'ally-1', 'ally', { ability: 'Prankster' });
    const ally2Actor = toBattleActor(sweeper, 'ally-2', 'ally', { item: 'Choice Specs' });
    const spreadMove = sweeper.moves.find((mv) => mv.target === 'all-foes')!;
    const s1 = estimateDamagePercent(ally2Actor, toBattleActor(foe1, 'foe-1', 'foe'), spreadMove, {}, sweeper, foe1);
    const s2 = estimateDamagePercent(ally2Actor, toBattleActor(foe2, 'foe-2', 'foe'), spreadMove, {}, sweeper, foe2);
    if (s1.immuneReason || s2.immuneReason || s1.minPct < 35 || s2.minPct < 35) {
      return null;
    }
    const hp1 = Math.max(35, Math.min(82, s1.minPct));
    const hp2 = Math.max(35, Math.min(82, s2.minPct));

    const foe1Actor = toBattleActor(foe1, 'foe-1', 'foe', { hpPercent: hp1 });
    const foe2Actor = toBattleActor(foe2, 'foe-2', 'foe', { hpPercent: hp2 });

    const trapFeedback: Record<string, string> = {};
    for (const mv of setter.moves) {
      if (mv.id !== 'tailwind') {
        trapFeedback[`a1:${mv.id}`] =
          `Without Tailwind doubling ${sweeper.species}'s Speed (${sweeper.speedStat} → ${sweeper.speedStat * 2}), faster ${foe1.species} (${foe1.speedStat}) & ${foe2.species} (${foe2.speedStat}) move first!`;
      }
    }
    for (const mv of sweeper.moves) {
      if (mv.id !== spreadMove.id) {
        trapFeedback[`a2:${mv.id}`] =
          `Under Prankster Tailwind, ${sweeper.species} moves before both foes—use spread ${spreadMove.name} to clean up BOTH slots instead of leaving one standing!`;
      }
    }

    return {
      id: `gen-bp-dual-tw-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'dual',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Dynamic Tailwind', 'Spread Sweeping', 'Dual Command'],
      objective: `Both opponents naturally outspeed ${sweeper.species}! Coordinate ${setter.species} and ${sweeper.species} to sweep BOTH foes before either moves.`,
      setupSummary: `${foe1.species} (${hp1}% HP) and ${foe2.species} (${hp2}% HP) both outpace ${sweeper.species} at turn start.`,
      hint: `Gen 8+ Tailwind doubles your partner's Speed on the EXACT SAME turn when set at +1 Prankster priority!`,
      field: {},
      controlledSlot: 'ally-1',
      actors: [ally1Actor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: 'tailwind' }],
      validTurnSolutions: [
        {
          ally1: { moveId: 'tailwind' },
          ally2: { moveId: spreadMove.id },
        },
      ],
      trapFeedback,
      winningBreakdown: [
        `${setter.species} clicks Prankster Tailwind (+1), doubling ${sweeper.species}'s Speed (${sweeper.speedStat} → ${sweeper.speedStat * 2}) immediately mid-turn.`,
        `${sweeper.species} overtakes both foes and fires Choice Specs ${spreadMove.name} to KO both ${foe1.species} and ${foe2.species} cleanly!`,
      ],
      takeaway:
        'Dynamic Tailwind lets slower spread attackers sweep faster leads on the very turn Tailwind is clicked.',
    };
  }

  // -------------------------------------------------------------------------
  // DUAL ARCHETYPE 5 (HARD): HAZE + HEAVY ATTACK VS COMMANDER DONDOZO
  // -------------------------------------------------------------------------
  if (archetype === 'dual-commander-haze') {
    const murkrow = ROSTER_BY_SPECIES.get('Murkrow')!;
    const regidrago = ROSTER_BY_SPECIES.get('Regidrago')!;
    const dondozo = ROSTER_BY_SPECIES.get('Dondozo')!;
    const tatsugiri = ROSTER_BY_SPECIES.get('Tatsugiri')!;
    return {
      id: `gen-bp-dual-haze-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'dual',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Commander', 'Haze', 'Dual Synergy'],
      objective: `Neutralize +2 omni-boosted Dondozo AND fire maximum Dragon damage onto it this turn!`,
      setupSummary: `Tatsugiri is inside Dondozo (+2 Atk/Def/SpA/SpD/Spe). Coordinate Murkrow and Regidrago together.`,
      hint: `Murkrow clears all boosts at +1 priority BEFORE Regidrago attacks—so Regidrago shouldn't waste a turn Protecting!`,
      field: {},
      controlledSlot: 'ally-1',
      actors: [
        toBattleActor(murkrow, 'ally-1', 'ally'),
        toBattleActor(regidrago, 'ally-2', 'ally', { item: 'Choice Specs' }),
        toBattleActor(dondozo, 'foe-1', 'foe', {
          statBoosts: { Atk: 2, Def: 2, SpA: 2, SpD: 2, Spe: 2 },
          flags: { commanderActive: true },
        }),
        toBattleActor(tatsugiri, 'foe-2', 'foe', {
          ability: 'Commander',
          flags: { commanderActive: true },
        }),
      ],
      validSolutions: [{ moveId: 'haze' }],
      validTurnSolutions: [
        { ally1: { moveId: 'haze' }, ally2: { moveId: 'draco-meteor', targetSlot: 'foe-1' } },
        { ally1: { moveId: 'haze' }, ally2: { moveId: 'dragon-energy' } },
      ],
      trapFeedback: {
        'a1:tailwind': `Tailwind leaves Dondozo at +2 Defense, +2 SpD, and +2 Attack—Regidrago fails to break it!`,
        'a1:foul-play': `Dondozo's +2 Defense cancels Foul Play's +2 Attack bonus (and Tatsugiri is untargetable)!`,
        'a1:quash': `Moving last still leaves Dondozo at +2 omni-boosts!`,
        'a2:protect': `Once +1 Prankster Haze erases all +2 boosts, Regidrago (145 Spe) outspeeds Dondozo (87 Spe)—attack for massive damage instead of Protecting!`,
        'a2:earth-power': `Use boosted Dragon's Maw STAB (Draco Meteor or Dragon Energy), not Ground coverage!`,
        'a2:draco-meteor@foe-2': `Tatsugiri is protected inside Dondozo via Commander—target Dondozo!`,
      },
      winningBreakdown: [
        `Murkrow triggers +1 Prankster Haze, wiping Dondozo's +2 Attack, Defense, SpA, SpD, and Speed back to 0.`,
        `Choice Specs Regidrago outspeeds unboosted Dondozo (145 vs 87) and shreds it immediately with Dragon's Maw STAB!`,
      ],
      takeaway:
        'Pairing +1 Prankster Haze with an immediate nuke punishes Commander Dondozo completely since Tatsugiri remains trapped inside.',
    };
  }

  // -------------------------------------------------------------------------
  // DUAL ARCHETYPE 6 (HARD): GRAFAIAI DOODLE + REGIGIGAS DOUBLE-EDGE
  // -------------------------------------------------------------------------
  if (archetype === 'dual-doodle-gigas') {
    const grafaiai = ROSTER_BY_SPECIES.get('Grafaiai')!;
    const regigigas = ROSTER_BY_SPECIES.get('Regigigas')!;
    const azumarill = ROSTER_BY_SPECIES.get('Azumarill')!;
    const foe1 = ROSTER_BY_SPECIES.get('Regidrago')!;
    return {
      id: `gen-bp-dual-doodle-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'dual',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Doodle', 'Slow Start', 'Huge Power'],
      objective: `Unlock Regigigas from Slow Start AND pick the strongest immediate attack with both allies!`,
      setupSummary: `Grafaiai stands beside Slow Start Regigigas against Regidrago (100% HP) and Azumarill (100% HP).`,
      hint: `Grafaiai's Prankster (+1) move changes Regigigas's ability BEFORE Regigigas attacks—target Azumarill's Huge Power and smash Regidrago!`,
      field: {},
      controlledSlot: 'ally-1',
      actors: [
        toBattleActor(grafaiai, 'ally-1', 'ally'),
        toBattleActor(regigigas, 'ally-2', 'ally'),
        toBattleActor(foe1, 'foe-1', 'foe'),
        toBattleActor(azumarill, 'foe-2', 'foe', { ability: 'Huge Power' }),
      ],
      validSolutions: [{ moveId: 'doodle', targetSlot: 'foe-2' }],
      validTurnSolutions: [
        {
          ally1: { moveId: 'doodle', targetSlot: 'foe-2' },
          ally2: { moveId: 'double-edge', targetSlot: 'foe-1' },
        },
        {
          ally1: { moveId: 'doodle', targetSlot: 'foe-2' },
          ally2: { moveId: 'double-edge', targetSlot: 'foe-2' },
        },
      ],
      trapFeedback: {
        'a1:doodle@foe-1': `Copying Dragon's Maw removes Slow Start, yes—but Azumarill's Huge Power DOUBLES Regigigas's Base 160 Attack!`,
        'a1:parting-shot': `Pivoting leaves Regigigas stuck with Slow Start (0.5× Atk and Spe)!`,
        'a1:taunt': `Taunt leaves Regigigas crippled by Slow Start!`,
        'a1:gunk-shot': `Attacking leaves Regigigas crippled for 5 turns!`,
        'a2:protect': `Once Prankster Doodle grants Huge Power, Regigigas sits at 167 Speed and Huge Power—attack immediately with Double-Edge!`,
        'a2:high-horsepower': `120-BP STAB Double-Edge (180 effective BP) shreds harder than non-STAB Ground coverage!`,
        'a2:knock-off': `Double-Edge hits far harder off Huge Power STAB!`,
      },
      winningBreakdown: [
        `Prankster Doodle (+1) copies Huge Power from Azumarill onto BOTH Grafaiai and Regigigas before 0-priority moves execute.`,
        `Slow Start disappears immediately, jumping Regigigas to 167 Speed and 2× physical Attack to crush the opposing board with Double-Edge!`,
      ],
      takeaway:
        'Because Prankster Doodle resolves at +1 priority, Regigigas drops Slow Start AND attacks at full Speed/boosted Attack on the exact same turn.',
    };
  }

  // -------------------------------------------------------------------------
  // ARCHETYPE 1: ABILITY IMMUNITY / REDIRECTION TRAP
  // -------------------------------------------------------------------------
  if (archetype === 'ability-immunity-trap') {
    const immunityTargets = CHAMPIONS_ROSTER.filter((m) =>
      m.abilities.some((ab) => ['Flash Fire', 'Storm Drain', 'Levitate'].includes(ab))
    );
    const foeMain = pickOne(immunityTargets, rng);
    const immuneAb = foeMain.abilities.find((ab) =>
      ['Flash Fire', 'Storm Drain', 'Levitate'].includes(ab)
    )!;
    const blockedType =
      immuneAb === 'Flash Fire' ? 'Fire' : immuneAb === 'Storm Drain' ? 'Water' : 'Ground';
    usedFamilies.add(baseSpeciesFamily(foeMain.species));

    // Find an attacker in CHAMPIONS_ROSTER that has BOTH a move of `blockedType` (trap!) AND a strong single-foe move that hits foeMain hard
    const attackers = shuffleWithRng(CHAMPIONS_ROSTER, rng).filter((mon) => {
      if (usedFamilies.has(baseSpeciesFamily(mon.species))) return false;
      const hasTrapMove = mon.moves.some(
        (mv) => mv.category !== 'Status' && mv.type === blockedType
      );
      if (!hasTrapMove) return false;
      return mon.moves.some((mv) => {
        if (mv.target !== 'single-foe' || mv.category === 'Status' || mv.type === blockedType) {
          return false;
        }
        const atkActor = toBattleActor(mon, 'ally-1', 'ally');
        const defActor = toBattleActor(foeMain, 'foe-1', 'foe', { ability: immuneAb });
        const dmg = estimateDamagePercent(atkActor, defActor, mv, {}, mon, foeMain);
        return dmg.minPct >= 35;
      });
    });

    if (attackers.length === 0) return null;
    const allyMain = attackers[0];
    usedFamilies.add(baseSpeciesFamily(allyMain.species));

    const [allyPartner, foePartner] = pickDistinctRoster(2, rng, undefined, usedFamilies);
    if (!allyPartner || !foePartner) return null;

    const atkActor = toBattleActor(allyMain, 'ally-1', 'ally');
    const tempFoe1 = toBattleActor(foeMain, 'foe-1', 'foe', { ability: immuneAb });
    const tempFoe2 = toBattleActor(foePartner, 'foe-2', 'foe');

    // Score each move on allyMain against foeMain
    const scoredMoves = allyMain.moves.map((mv) => ({
      move: mv,
      vsFoe1: estimateDamagePercent(atkActor, tempFoe1, mv, {}, allyMain, foeMain),
      vsFoe2: estimateDamagePercent(atkActor, tempFoe2, mv, {}, allyMain, foePartner),
    }));

    const bestEntry = scoredMoves
      .filter((s) => s.move.target === 'single-foe' && s.vsFoe1.minPct >= 35)
      .sort((a, b) => b.vsFoe1.minPct - a.vsFoe1.minPct)[0];
    if (!bestEntry) return null;

    // Require a clear KO gap over the second-best damaging move so there is one unambiguous line
    const secondBestMax = Math.max(
      0,
      ...scoredMoves
        .filter((s) => s.move.id !== bestEntry.move.id)
        .map((s) => s.vsFoe1.maxPct)
    );
    if (bestEntry.vsFoe1.minPct <= secondBestMax + 10) return null;
    const targetHp = Math.min(
      92,
      Math.max(25, Math.floor((bestEntry.vsFoe1.minPct + Math.max(18, secondBestMax)) / 2) + 4)
    );

    const foe1Actor = toBattleActor(foeMain, 'foe-1', 'foe', {
      ability: immuneAb,
      hpPercent: Math.max(25, Math.min(92, targetHp)),
    });
    const foe2Actor = toBattleActor(foePartner, 'foe-2', 'foe', { hpPercent: 100 });
    const ally2Actor = toBattleActor(allyPartner, 'ally-2', 'ally', { hpPercent: 90 });

    const trapFeedback: Record<string, string> = {};
    for (const s of scoredMoves) {
      if (s.move.id === bestEntry.move.id) {
        trapFeedback[`${s.move.id}@foe-2`] = `${foePartner.species} is at 100% HP and survives—target weakened ${foeMain.species} (${foe1Actor.hpPercent}% HP) for the guaranteed KO!`;
        continue;
      }
      if (s.vsFoe1.immuneReason) {
        trapFeedback[s.move.id] = s.vsFoe1.immuneReason;
      } else if (s.move.category === 'Status') {
        trapFeedback[s.move.id] = `${s.move.name} gives up immediate knockout pressure when ${foeMain.species} is right in KO range!`;
      } else {
        trapFeedback[s.move.id] = `${s.move.name} only deals ${s.vsFoe1.minPct}–${s.vsFoe1.maxPct}% into ${foe1Actor.hpPercent}% HP ${foeMain.species}—leaving it alive to attack back!`;
      }
    }

    return {
      id: `gen-bp-imm-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'single',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: [immuneAb, `${blockedType} Immunity`, 'Damage Roll'],
      objective: `Pick ${allyMain.species}'s move and target to score a guaranteed KO this turn without triggering opposing defensive abilities.`,
      setupSummary: `${foeMain.species} sits at ${foe1Actor.hpPercent}% HP beside ${foePartner.species}. Check everyone’s Ability and typing before locking your attack.`,
      hint: `Pay close attention to ${foeMain.species}'s ${immuneAb} Ability and look for the highest-multiplier single-target attack.`,
      field: {},
      controlledSlot: 'ally-1',
      allyPartnerAction: `${allyPartner.species} uses Protect to stay healthy this turn.`,
      actors: [atkActor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: bestEntry.move.id, targetSlot: 'foe-1' }],
      trapFeedback,
      winningBreakdown: [
        `${allyMain.species} targets ${foeMain.species} (${foe1Actor.hpPercent}% HP) with ${bestEntry.move.name}, dealing ${bestEntry.vsFoe1.minPct}–${bestEntry.vsFoe1.maxPct}% for a guaranteed KO.`,
        `Blocked ${blockedType} attacks trigger ${immuneAb}, while other options fall short of finishing ${foeMain.species}.`,
      ],
      takeaway: `Inspect Open Team Sheet abilities carefully—${immuneAb} turns ${blockedType} pressure into an advantage for the opponent, whereas ${bestEntry.move.name} bypasses it cleanly.`,
    };
  }

  // -------------------------------------------------------------------------
  // ARCHETYPE 2: GRASSY TERRAIN / WEATHER DAMAGE CALC
  // -------------------------------------------------------------------------
  if (archetype === 'terrain-weather-calc') {
    const mode = rng() < 0.6 ? 'grassy' : 'sun';
    if (mode === 'grassy') {
      const attackerMon = ROSTER_BY_SPECIES.get(rng() < 0.5 ? 'Ursaluna' : 'Garchomp')!;
      usedFamilies.add(baseSpeciesFamily(attackerMon.species));
      const defenderMon = ROSTER_BY_SPECIES.get(rng() < 0.5 ? 'Heatran' : 'Mega Heatran')!;
      usedFamilies.add(baseSpeciesFamily(defenderMon.species));
      const [allyPartner, foePartner] = pickDistinctRoster(
        2,
        rng,
        (m) => m.species !== 'Rillaboom',
        usedFamilies
      );
      if (!allyPartner || !foePartner) return null;

      const field: BattleFieldState = { terrain: 'Grassy', trickRoom: attackerMon.species === 'Ursaluna' };
      const atkActor = toBattleActor(attackerMon, 'ally-1', 'ally', {
        status: attackerMon.species === 'Ursaluna' ? 'BRN' : null,
      });
      const defStats = { ...defenderMon };
      const tempFoe = toBattleActor(defenderMon, 'foe-1', 'foe', { ability: 'Flash Fire' });

      const winMove = attackerMon.moves.find(
        (mv) => mv.name === 'Headlong Rush' || mv.name === 'Stomping Tantrum'
      )!;
      const eqMove = attackerMon.moves.find((mv) => mv.name === 'Earthquake')!;
      const eqDmg = estimateDamagePercent(atkActor, tempFoe, eqMove, field, attackerMon, defStats);
      const winDmg = estimateDamagePercent(atkActor, tempFoe, winMove, field, attackerMon, defStats);

      const hpPct = Math.min(92, Math.max(eqDmg.maxPct + 12, Math.floor((eqDmg.maxPct + winDmg.minPct) / 2)));
      const foe1Actor = toBattleActor(defenderMon, 'foe-1', 'foe', { hpPercent: hpPct });
      const foe2Actor = toBattleActor(foePartner, 'foe-2', 'foe', { hpPercent: 100 });
      const ally2Actor = toBattleActor(allyPartner, 'ally-2', 'ally', { hpPercent: 88 });

      const trapFeedback: Record<string, string> = {
        earthquake: `Grassy Terrain cuts Earthquake by 50% ON TOP of the 0.75× doubles spread penalty (only ${eqDmg.minPct}–${eqDmg.maxPct}% to ${hpPct}% ${defenderMon.species}) AND hits your own ${allyPartner.species}!`,
        [`${winMove.id}@foe-2`]: `Target 4× Ground-weak ${defenderMon.species} (${hpPct}% HP) instead of full-HP ${foePartner.species}!`,
        protect: `Protect stalls while leaving ${defenderMon.species} healthy on the field.`,
      };
      for (const mv of attackerMon.moves) {
        if (mv.id !== winMove.id && !trapFeedback[mv.id]) {
          const d = estimateDamagePercent(atkActor, foe1Actor, mv, field, attackerMon, defStats);
          trapFeedback[mv.id] = `${mv.name} only deals ${d.minPct}–${d.maxPct}% into ${hpPct}% HP ${defenderMon.species}!`;
        }
      }

      return {
        id: `gen-bp-terr-${seedKey}`,
        title,
        mode: 'best-play',
      commandMode: 'single',
        difficulty,
        formatLabel: 'VGC Doubles · Reg M-D',
        conceptTags: ['Grassy Terrain', 'Spread vs Single-Target'],
        objective: `Guarantee the immediate KO on ${defenderMon.species} (${hpPct}% HP) with ${attackerMon.species} while Grassy Terrain is active.`,
        setupSummary: `Grassy Terrain is up on the field! Pick ${attackerMon.species}'s exact move and target to close out ${defenderMon.species}.`,
        hint: 'Grassy Terrain weakens spread Earthquake by 50%, whereas single-target Ground moves keep 100% power!',
        field,
        controlledSlot: 'ally-1',
        allyPartnerAction: `${allyPartner.species} supports from the side.`,
        actors: [atkActor, ally2Actor, foe1Actor, foe2Actor],
        validSolutions: [{ moveId: winMove.id, targetSlot: 'foe-1' }],
        trapFeedback,
        winningBreakdown: [
          `Earthquake suffers BOTH Grassy Terrain's 0.5× reduction and 0.75× spread scaling (${eqDmg.minPct}–${eqDmg.maxPct}%).`,
          `${winMove.name} avoids Grassy Terrain's penalty and deals ${winDmg.minPct}–${winDmg.maxPct}% directly to KO ${defenderMon.species}.`,
        ],
        takeaway:
          'Grassy Terrain specifically halves Earthquake, Bulldoze, and Magnitude—single-target Headlong Rush, High Horsepower, and Stomping Tantrum hit at full strength.',
      };
    } else {
      // Sun halves Water: Mega Charizard Y or Torkoal teammate partner; Greninja or Primarina or Azumarill picks non-Water win move
      const field: BattleFieldState = { weather: 'Sun' };
      const atkMon = ROSTER_BY_SPECIES.get('Azumarill')!;
      usedFamilies.add('Azumarill');
      const defCandidates = CHAMPIONS_ROSTER.filter(
        (m) =>
          !usedFamilies.has(baseSpeciesFamily(m.species)) &&
          getTypeEffectiveness('Fairy', m.types) >= 2 &&
          getTypeEffectiveness('Water', m.types) <= 1
      );
      const defMon = pickOne(defCandidates, rng);
      usedFamilies.add(baseSpeciesFamily(defMon.species));
      const [allyPartner, foePartner] = pickDistinctRoster(2, rng, undefined, usedFamilies);
      if (!allyPartner || !foePartner) return null;

      const atkActor = toBattleActor(atkMon, 'ally-1', 'ally', { ability: 'Huge Power', item: 'Choice Band' });
      const tempFoe = toBattleActor(defMon, 'foe-1', 'foe');
      const playRough = atkMon.moves.find((mv) => mv.id === 'play-rough')!;
      const liq = atkMon.moves.find((mv) => mv.id === 'liquidation')!;
      const aqua = atkMon.moves.find((mv) => mv.id === 'aqua-jet')!;

      const prDmg = estimateDamagePercent(atkActor, tempFoe, playRough, field, atkMon, defMon);
      const liqDmg = estimateDamagePercent(atkActor, tempFoe, liq, field, atkMon, defMon);
      const aquaDmg = estimateDamagePercent(atkActor, tempFoe, aqua, field, atkMon, defMon);

      const hpPct = Math.min(92, Math.max(liqDmg.maxPct + 10, Math.min(prDmg.minPct, 85)));
      const foe1Actor = toBattleActor(defMon, 'foe-1', 'foe', { hpPercent: hpPct });
      const foe2Actor = toBattleActor(foePartner, 'foe-2', 'foe', { hpPercent: 100 });
      const ally2Actor = toBattleActor(allyPartner, 'ally-2', 'ally', { hpPercent: 90 });

      return {
        id: `gen-bp-sun-${seedKey}`,
        title,
        mode: 'best-play',
      commandMode: 'single',
        difficulty,
        formatLabel: 'VGC Doubles · Reg M-D',
        conceptTags: ['Harsh Sunlight', 'Weather Modifiers', 'Huge Power'],
        objective: `Harsh Sunlight is up! Pick Azumarill’s move + target to guarantee the KO on ${defMon.species} (${hpPct}% HP).`,
        setupSummary: `Sun halves all Water damage by 50%! Calculate which move removes ${defMon.species} (${hpPct}% HP) cleanly.`,
        hint: 'Harsh Sun weakens Liquidation and Aqua Jet by 50%—rely on Azumarill’s super-effective Fairy STAB instead!',
        field,
        controlledSlot: 'ally-1',
        allyPartnerAction: `${allyPartner.species} holds the board.`,
        actors: [atkActor, ally2Actor, foe1Actor, foe2Actor],
        validSolutions: [{ moveId: 'play-rough', targetSlot: 'foe-1' }],
        trapFeedback: {
          liquidation: `Harsh Sunlight halves Water damage—Liquidation only deals ${liqDmg.minPct}–${liqDmg.maxPct}% against ${hpPct}% HP ${defMon.species}!`,
          'aqua-jet': `Even with +1 priority, Sun-weakened Aqua Jet only deals ${aquaDmg.minPct}–${aquaDmg.maxPct}%!`,
          'play-rough@foe-2': `${foePartner.species} is at 100% HP—aim Play Rough at ${defMon.species} (${hpPct}% HP)!`,
          protect: `Protect stalls out a turn while letting ${defMon.species} attack freely.`,
        },
        winningBreakdown: [
          `Harsh Sunlight cuts Water moves by 50% (Liquidation only hits ${liqDmg.minPct}–${liqDmg.maxPct}%).`,
          `Choice Band Huge Power Play Rough deals ${prDmg.minPct}–${prDmg.maxPct}% into 2× Fairy-weak ${defMon.species}, securing the KO!`,
        ],
        takeaway:
          'Active Weather modifies damage silently on the board: Harsh Sun cuts Water moves in half, and Rain cuts Fire moves in half.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // ARCHETYPE 3: PRANKSTER VS DARK-TYPE TRAP
  // -------------------------------------------------------------------------
  if (archetype === 'prankster-dark-trap') {
    const pranksterMon = ROSTER_BY_SPECIES.get('Whimsicott')!;
    usedFamilies.add('Whimsicott');
    const darkFoes = CHAMPIONS_ROSTER.filter(
      (m) => m.types.includes('Dark') && !usedFamilies.has(baseSpeciesFamily(m.species))
    );
    const foeMain = pickOne(darkFoes, rng);
    usedFamilies.add(baseSpeciesFamily(foeMain.species));
    const [allyPartner, foePartner] = pickDistinctRoster(2, rng, undefined, usedFamilies);
    if (!allyPartner || !foePartner) return null;

    const atkActor = toBattleActor(pranksterMon, 'ally-1', 'ally', { ability: 'Prankster' });
    const tempFoe = toBattleActor(foeMain, 'foe-1', 'foe');
    const moonblast = pranksterMon.moves.find((mv) => mv.id === 'moonblast')!;
    const dmg = estimateDamagePercent(atkActor, tempFoe, moonblast, {}, pranksterMon, foeMain);
    const hpPct = Math.max(20, Math.min(dmg.minPct, 48));

    const foe1Actor = toBattleActor(foeMain, 'foe-1', 'foe', { hpPercent: hpPct });
    const foe2Actor = toBattleActor(foePartner, 'foe-2', 'foe', { hpPercent: 100 });
    const ally2Actor = toBattleActor(allyPartner, 'ally-2', 'ally', { hpPercent: 14 });

    return {
      id: `gen-bp-prank-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'single',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Prankster', 'Dark-Type Immunity'],
      objective: `Pick Whimsicott's play to KO ${foeMain.species} (${hpPct}% HP) immediately before it takes down your 14% HP ${allyPartner.species}.`,
      setupSummary: `${foeMain.species} threatens your low-HP ${allyPartner.species} beside ${foePartner.species}.`,
      hint: 'Dark-type Pokémon are completely immune to Prankster-boosted status moves—attack directly!',
      field: {},
      controlledSlot: 'ally-1',
      allyPartnerAction: `${allyPartner.species} sits at 14% HP preparing a slow attack.`,
      actors: [atkActor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: 'moonblast', targetSlot: 'foe-1' }],
      trapFeedback: {
        encore: `Prankster gives Encore +1 priority—causing Dark-type ${foeMain.species} to ignore it completely!`,
        taunt: `Prankster Taunt bounces right off Dark-type ${foeMain.species}!`,
        tailwind: `Tailwind doesn’t remove ${foeMain.species} immediately (and fails to stop any priority attacks).`,
        'moonblast@foe-2': `${foePartner.species} is at 100% HP—KO weakened ${foeMain.species} (${hpPct}% HP) right now!`,
      },
      winningBreakdown: [
        `Encore and Taunt gain +1 from Prankster, making Dark-type ${foeMain.species} immune to both.`,
        `Damaging Moonblast ignores Dark immunity and deals ${dmg.minPct}–${dmg.maxPct}% to KO ${foeMain.species} (${hpPct}% HP).`,
      ],
      takeaway:
        'Since Gen 7, opposing Dark-types are immune to any status move boosted by Prankster—always check typings before clicking Encore, Taunt, or Thunder Wave.',
    };
  }

  // -------------------------------------------------------------------------
  // ARCHETYPE 4: GOOD AS GOLD TRAP
  // -------------------------------------------------------------------------
  if (archetype === 'good-as-gold-trap') {
    const gholdengo = ROSTER_BY_SPECIES.get('Gholdengo')!;
    usedFamilies.add('Gholdengo');
    const atkPool = ['Incineroar', 'Heatran', 'Mega Heatran', 'Hydreigon', 'Volcarona']
      .map((s) => ROSTER_BY_SPECIES.get(s)!)
      .filter((m) => !usedFamilies.has(baseSpeciesFamily(m.species)));
    const atkMon = pickOne(atkPool, rng);
    usedFamilies.add(baseSpeciesFamily(atkMon.species));
    const [allyPartner, foePartner] = pickDistinctRoster(2, rng, undefined, usedFamilies);
    if (!allyPartner || !foePartner) return null;

    const atkActor = toBattleActor(atkMon, 'ally-1', 'ally');
    const tempFoe = toBattleActor(gholdengo, 'foe-1', 'foe', {
      ability: 'Good as Gold',
      statBoosts: { SpA: 2 },
    });
    const bestMove = atkMon.moves
      .filter((mv) => mv.target === 'single-foe' && mv.category !== 'Status')
      .map((mv) => ({ mv, d: estimateDamagePercent(atkActor, tempFoe, mv, {}, atkMon, gholdengo) }))
      .sort((a, b) => b.d.minPct - a.d.minPct)[0];
    if (!bestMove) return null;

    const hpPct = Math.max(25, Math.min(55, bestMove.d.minPct));
    const foe1Actor = toBattleActor(gholdengo, 'foe-1', 'foe', {
      ability: 'Good as Gold',
      hpPercent: hpPct,
      statBoosts: { SpA: 2 },
    });
    const foe2Actor = toBattleActor(foePartner, 'foe-2', 'foe', { hpPercent: 100 });
    const ally2Actor = toBattleActor(allyPartner, 'ally-2', 'ally', { hpPercent: 25 });

    const trapFeedback: Record<string, string> = {
      [`${bestMove.mv.id}@foe-2`]: `Leaving +2 SpA Gholdengo alive lets Make It Rain sweep—KO Gholdengo (${hpPct}% HP) right now!`,
    };
    for (const mv of atkMon.moves) {
      if (mv.id === bestMove.mv.id) continue;
      const d = estimateDamagePercent(atkActor, foe1Actor, mv, {}, atkMon, gholdengo);
      if (d.immuneReason) {
        trapFeedback[mv.id] = d.immuneReason;
      } else if (mv.category === 'Status') {
        trapFeedback[mv.id] = `Gholdengo’s Good as Gold blocks all opposing status moves completely!`;
      } else {
        trapFeedback[mv.id] = `${mv.name} doesn't match ${bestMove.mv.name}’s super-effective KO onto ${hpPct}% HP Gholdengo!`;
      }
    }

    return {
      id: `gen-bp-gag-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'single',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Good as Gold', 'Status Immunity', 'Ghost Immunity'],
      objective: `Opposing +2 SpA Gholdengo (${hpPct}% HP) is about to sweep! Choose ${atkMon.species}'s move + target to shut it down immediately.`,
      setupSummary: `Gholdengo sits at +2 SpA beside ${foePartner.species}. Status interference and Normal moves won't touch it!`,
      hint: 'Good as Gold bounces off all opposing status moves (and Ghost typing ignores Fake Out)—click your strongest direct KO attack!',
      field: {},
      controlledSlot: 'ally-1',
      allyPartnerAction: `${allyPartner.species} uses Protect.`,
      actors: [atkActor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: bestMove.mv.id, targetSlot: 'foe-1' }],
      trapFeedback,
      winningBreakdown: [
        `Any status move fails into Good as Gold, and Ghost typing ignores Normal priority.`,
        `${atkMon.species} hits ${bestMove.mv.name} into ${hpPct}% HP Gholdengo (${bestMove.d.minPct}–${bestMove.d.maxPct}%) to secure the knockout.`,
      ],
      takeaway:
        'Good as Gold blocks every opposing status move—including Parting Shot, Taunt, Thunder Wave, and Spore—so remove Gholdengo with direct damage.',
    };
  }

  // -------------------------------------------------------------------------
  // ARCHETYPE 5: PRIORITY DENIAL (ARMOR TAIL / PSYCHIC TERRAIN)
  // -------------------------------------------------------------------------
  if (archetype === 'priority-denial-trap') {
    const usePsychicTerrain = rng() < 0.45;
    const blockerMon = ROSTER_BY_SPECIES.get(usePsychicTerrain ? 'Indeedee-F' : 'Farigiraf')!;
    usedFamilies.add(baseSpeciesFamily(blockerMon.species));
    const field: BattleFieldState = usePsychicTerrain ? { terrain: 'Psychic' } : { terrain: 'Grassy' };

    const atkCandidates = [
      ROSTER_BY_SPECIES.get('Rillaboom')!,
      ROSTER_BY_SPECIES.get('Incineroar')!,
      ROSTER_BY_SPECIES.get('Dragonite')!,
    ].filter((m) => !usedFamilies.has(baseSpeciesFamily(m.species)));
    const atkMon = pickOne(atkCandidates, rng);
    usedFamilies.add(baseSpeciesFamily(atkMon.species));
    const [allyPartner, foePartner] = pickDistinctRoster(2, rng, undefined, usedFamilies);
    if (!allyPartner || !foePartner) return null;

    const atkActor = toBattleActor(atkMon, 'ally-1', 'ally');
    const tempBlocker = toBattleActor(blockerMon, 'foe-1', 'foe', {
      ability: usePsychicTerrain ? 'Psychic Surge' : 'Armor Tail',
    });

    const nonPrioMoves = atkMon.moves
      .filter(
        (mv) =>
          mv.target === 'single-foe' &&
          mv.category !== 'Status' &&
          mv.priority === 0 &&
          !(mv.name === 'Grassy Glide' && field.terrain === 'Grassy')
      )
      .map((mv) => ({ mv, d: estimateDamagePercent(atkActor, tempBlocker, mv, field, atkMon, blockerMon) }))
      .sort((a, b) => b.d.minPct - a.d.minPct);

    if (nonPrioMoves.length === 0) return null;
    const best = nonPrioMoves[0];
    const hpPct = Math.max(22, Math.min(48, best.d.minPct));

    const foe1Actor = toBattleActor(blockerMon, 'foe-1', 'foe', {
      ability: usePsychicTerrain ? 'Psychic Surge' : 'Armor Tail',
      hpPercent: hpPct,
    });
    const foe2Actor = toBattleActor(foePartner, 'foe-2', 'foe', { hpPercent: 100 });
    const ally2Actor = toBattleActor(allyPartner, 'ally-2', 'ally', { hpPercent: 90 });

    const trapFeedback: Record<string, string> = {
      [`${best.mv.id}@foe-2`]: `${foePartner.species} is full HP—KO ${blockerMon.species} (${hpPct}% HP) directly so Trick Room can’t go up!`,
    };
    for (const mv of atkMon.moves) {
      if (mv.id === best.mv.id) continue;
      if (mv.priority > 0 || (mv.name === 'Grassy Glide' && field.terrain === 'Grassy')) {
        trapFeedback[mv.id] = usePsychicTerrain
          ? `Psychic Terrain blocks ALL priority moves (including ${mv.name}) targeting grounded foes!`
          : `Farigiraf’s Armor Tail blocks ALL opposing priority moves across the entire field!`;
      } else {
        const d = estimateDamagePercent(atkActor, foe1Actor, mv, field, atkMon, blockerMon);
        trapFeedback[mv.id] = `${mv.name} (${d.minPct}–${d.maxPct}%) falls short when ${best.mv.name} guarantees the KO!`;
      }
    }

    return {
      id: `gen-bp-prio-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'single',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: [usePsychicTerrain ? 'Psychic Terrain' : 'Armor Tail', 'Priority Denial'],
      objective: `Prevent ${blockerMon.species} (${hpPct}% HP) from setting Trick Room by picking ${atkMon.species}'s move + target that actually hits through its protection.`,
      setupSummary: `${blockerMon.species} sits at ${hpPct}% HP beside ${foePartner.species} trying to warp dimensions.`,
      hint: `${usePsychicTerrain ? 'Psychic Terrain' : 'Armor Tail'} shuts down +3 Fake Out, +2 Extreme Speed, and +1 Grassy Glide—pick a 0-priority attack!`,
      field,
      controlledSlot: 'ally-1',
      allyPartnerAction: `${allyPartner.species} pressures ${foePartner.species}.`,
      actors: [atkActor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: best.mv.id, targetSlot: 'foe-1' }],
      trapFeedback,
      winningBreakdown: [
        `Priority moves fail cleanly into ${usePsychicTerrain ? 'Psychic Terrain' : 'Armor Tail'}.`,
        `Because ${best.mv.name} is 0 priority, it lands cleanly for ${best.d.minPct}–${best.d.maxPct}% and eliminates ${blockerMon.species} before -7 Trick Room executes!`,
      ],
      takeaway:
        'Psychic Terrain, Armor Tail, Queenly Majesty, and Dazzling all block +1 Grassy Glide in Grassy Terrain as well as Fake Out and Extreme Speed.',
    };
  }

  // -------------------------------------------------------------------------
  // ARCHETYPE 6: COVERT CLOAK STOPS FAKE OUT
  // -------------------------------------------------------------------------
  if (archetype === 'covert-cloak-tr-stop') {
    const setter = ROSTER_BY_SPECIES.get(rng() < 0.5 ? 'Farigiraf' : 'Porygon2')!;
    usedFamilies.add(setter.species);
    const incin = ROSTER_BY_SPECIES.get('Incineroar')!;
    usedFamilies.add('Incineroar');
    const [allyPartner, foePartner] = pickDistinctRoster(
      2,
      rng,
      (m) => m.speedStat <= 95,
      usedFamilies
    );
    if (!allyPartner || !foePartner) return null;

    const atkActor = toBattleActor(incin, 'ally-1', 'ally');
    const tempSetter = toBattleActor(setter, 'foe-1', 'foe', {
      item: 'Covert Cloak',
      ability: setter.species === 'Farigiraf' ? 'Cud Chew' : 'Download',
    });
    const knock = incin.moves.find((mv) => mv.id === 'knock-off')!;
    const blitz = incin.moves.find((mv) => mv.id === 'flare-blitz')!;
    const kDmg = estimateDamagePercent(atkActor, tempSetter, knock, {}, incin, setter);
    const fDmg = estimateDamagePercent(atkActor, tempSetter, blitz, {}, incin, setter);

    // Pick whichever single-target move cleanly beats the other (or Knock Off vs Porygon2 / Farigiraf)
    const winMove = kDmg.minPct >= fDmg.minPct ? knock : blitz;
    const loseMove = winMove.id === knock.id ? blitz : knock;
    const winDmg = winMove.id === knock.id ? kDmg : fDmg;
    const loseDmg = winMove.id === knock.id ? fDmg : kDmg;
    const hpPct = Math.max(28, Math.min(58, winDmg.minPct));

    const foe1Actor = toBattleActor(setter, 'foe-1', 'foe', {
      item: 'Covert Cloak',
      ability: setter.species === 'Farigiraf' ? 'Cud Chew' : 'Download',
      hpPercent: hpPct,
    });
    const foe2Actor = toBattleActor(foePartner, 'foe-2', 'foe', { hpPercent: 100 });
    const ally2Actor = toBattleActor(allyPartner, 'ally-2', 'ally', { hpPercent: 95 });

    return {
      id: `gen-bp-cloak-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'single',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Covert Cloak', 'Open Team Sheet', 'Trick Room'],
      objective: `${setter.species} (${hpPct}% HP) is setting Trick Room! Pick Incineroar’s move + target to stop it before -7 priority.`,
      setupSummary: `Check ${setter.species}'s Open Team Sheet item carefully before relying on flinch control!`,
      hint: `Covert Cloak blocks Fake Out's flinch completely! Deal maximum STAB damage straight into ${setter.species}.`,
      field: {},
      controlledSlot: 'ally-1',
      allyPartnerAction: `${allyPartner.species} waits until Trick Room check finishes.`,
      actors: [atkActor, ally2Actor, foe1Actor, foe2Actor],
      validSolutions: [{ moveId: winMove.id, targetSlot: 'foe-1' }],
      trapFeedback: {
        'fake-out': `${setter.species} holds Covert Cloak! Fake Out deals chip without flinching, so Trick Room still goes up!`,
        'parting-shot': `Parting Shot drops stats, not Trick Room—${setter.species} still warps dimensions at -7!`,
        [`${winMove.id}@foe-2`]: `Target ${setter.species} (${hpPct}% HP) to stop Trick Room!`,
        [loseMove.id]: `${loseMove.name} (${loseDmg.minPct}–${loseDmg.maxPct}%) leaves ${setter.species} short of guaranteed KO compared to ${winMove.name}!`,
      },
      winningBreakdown: [
        `Covert Cloak prevents secondary effects—negating Fake Out’s 100% flinch rate.`,
        `${winMove.name} hits ${setter.species} (${hpPct}% HP) for ${winDmg.minPct}–${winDmg.maxPct}%, removing it cleanly before Trick Room activates.`,
      ],
      takeaway:
        'Covert Cloak shuts down Fake Out flinches in Open Team Sheet formats—always inspect the setter’s held item first.',
    };
  }

  // -------------------------------------------------------------------------
  // ARCHETYPE 7: SETUP / BOARD SHUTDOWN (COMMANDER HAZE / DOODLE GIGAS / DOUBLE TRAP)
  // -------------------------------------------------------------------------
  const subRoll = rng();
  if (subRoll < 0.34) {
    // Grafaiai + Regigigas + Azumarill (Huge Power)
    const grafaiai = ROSTER_BY_SPECIES.get('Grafaiai')!;
    const regigigas = ROSTER_BY_SPECIES.get('Regigigas')!;
    const azumarill = ROSTER_BY_SPECIES.get('Azumarill')!;
    const foePartner = ROSTER_BY_SPECIES.get('Regidrago')!;
    return {
      id: `gen-bp-setup-doodle-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'single',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Doodle', 'Slow Start', 'Huge Power'],
      objective: `Fix your partner ${regigigas.species}'s crippled stats AND maximize its attack power immediately using ${grafaiai.species}!`,
      setupSummary: `Your ${grafaiai.species} stands beside ${regigigas.species} facing ${foePartner.species} and ${azumarill.species}.`,
      hint: `Doodle copies a chosen opponent's ability onto BOTH ${grafaiai.species} and its ally! Look at ${azumarill.species}'s Ability.`,
      field: {},
      controlledSlot: 'ally-1',
      allyPartnerAction: `${regigigas.species} charges Double-Edge (0 priority)!`,
      actors: [
        toBattleActor(grafaiai, 'ally-1', 'ally'),
        toBattleActor(regigigas, 'ally-2', 'ally'),
        toBattleActor(foePartner, 'foe-1', 'foe'),
        toBattleActor(azumarill, 'foe-2', 'foe', { ability: 'Huge Power' }),
      ],
      validSolutions: [{ moveId: 'doodle', targetSlot: 'foe-2' }],
      trapFeedback: {
        'doodle@foe-1': `Copying Dragon's Maw removes Slow Start, yes—but copying Huge Power DOUBLES Regigigas's Base 160 physical Attack!`,
        'parting-shot': `Pivoting out leaves Regigigas stuck with Slow Start (0.5× Atk and Spe)!`,
        taunt: `Neither Choice Specs Regidrago nor Azumarill minds Taunt while Regigigas stays Slow-Started.`,
        'gunk-shot': `Attacking leaves your Regigigas crippled by Slow Start for 5 turns.`,
      },
      winningBreakdown: [
        `Prankster Doodle (+1) copies Huge Power from ${azumarill.species} onto BOTH ${grafaiai.species} and ${regigigas.species}.`,
        `Slow Start vanishes immediately AND Regigigas doubles its Attack stat before clicking Double-Edge!`,
      ],
      takeaway:
        'Grafaiai’s Doodle permanently overwrites Regigigas’s Slow Start for both partners until switched out—creating massive swing turns.',
    };
  } else if (subRoll < 0.67) {
    // Commander Dondozo + Murkrow Haze
    const murkrow = ROSTER_BY_SPECIES.get('Murkrow')!;
    const regidrago = ROSTER_BY_SPECIES.get('Regidrago')!;
    const dondozo = ROSTER_BY_SPECIES.get('Dondozo')!;
    const tatsugiri = ROSTER_BY_SPECIES.get('Tatsugiri')!;
    return {
      id: `gen-bp-setup-haze-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'single',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Commander', 'Haze', 'Prankster'],
      objective: `Neutralize opposing +2 omni-boosted Dondozo before it sweeps your side!`,
      setupSummary: `Tatsugiri entered Dondozo (+2 Atk/Def/SpA/SpD/Spe). Choose Murkrow's play beside Regidrago.`,
      hint: `Direct damage bounces off +2 Defense and +2 SpD—reset all stat stages back to 0 at +1 priority!`,
      field: {},
      controlledSlot: 'ally-1',
      allyPartnerAction: `Regidrago locks Dragon Energy into Dondozo.`,
      actors: [
        toBattleActor(murkrow, 'ally-1', 'ally'),
        toBattleActor(regidrago, 'ally-2', 'ally'),
        toBattleActor(dondozo, 'foe-1', 'foe', {
          statBoosts: { Atk: 2, Def: 2, SpA: 2, SpD: 2, Spe: 2 },
          flags: { commanderActive: true },
        }),
        toBattleActor(tatsugiri, 'foe-2', 'foe', {
          ability: 'Commander',
          flags: { commanderActive: true },
        }),
      ],
      validSolutions: [{ moveId: 'haze' }],
      trapFeedback: {
        tailwind: `Even under Tailwind, +2 SpD Dondozo shrugs off Dragon Energy and sweeps back!`,
        'foul-play@foe-1': `Foul Play uses Dondozo’s +2 Attack, but Dondozo ALSO has +2 Defense—canceling out the boost!`,
        'foul-play@foe-2': `Tatsugiri cannot be targeted while tucked inside Dondozo via Commander!`,
        'quash@foe-1': `Moving last doesn't strip Dondozo’s +2 Defense/SpD/Attack!`,
        'quash@foe-2': `Tatsugiri is untargetable inside Dondozo.`,
      },
      winningBreakdown: [
        `Prankster Haze triggers at +1 priority, clearing Dondozo’s +2 Attack, Defense, SpA, SpD, and Speed back to 0.`,
        `Tatsugiri stays stuck inside Dondozo with zero boosts left, letting Choice Specs Regidrago shred it!`,
      ],
      takeaway:
        'Haze and Clear Smog shut down Commander because erasing the +2 omni-boosts does NOT let Tatsugiri exit Dondozo.',
    };
  } else {
    // Mega Heatran (Flash Fire) + Tatsugiri (Storm Drain) Double Trap
    const megaLatios = ROSTER_BY_SPECIES.get('Mega Latios')!;
    const megaHeatran = ROSTER_BY_SPECIES.get('Mega Heatran')!;
    const tatsugiri = ROSTER_BY_SPECIES.get('Tatsugiri')!;
    const incineroar = ROSTER_BY_SPECIES.get('Incineroar')!;
    const atkActor = toBattleActor(megaLatios, 'ally-1', 'ally');
    const foe1Actor = toBattleActor(megaHeatran, 'foe-1', 'foe', { hpPercent: 68, ability: 'Flash Fire' });
    const epDmg = estimateDamagePercent(
      atkActor,
      foe1Actor,
      megaLatios.moves.find((m) => m.id === 'earth-power')!,
      {},
      megaLatios,
      megaHeatran
    );

    return {
      id: `gen-bp-setup-doubletrap-${seedKey}`,
      title,
      mode: 'best-play',
      commandMode: 'single',
      difficulty,
      formatLabel: 'VGC Doubles · Reg M-D',
      conceptTags: ['Flash Fire', 'Storm Drain', 'Ground Coverage'],
      objective: `Pick Mega Latios’s exact move and target to OHKO Mega Heatran (68% HP) without feeding either opposing ability!`,
      setupSummary: `Mega Heatran stands beside Tatsugiri—inspect both opposing abilities carefully.`,
      hint: `Fire moves trigger Flash Fire, and Water moves feed Tatsugiri's Storm Drain (+1 SpA)—hit Mega Heatran’s 4× weakness!`,
      field: {},
      controlledSlot: 'ally-1',
      allyPartnerAction: `Incineroar targets Tatsugiri with Knock Off.`,
      actors: [
        atkActor,
        toBattleActor(incineroar, 'ally-2', 'ally', { hpPercent: 88 }),
        foe1Actor,
        toBattleActor(tatsugiri, 'foe-2', 'foe', { hpPercent: 90, ability: 'Storm Drain' }),
      ],
      validSolutions: [{ moveId: 'earth-power', targetSlot: 'foe-1' }],
      trapFeedback: {
        'earth-power@foe-2': `Tatsugiri only takes neutral 1× Ground damage and lives easily while Mega Heatran takes 0 damage!`,
        'aura-sphere': `2× Aura Sphere deals solid damage, but falls short of guaranteeing an OHKO on 68% Mega Heatran compared to 4× Earth Power!`,
        'mystical-fire@foe-1': `Flash Fire absorbs Mystical Fire cleanly and boosts Mega Heatran’s Fire moves by 50%!`,
        'mystical-fire@foe-2': `Water/Dragon Tatsugiri 4× resists Fire!`,
        'luster-purge': `Both Mega Heatran (Steel/Psychic resist) and bulky targets survive Luster Purge here compared to 4× Earth Power!`,
      },
      winningBreakdown: [
        `Both opponents carry dangerous type-absorption abilities (Flash Fire + Storm Drain).`,
        `Earth Power avoids both and hits Mega Heatran for 4× super-effective damage (${epDmg.minPct}–${epDmg.maxPct}%) for the guaranteed KO!`,
      ],
      takeaway:
        'When Flash Fire Steel-types pair with Storm Drain Water-types in Reg M-D, single-target Ground moves bypass both defensive triggers.',
    };
  }
}

export function generateBestPlayScenario(
  seedKey: string,
  difficulty: BattleDifficulty,
  title: string
): BestPlayScenario {
  const ensureMoves = (sc: BestPlayScenario, suffixId: string): BestPlayScenario => ({
    ...sc,
    id: suffixId,
    actors: sc.actors.map((actor) => {
      const needsMoves =
        sc.commandMode === 'dual' ? actor.side === 'ally' : actor.slot === sc.controlledSlot;
      if (needsMoves && (!actor.moves || actor.moves.length === 0)) {
        const rosterMon = ROSTER_BY_SPECIES.get(actor.species);
        return rosterMon ? { ...actor, moves: [...rosterMon.moves] } : actor;
      }
      return actor;
    }),
  });

  for (let attempt = 0; attempt < 60; attempt++) {
    const rng = mulberry32(hashSeed(`best-play:${difficulty}:${seedKey}:${attempt}`));
    const archetype = pickWeightedArchetype(difficulty, rng);
    const sc = buildBestPlayScenarioFromArchetype(archetype, `${seedKey}-${attempt}`, difficulty, title, rng);
    if (sc) {
      return ensureMoves(sc, `gen-bp-${difficulty.toLowerCase().replace(/\s+/g, '')}-${seedKey}`);
    }
  }
  const fallbackRng = mulberry32(hashSeed(`best-play:fallback:${seedKey}`));
  const fb = buildBestPlayScenarioFromArchetype('good-as-gold-trap', `${seedKey}-fb`, difficulty, title, fallbackRng)!;
  return ensureMoves(fb, `gen-bp-${difficulty.toLowerCase().replace(/\s+/g, '')}-${seedKey}`);
}

export function getDailyTurnOrderScenario(dateKey: string): TurnOrderScenario {
  const roll = hashSeed(`daily-to-diff:${dateKey}`) % 3;
  const difficulty: BattleDifficulty =
    roll === 0 ? 'Easy' : roll === 1 ? 'Medium' : 'Hard';
  return generateTurnOrderScenario(
    dateKey,
    difficulty,
    `Daily Turn Order · ${formatDateLabel(dateKey)}`
  );
}

export function getDailyBestPlayScenario(dateKey: string): BestPlayScenario {
  const roll = hashSeed(`daily-bp-diff:${dateKey}`) % 3;
  const difficulty: BattleDifficulty =
    roll === 0 ? 'Easy' : roll === 1 ? 'Medium' : 'Hard';
  return generateBestPlayScenario(
    dateKey,
    difficulty,
    `Daily Tactical Read · ${formatDateLabel(dateKey)}`
  );
}
