import conceptBankRaw from '../data/conceptBank.json';
import type { Category, Direction, NotableLabel, PuzzleData, PuzzleEntry } from '../types';

export interface BankConcept {
  answer: string;
  category: Category;
  badge: string;
  clue: string;
  hint: string;
  studyNote: string;
  notableLabel?: NotableLabel;
  notablePokemon?: string[];
  championsPriority?: boolean;
}

const CONCEPT_BANK = conceptBankRaw as BankConcept[];
const CONCEPT_BY_ANSWER = new Map<string, BankConcept>(CONCEPT_BANK.map((c) => [c.answer, c]));
const DAILY_CACHE = new Map<string, PuzzleData>();

export function getConceptMeta(answer: string): BankConcept | undefined {
  return CONCEPT_BY_ANSWER.get(answer);
}

export function getLocalDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDateLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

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

function canPlace(
  grid: string[][],
  size: number,
  word: string,
  row: number,
  col: number,
  dir: Direction
): number {
  const dr = dir === 'D' ? 1 : 0;
  const dc = dir === 'A' ? 1 : 0;

  if (row < 0 || col < 0 || row + dr * (word.length - 1) >= size || col + dc * (word.length - 1) >= size) {
    return -1;
  }

  // Cell immediately before and after word must be empty/out-of-bounds so words never merge
  const br = row - dr;
  const bc = col - dc;
  if (br >= 0 && br < size && bc >= 0 && bc < size && grid[br][bc] !== '#') {
    return -1;
  }
  const ar = row + dr * word.length;
  const ac = col + dc * word.length;
  if (ar >= 0 && ar < size && ac >= 0 && ac < size && grid[ar][ac] !== '#') {
    return -1;
  }

  let crossings = 0;
  for (let i = 0; i < word.length; i++) {
    const r = row + dr * i;
    const c = col + dc * i;
    const existing = grid[r][c];
    if (existing === word[i]) {
      // Never swallow or overlap an existing collinear word along the same axis
      const sr1 = r - dr;
      const sc1 = c - dc;
      const sr2 = r + dr;
      const sc2 = c + dc;
      if (sr1 >= 0 && sr1 < size && sc1 >= 0 && sc1 < size && grid[sr1][sc1] !== '#') {
        return -1;
      }
      if (sr2 >= 0 && sr2 < size && sc2 >= 0 && sc2 < size && grid[sr2][sc2] !== '#') {
        return -1;
      }
      crossings++;
    } else if (existing !== '#') {
      return -1;
    } else {
      // Newly placed letter must not touch perpendicular neighbors (prevents accidental 2+ runs)
      const pr1 = r - dc;
      const pc1 = c - dr;
      const pr2 = r + dc;
      const pc2 = c + dr;
      if (pr1 >= 0 && pr1 < size && pc1 >= 0 && pc1 < size && grid[pr1][pc1] !== '#') {
        return -1;
      }
      if (pr2 >= 0 && pr2 < size && pc2 >= 0 && pc2 < size && grid[pr2][pc2] !== '#') {
        return -1;
      }
    }
  }

  return crossings;
}

interface PlacedCandidate {
  concept: BankConcept;
  row: number;
  col: number;
  direction: Direction;
}

export function generateDailyPuzzle(dateKey: string): PuzzleData {
  const cached = DAILY_CACHE.get(dateKey);
  if (cached) return cached;

  const size = 11;
  const trials = 40;
  const rng = mulberry32(hashSeed(`pokegrid-daily-v1:${dateKey}`));
  const candidates = CONCEPT_BANK.filter((c) => c.answer.length <= size);
  const priorityCandidates = candidates.filter((c) => c.championsPriority);
  const generalCandidates = candidates.filter((c) => !c.championsPriority);
  const longSeeds = (priorityCandidates.length > 0 ? priorityCandidates : candidates).filter(
    (c) => c.answer.length >= 7
  );

  let bestPlaced: PlacedCandidate[] = [];
  let bestWordCount = -1;
  let bestCrossings = -1;

  const shuffleInPlace = <T,>(arr: T[]): void => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  };

  for (let t = 0; t < trials; t++) {
    const priorityPool = [...priorityCandidates];
    const generalPool = [...generalCandidates];
    shuffleInPlace(priorityPool);
    shuffleInPlace(generalPool);

    // Interleave ~60% Champions Reg M-D priority concepts into the front of the order
    // so daily puzzles consistently spotlight Champions + core competitive mechanics.
    const order: BankConcept[] = [];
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
    const d0: Direction = rng() < 0.5 ? 'A' : 'D';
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

    const placed: PlacedCandidate[] = [{ concept: seed, row: r0, col: c0, direction: d0 }];
    const remaining = order.slice(1);
    let totalCrossings = 0;

    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < remaining.length; i++) {
        const concept = remaining[i];
        let bestPos: { row: number; col: number; dir: Direction; cr: number; dist: number } | null = null;

        for (const dir of ['A', 'D'] as const) {
          for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
              const cr = canPlace(grid, size, concept.answer, r, c, dir);
              if (cr >= 1) {
                const dist = Math.abs(r - mid) + Math.abs(c - mid);
                if (
                  !bestPos ||
                  cr > bestPos.cr ||
                  (cr === bestPos.cr && dist < bestPos.dist)
                ) {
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
          placed.push({
            concept,
            row: bestPos.row,
            col: bestPos.col,
            direction: bestPos.dir,
          });
          totalCrossings += bestPos.cr;
          remaining.splice(i, 1);
          i--;
          changed = true;
        }
      }
    }

    if (
      placed.length > bestWordCount ||
      (placed.length === bestWordCount && totalCrossings > bestCrossings)
    ) {
      bestWordCount = placed.length;
      bestCrossings = totalCrossings;
      bestPlaced = placed;
    }
  }

  const entries: PuzzleEntry[] = bestPlaced.map(({ concept, row, col, direction }) => ({
    answer: concept.answer,
    row,
    col,
    direction,
    category: concept.category,
    badge: concept.badge,
    clue: concept.clue,
    hint: concept.hint,
    studyNote: concept.studyNote,
    ...(concept.notableLabel && concept.notablePokemon
      ? {
          notableLabel: concept.notableLabel,
          notablePokemon: concept.notablePokemon,
        }
      : {}),
  }));

  const puzzle: PuzzleData = {
    id: `daily-${dateKey}`,
    title: 'Daily Challenge',
    subtitle: `${formatDateLabel(dateKey)} · Date-Seeded Grid`,
    difficulty: 'Daily',
    size,
    designLesson: `Date-seeded 11×11 grid for ${formatDateLabel(
      dateKey
    )}: ${entries.length} interlocking entries (${bestCrossings} crossings) packed deterministically in-browser from the competitive concept bank.`,
    entries,
  };

  DAILY_CACHE.set(dateKey, puzzle);
  return puzzle;
}
