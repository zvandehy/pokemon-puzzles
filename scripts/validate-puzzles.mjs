import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bankPath = path.resolve(__dirname, '../src/data/conceptBank.json');

const VALID_CATEGORIES = new Set(['priority', 'ability', 'immunity', 'mechanic']);
const VALID_NOTABLE_LABELS = new Set(['Signature', 'Notable Users', 'Key Learners']);

function validatePuzzleData(data, labelName) {
  const errors = [];

  if (!data.id || !data.title || typeof data.size !== 'number' || !Array.isArray(data.entries)) {
    errors.push('Missing top-level puzzle fields (id, title, size, entries).');
    return { name: labelName, errors, wordCount: 0, crossings: 0 };
  }

  const size = data.size;
  const grid = Array.from({ length: size }, () => Array(size).fill('#'));
  const declared = new Set();

  for (const [idx, entry] of data.entries.entries()) {
    const label = `Entry #${idx + 1} (${entry.answer ?? 'UNKNOWN'})`;
    if (!entry.answer || !/^[A-Z]{2,}$/.test(entry.answer)) {
      errors.push(`${label}: answer must be uppercase A-Z with length >= 2.`);
      continue;
    }
    if (entry.direction !== 'A' && entry.direction !== 'D') {
      errors.push(`${label}: direction must be 'A' or 'D'.`);
      continue;
    }
    if (!VALID_CATEGORIES.has(entry.category)) {
      errors.push(`${label}: invalid category '${entry.category}'.`);
    }
    for (const field of ['badge', 'clue', 'hint', 'studyNote']) {
      if (!entry[field] || typeof entry[field] !== 'string' || !entry[field].trim()) {
        errors.push(`${label}: missing or empty '${field}'.`);
      }
    }

    const dr = entry.direction === 'D' ? 1 : 0;
    const dc = entry.direction === 'A' ? 1 : 0;

    for (let i = 0; i < entry.answer.length; i++) {
      const r = entry.row + dr * i;
      const c = entry.col + dc * i;
      if (r < 0 || r >= size || c < 0 || c >= size) {
        errors.push(`${label}: out of bounds at (${r}, ${c}) for size ${size}.`);
        break;
      }
      const ch = entry.answer[i];
      if (grid[r][c] !== '#' && grid[r][c] !== ch) {
        errors.push(`${label}: intersection conflict at (${r}, ${c}) — expected '${grid[r][c]}', got '${ch}'.`);
      }
      grid[r][c] = ch;
    }

    declared.add(`${entry.answer}@${entry.row},${entry.col},${entry.direction}`);
  }

  const found = new Set();
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (grid[r][c] !== '#') {
        const start = c;
        let word = '';
        while (c < size && grid[r][c] !== '#') {
          word += grid[r][c];
          c++;
        }
        if (word.length >= 2) {
          found.add(`${word}@${r},${start},A`);
        }
      } else {
        c++;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let r = 0;
    while (r < size) {
      if (grid[r][c] !== '#') {
        const start = r;
        let word = '';
        while (r < size && grid[r][c] !== '#') {
          word += grid[r][c];
          r++;
        }
        if (word.length >= 2) {
          found.add(`${word}@${start},${c},D`);
        }
      } else {
        r++;
      }
    }
  }

  for (const run of found) {
    if (!declared.has(run)) {
      errors.push(`Undeclared contiguous run formed in grid: ${run}`);
    }
  }
  for (const entry of declared) {
    if (!found.has(entry)) {
      errors.push(`Declared entry merged or extended by adjacent letters: ${entry}`);
    }
  }

  const whiteCells = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] !== '#') whiteCells.push([r, c]);
    }
  }

  if (whiteCells.length === 0) {
    errors.push('Grid has zero white cells.');
  } else {
    const visited = new Set([`${whiteCells[0][0]},${whiteCells[0][1]}`]);
    const queue = [whiteCells[0]];
    while (queue.length > 0) {
      const [r, c] = queue.pop();
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = r + dr;
        const nc = c + dc;
        const key = `${nr},${nc}`;
        if (nr >= 0 && nr < size && nc >= 0 && nc < size && grid[nr][nc] !== '#' && !visited.has(key)) {
          visited.add(key);
          queue.push([nr, nc]);
        }
      }
    }
    if (visited.size !== whiteCells.length) {
      errors.push(`Grid is disconnected: only ${visited.size} of ${whiteCells.length} white cells are connected.`);
    }
  }

  const totalLetters = data.entries.reduce((sum, e) => sum + e.answer.length, 0);
  const crossings = totalLetters - whiteCells.length;

  return {
    name: labelName,
    size: `${size}x${size}`,
    wordCount: data.entries.length,
    crossings,
    errors,
  };
}

function hashSeed(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canPlace(grid, size, word, row, col, dir) {
  const dr = dir === 'D' ? 1 : 0;
  const dc = dir === 'A' ? 1 : 0;
  if (row < 0 || col < 0 || row + dr * (word.length - 1) >= size || col + dc * (word.length - 1) >= size) {
    return -1;
  }
  const br = row - dr;
  const bc = col - dc;
  if (br >= 0 && br < size && bc >= 0 && bc < size && grid[br][bc] !== '#') return -1;
  const ar = row + dr * word.length;
  const ac = col + dc * word.length;
  if (ar >= 0 && ar < size && ac >= 0 && ac < size && grid[ar][ac] !== '#') return -1;

  let crossings = 0;
  for (let i = 0; i < word.length; i++) {
    const r = row + dr * i;
    const c = col + dc * i;
    const existing = grid[r][c];
    if (existing === word[i]) {
      const sr1 = r - dr;
      const sc1 = c - dc;
      const sr2 = r + dr;
      const sc2 = c + dc;
      if (sr1 >= 0 && sr1 < size && sc1 >= 0 && sc1 < size && grid[sr1][sc1] !== '#') return -1;
      if (sr2 >= 0 && sr2 < size && sc2 >= 0 && sc2 < size && grid[sr2][sc2] !== '#') return -1;
      crossings++;
    } else if (existing !== '#') {
      return -1;
    } else {
      const pr1 = r - dc;
      const pc1 = c - dr;
      const pr2 = r + dc;
      const pc2 = c + dr;
      if (pr1 >= 0 && pr1 < size && pc1 >= 0 && pc1 < size && grid[pr1][pc1] !== '#') return -1;
      if (pr2 >= 0 && pr2 < size && pc2 >= 0 && pc2 < size && grid[pr2][pc2] !== '#') return -1;
    }
  }
  return crossings;
}

function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function generateDailyForValidation(bank, dateKey) {
  const size = 11;
  const trials = 40;
  const rng = mulberry32(hashSeed(`pokegrid-daily-v1:${dateKey}`));
  const candidates = bank.filter((c) => c.answer.length <= size);
  const priorityCandidates = candidates.filter((c) => c.championsPriority);
  const generalCandidates = candidates.filter((c) => !c.championsPriority);
  const longSeeds = (priorityCandidates.length > 0 ? priorityCandidates : candidates).filter(
    (c) => c.answer.length >= 7
  );

  let bestPlaced = [];
  let bestWordCount = -1;
  let bestCrossings = -1;

  for (let t = 0; t < trials; t++) {
    const priorityPool = [...priorityCandidates];
    const generalPool = [...generalCandidates];
    shuffleInPlace(priorityPool, rng);
    shuffleInPlace(generalPool, rng);

    const order = [];
    let pIdx = 0;
    let gIdx = 0;
    while (pIdx < priorityPool.length || gIdx < generalPool.length) {
      if (pIdx < priorityPool.length && (gIdx >= generalPool.length || rng() < 0.62)) {
        order.push(priorityPool[pIdx++]);
      } else {
        order.push(generalPool[gIdx++]);
      }
    }
    if (longSeeds.length > 0) {
      const seed = longSeeds[Math.floor(rng() * longSeeds.length)];
      const idx = order.indexOf(seed);
      if (idx > 0) {
        order.splice(idx, 1);
        order.unshift(seed);
      }
    }

    const grid = Array.from({ length: size }, () => Array(size).fill('#'));
    const seed = order[0];
    const d0 = rng() < 0.5 ? 'A' : 'D';
    const maxR = d0 === 'D' ? size - seed.answer.length : size - 1;
    const maxC = d0 === 'A' ? size - seed.answer.length : size - 1;
    const mid = Math.floor(size / 2);
    const r0 = d0 === 'A' ? Math.max(0, Math.min(maxR, mid + Math.floor(rng() * 5) - 2)) : Math.floor(rng() * (maxR + 1));
    const c0 = d0 === 'D' ? Math.max(0, Math.min(maxC, mid + Math.floor(rng() * 5) - 2)) : Math.floor(rng() * (maxC + 1));

    const dr0 = d0 === 'D' ? 1 : 0;
    const dc0 = d0 === 'A' ? 1 : 0;
    for (let i = 0; i < seed.answer.length; i++) {
      grid[r0 + dr0 * i][c0 + dc0 * i] = seed.answer[i];
    }

    const placed = [{ ...seed, row: r0, col: c0, direction: d0 }];
    const remaining = order.slice(1);
    let totalCrossings = 0;

    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < remaining.length; i++) {
        const concept = remaining[i];
        let bestPos = null;
        for (const dir of ['A', 'D']) {
          for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
              const cr = canPlace(grid, size, concept.answer, r, c, dir);
              if (cr >= 1) {
                const dist = Math.abs(r - mid) + Math.abs(c - mid);
                if (!bestPos || cr > bestPos.cr || (cr === bestPos.cr && dist < bestPos.dist)) {
                  bestPos = { row: r, col: c, dir, cr, dist };
                }
              }
            }
          }
        }
        if (bestPos) {
          const dr = bestPos.dir === 'D' ? 1 : 0;
          const dc = bestPos.dir === 'A' ? 1 : 0;
          for (let k = 0; k < concept.answer.length; k++) {
            grid[bestPos.row + dr * k][bestPos.col + dc * k] = concept.answer[k];
          }
          placed.push({ ...concept, row: bestPos.row, col: bestPos.col, direction: bestPos.dir });
          totalCrossings += bestPos.cr;
          remaining.splice(i, 1);
          i--;
          changed = true;
        }
      }
    }

    if (placed.length > bestWordCount || (placed.length === bestWordCount && totalCrossings > bestCrossings)) {
      bestWordCount = placed.length;
      bestCrossings = totalCrossings;
      bestPlaced = placed;
    }
  }

  return {
    id: `daily-${dateKey}`,
    title: 'Daily Challenge',
    size,
    entries: bestPlaced,
  };
}

let hasFailure = false;
console.log('Validating concept bank (src/data/conceptBank.json)...\n');
const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
const bankErrors = [];
const seenAnswers = new Set();

if (!Array.isArray(bank) || bank.length < 380) {
  bankErrors.push('conceptBank.json must be an array of at least 380 concepts.');
} else {
  for (const [idx, item] of bank.entries()) {
    const label = `Bank #${idx + 1} (${item.answer ?? 'UNKNOWN'})`;
    if (!item.answer || !/^[A-Z]{3,11}$/.test(item.answer)) {
      bankErrors.push(`${label}: answer must be uppercase A-Z, length 3..11.`);
    } else if (seenAnswers.has(item.answer)) {
      bankErrors.push(`${label}: duplicate answer.`);
    } else {
      seenAnswers.add(item.answer);
    }
    if (!VALID_CATEGORIES.has(item.category)) {
      bankErrors.push(`${label}: invalid category '${item.category}'.`);
    }
    for (const field of ['badge', 'clue', 'hint', 'studyNote']) {
      if (!item[field] || typeof item[field] !== 'string' || !item[field].trim()) {
        bankErrors.push(`${label}: missing or empty '${field}'.`);
      }
    }
    if (item.notableLabel !== undefined || item.notablePokemon !== undefined) {
      if (!VALID_NOTABLE_LABELS.has(item.notableLabel)) {
        bankErrors.push(`${label}: invalid or missing notableLabel '${item.notableLabel}'.`);
      }
      if (
        !Array.isArray(item.notablePokemon) ||
        item.notablePokemon.length === 0 ||
        item.notablePokemon.some((p) => typeof p !== 'string' || !p.trim())
      ) {
        bankErrors.push(`${label}: notablePokemon must be a non-empty array of strings.`);
      }
    }
  }
}

if (bankErrors.length > 0) {
  hasFailure = true;
  console.error('FAIL  conceptBank.json');
  for (const err of bankErrors) console.error(`  - ${err}`);
} else {
  console.log(`PASS  conceptBank.json | ${bank.length} unique competitive concepts`);
}

console.log('\nSmoke-testing 7 consecutive daily seeded puzzles...\n');
const testDates = [
  '2026-12-10',
  '2026-12-11',
  '2026-12-12',
  '2026-12-13',
  '2026-12-14',
  '2026-12-15',
  '2026-12-16',
];
for (const dateKey of testDates) {
  const daily = generateDailyForValidation(bank, dateKey);
  const res = validatePuzzleData(daily, `Daily (${dateKey})`);
  if (res.wordCount < 8) {
    res.errors.push(`Expected at least 8 words, got ${res.wordCount}.`);
  }
  if (res.errors.length > 0) {
    hasFailure = true;
    console.error(`FAIL  ${res.name}`);
    for (const err of res.errors) console.error(`  - ${err}`);
  } else {
    console.log(`PASS  ${res.name} | ${res.size} | ${res.wordCount} words | ${res.crossings} crossings`);
  }
}

console.log('\nValidating procedural 2v2 Doubles battle generator...\n');
const battleBundle = await esbuild.build({
  stdin: {
    contents: `
      export {
        generateTurnOrderScenario,
        generateBestPlayScenario,
        getDailyTurnOrderScenario,
        getDailyBestPlayScenario,
      } from './src/engine/battleGenerator.ts';
      export { CHAMPIONS_ROSTER } from './src/data/championsRoster.ts';
      export { resolveTurnOrder, resolveTurnTiers } from './src/engine/battleEngine.ts';
    `,
    resolveDir: path.resolve(__dirname, '..'),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'esm',
});
const battleMod = await import(
  `data:text/javascript;base64,${Buffer.from(battleBundle.outputFiles[0].text).toString('base64')}`
);
const {
  generateTurnOrderScenario,
  generateBestPlayScenario,
  getDailyTurnOrderScenario,
  getDailyBestPlayScenario,
  CHAMPIONS_ROSTER,
  resolveTurnOrder,
  resolveTurnTiers,
} = battleMod;

const spoilerTerms = [
  'Doodle', 'Slow Start', 'Huge Power', 'Flash Fire', 'Storm Drain',
  'Covert Cloak', 'Prankster', 'Armor Tail', 'Good as Gold', 'Trick Room',
  'Tailwind', 'Haze', 'Fake Out', 'Grassy Glide', 'Sucker Punch',
];
const battleErrors = [];
for (const mon of CHAMPIONS_ROSTER) {
  if (typeof mon.baseSpeed !== 'number' || mon.baseSpeed <= 0) {
    battleErrors.push(`Roster '${mon.species}': missing valid baseSpeed.`);
  }
}
const samples = [];

for (const dateKey of testDates) {
  samples.push(getDailyTurnOrderScenario(dateKey));
  samples.push(getDailyBestPlayScenario(dateKey));
}

const diffs = ['Easy', 'Medium', 'Hard'];
for (const d of diffs) {
  for (let i = 1; i <= 10; i++) {
    samples.push(generateTurnOrderScenario(`smoke-${i}`, d, `Turn Order · ${d} #${i}`));
    samples.push(generateBestPlayScenario(`smoke-${i}`, d, `Tactical Read · ${d} #${i}`));
  }
}

for (const sc of samples) {
  const label = `Scenario '${sc.id}'`;
  for (const term of spoilerTerms) {
    if (sc.title.includes(term)) {
      battleErrors.push(`${label}: title '${sc.title}' contains spoiler term '${term}'.`);
    }
  }

  const allies = sc.actors.filter((a) => a.side === 'ally');
  const foes = sc.actors.filter((a) => a.side === 'foe');
  const uniqueSpecies = new Set(sc.actors.map((a) => a.species));
  if (sc.actors.length !== 4 || allies.length !== 2 || foes.length !== 2 || uniqueSpecies.size !== 4) {
    battleErrors.push(`${label}: must have 4 distinct species (2 allies, 2 foes).`);
  }

  if (sc.mode === 'turn-order') {
    if (sc.actors.some((a) => !a.selectedMove)) {
      battleErrors.push(`${label}: turn-order scenario missing selectedMove.`);
    } else {
      const steps = resolveTurnOrder(sc.actors, sc.field);
      if (steps.length !== 4) {
        battleErrors.push(`${label}: expected 4 steps, got ${steps.length}.`);
      }
      const hiddenTiers = resolveTurnTiers(sc.actors, sc.field, false);
      if (hiddenTiers.length < 2) {
        battleErrors.push(`${label}: expected >= 2 hidden Speed tiers, got ${hiddenTiers.length}.`);
      }
      const revealedTiers = resolveTurnTiers(sc.actors, sc.field, true);
      if (revealedTiers.length !== 4) {
        battleErrors.push(`${label}: expected 4 revealed Speed tiers, got ${revealedTiers.length}.`);
      }
      for (let i = 1; i < steps.length; i++) {
        if (
          steps[i].effectivePriority === steps[i - 1].effectivePriority &&
          steps[i].effectiveSpeed === steps[i - 1].effectiveSpeed
        ) {
          battleErrors.push(
            `${label}: Speed tie between ${steps[i - 1].species} and ${steps[i].species}.`
          );
        }
      }
    }
  } else if (sc.commandMode === 'dual') {
    const a1 = sc.actors.find((a) => a.slot === 'ally-1');
    const a2 = sc.actors.find((a) => a.slot === 'ally-2');
    if (!a1 || a1.moves?.length !== 4 || !a2 || a2.moves?.length !== 4) {
      battleErrors.push(`${label}: dual commandMode requires 4 moves on both ally-1 and ally-2.`);
    } else if (!Array.isArray(sc.validTurnSolutions) || sc.validTurnSolutions.length === 0) {
      battleErrors.push(`${label}: dual commandMode missing validTurnSolutions.`);
    } else {
      const m1Map = new Map(a1.moves.map((m) => [m.id, m]));
      const m2Map = new Map(a2.moves.map((m) => [m.id, m]));
      for (const sol of sc.validTurnSolutions) {
        const m1 = m1Map.get(sol.ally1.moveId);
        const m2 = m2Map.get(sol.ally2.moveId);
        if (!m1) battleErrors.push(`${label}: invalid ally1 moveId '${sol.ally1.moveId}'.`);
        if (!m2) battleErrors.push(`${label}: invalid ally2 moveId '${sol.ally2.moveId}'.`);
        if (m1 && (m1.target === 'single-foe' || m1.target === 'ally') && !sol.ally1.targetSlot) {
          battleErrors.push(`${label}: missing ally1 targetSlot for '${sol.ally1.moveId}'.`);
        }
        if (m2 && (m2.target === 'single-foe' || m2.target === 'ally') && !sol.ally2.targetSlot) {
          battleErrors.push(`${label}: missing ally2 targetSlot for '${sol.ally2.moveId}'.`);
        }
        if (m1?.id === 'earthquake') {
          const immuneFoe = foes.find((f) => f.ability === 'Levitate' || f.types.includes('Flying'));
          if (immuneFoe) {
            battleErrors.push(`${label}: dual Earthquake sweep includes immune foe ${immuneFoe.species}.`);
          }
        }
        if (m2?.id === 'dragon-energy') {
          const fairyFoe = foes.find((f) => f.types.includes('Fairy'));
          if (fairyFoe) {
            battleErrors.push(`${label}: Dragon Energy sweep includes immune Fairy foe ${fairyFoe.species}.`);
          }
        }
        if (m2?.id === 'heat-wave') {
          const ffFoe = foes.find((f) => f.ability === 'Flash Fire');
          if (ffFoe) {
            battleErrors.push(`${label}: Heat Wave sweep includes Flash Fire foe ${ffFoe.species}.`);
          }
        }
      }
    }
  } else {
    if (sc.allyPartnerAction && sc.allyPartnerAction.includes('Earthquake')) {
      const immuneFoe = foes.find((f) => f.ability === 'Levitate' || f.types.includes('Flying'));
      if (immuneFoe) {
        battleErrors.push(`${label}: partner Earthquake includes immune foe ${immuneFoe.species}.`);
      }
    }
    const controlled = sc.actors.find((a) => a.slot === sc.controlledSlot);
    if (!controlled || !Array.isArray(controlled.moves) || controlled.moves.length !== 4) {
      battleErrors.push(`${label}: best-play must have 4 moves on controlled actor.`);
    } else {
      const moveMap = new Map(controlled.moves.map((m) => [m.id, m]));
      if (!Array.isArray(sc.validSolutions) || sc.validSolutions.length === 0) {
        battleErrors.push(`${label}: missing validSolutions.`);
      } else {
        for (const sol of sc.validSolutions) {
          const m = moveMap.get(sol.moveId);
          if (!m) {
            battleErrors.push(`${label}: validSolution moveId '${sol.moveId}' not found.`);
          } else if ((m.target === 'single-foe' || m.target === 'ally') && !sol.targetSlot) {
            battleErrors.push(`${label}: missing targetSlot for '${sol.moveId}'.`);
          }
          if (sol.targetSlot && !sc.actors.some((a) => a.slot === sol.targetSlot)) {
            battleErrors.push(`${label}: invalid targetSlot '${sol.targetSlot}'.`);
          }
        }
      }
    }
  }
}

if (battleErrors.length > 0) {
  hasFailure = true;
  console.error('FAIL  battleGenerator.ts');
  for (const err of battleErrors) console.error(`  - ${err}`);
} else {
  console.log(
    `PASS  battleGenerator.ts | ${CHAMPIONS_ROSTER.length} Champions roster mons | ${samples.length} generated 2v2 puzzles verified`
  );
}

if (hasFailure) {
  console.error('\nValidation failed.');
  process.exit(1);
}
console.log('\nConcept bank, daily crosswords, and battle puzzles verified cleanly.');
