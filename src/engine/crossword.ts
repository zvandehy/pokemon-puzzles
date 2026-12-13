import type {
  Category,
  CompiledEntry,
  ComputedPuzzle,
  Direction,
  GridCell,
  PuzzleData,
  PuzzleProgress,
} from '../types';

export const CATEGORY_LABELS: Record<Category, string> = {
  priority: 'Priority & Speed',
  ability: 'Abilities',
  immunity: 'Immunities & Types',
  mechanic: 'Hazards & Mechanics',
};

export function cellKey(row: number, col: number): string {
  return `${row},${col}`;
}

/**
 * Compiles a declarative PuzzleData JSON into a 2D grid with standard crossword
 * numbering (top-to-bottom, left-to-right) and fast cell-to-entry maps.
 */
export function compilePuzzle(data: PuzzleData): ComputedPuzzle {
  const { size, entries } = data;

  const grid: GridCell[][] = Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, col) => ({
      row,
      col,
      isBlock: true,
      solution: '#',
      number: null,
      acrossEntryId: null,
      downEntryId: null,
    }))
  );

  // Place solution letters into cells
  for (const entry of entries) {
    const dr = entry.direction === 'D' ? 1 : 0;
    const dc = entry.direction === 'A' ? 1 : 0;
    for (let i = 0; i < entry.answer.length; i++) {
      const r = entry.row + dr * i;
      const c = entry.col + dc * i;
      if (r >= 0 && r < size && c >= 0 && c < size) {
        grid[r][c].isBlock = false;
        grid[r][c].solution = entry.answer[i];
      }
    }
  }

  // Index starting coordinates by "r,c,D"
  const startMap = new Map<string, typeof entries[number]>();
  for (const entry of entries) {
    startMap.set(`${entry.row},${entry.col},${entry.direction}`, entry);
  }

  // Assign standard crossword numbers in reading order
  let nextNum = 1;
  const across: CompiledEntry[] = [];
  const down: CompiledEntry[] = [];
  const entriesById: Record<string, CompiledEntry> = {};

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const startsAcross = startMap.get(`${r},${c},A`);
      const startsDown = startMap.get(`${r},${c},D`);
      if (!startsAcross && !startsDown) continue;

      const num = nextNum++;
      grid[r][c].number = num;

      if (startsAcross) {
        const id = `${num}A`;
        const cells = Array.from({ length: startsAcross.answer.length }, (_, i) => ({
          row: r,
          col: c + i,
        }));
        for (const cell of cells) {
          grid[cell.row][cell.col].acrossEntryId = id;
        }
        const compiled: CompiledEntry = { ...startsAcross, id, number: num, cells };
        across.push(compiled);
        entriesById[id] = compiled;
      }

      if (startsDown) {
        const id = `${num}D`;
        const cells = Array.from({ length: startsDown.answer.length }, (_, i) => ({
          row: r + i,
          col: c,
        }));
        for (const cell of cells) {
          grid[cell.row][cell.col].downEntryId = id;
        }
        const compiled: CompiledEntry = { ...startsDown, id, number: num, cells };
        down.push(compiled);
        entriesById[id] = compiled;
      }
    }
  }

  return { data, grid, entriesById, across, down };
}

export function isEntrySolved(
  puzzle: ComputedPuzzle,
  progress: PuzzleProgress,
  entryId: string
): boolean {
  const entry = puzzle.entriesById[entryId];
  if (!entry) return false;
  return entry.cells.every(({ row, col }, idx) => {
    const val = progress.values[cellKey(row, col)];
    return val === entry.answer[idx];
  });
}

export function countSolvedEntries(puzzle: ComputedPuzzle, progress: PuzzleProgress): number {
  const all = [...puzzle.across, ...puzzle.down];
  return all.filter((entry) => isEntrySolved(puzzle, progress, entry.id)).length;
}

export function isPuzzleComplete(puzzle: ComputedPuzzle, progress: PuzzleProgress): boolean {
  const all = [...puzzle.across, ...puzzle.down];
  return all.length > 0 && all.every((entry) => isEntrySolved(puzzle, progress, entry.id));
}

export interface DetectedWord {
  id: string;
  number: number;
  answer: string;
  row: number;
  col: number;
  direction: Direction;
  complete: boolean;
}

export interface GridDesignAnalysis {
  words: DetectedWord[];
  cellNumbers: Record<string, number>;
  has180Symmetry: boolean;
  isConnected: boolean;
  twoLetterWords: string[];
  isolatedLetters: number;
  crossings: number;
  whiteCount: number;
  uncheckedPercent: number;
  incompleteLetters: number;
  readyToPlay: boolean;
}

/**
 * Analyzes an arbitrary studio grid ('#' for block, '' for blank white cell, 'A'-'Z' for letter)
 * and computes live crossword design diagnostics.
 */
export function analyzeGridDesign(rawGrid: string[][]): GridDesignAnalysis {
  const size = rawGrid.length;
  const whiteCells: Array<[number, number]> = [];
  let incompleteLetters = 0;

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (rawGrid[r][c] !== '#') {
        whiteCells.push([r, c]);
        if (!/^[A-Z]$/.test(rawGrid[r][c])) {
          incompleteLetters++;
        }
      }
    }
  }

  // 180° rotational symmetry check on block pattern
  let has180Symmetry = true;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const isBlock = rawGrid[r][c] === '#';
      const oppBlock = rawGrid[size - 1 - r][size - 1 - c] === '#';
      if (isBlock !== oppBlock) {
        has180Symmetry = false;
        break;
      }
    }
    if (!has180Symmetry) break;
  }

  // Connectedness via BFS
  let isConnected = whiteCells.length > 0;
  if (whiteCells.length > 0) {
    const visited = new Set<string>([cellKey(whiteCells[0][0], whiteCells[0][1])]);
    const queue: Array<[number, number]> = [whiteCells[0]];
    while (queue.length > 0) {
      const [r, c] = queue.pop()!;
      for (const [dr, dc] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nr = r + dr;
        const nc = c + dc;
        const key = cellKey(nr, nc);
        if (nr >= 0 && nr < size && nc >= 0 && nc < size && rawGrid[nr][nc] !== '#' && !visited.has(key)) {
          visited.add(key);
          queue.push([nr, nc]);
        }
      }
    }
    isConnected = visited.size === whiteCells.length;
  }

  // Detect runs >= 2 and assign standard reading-order numbers
  const acrossStart = new Set<string>();
  const downStart = new Set<string>();
  const inAcross = new Set<string>();
  const inDown = new Set<string>();

  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (rawGrid[r][c] !== '#') {
        const start = c;
        let len = 0;
        while (c < size && rawGrid[r][c] !== '#') {
          len++;
          c++;
        }
        if (len >= 2) {
          acrossStart.add(cellKey(r, start));
          for (let k = start; k < start + len; k++) {
            inAcross.add(cellKey(r, k));
          }
        }
      } else {
        c++;
      }
    }
  }

  for (let c = 0; c < size; c++) {
    let r = 0;
    while (r < size) {
      if (rawGrid[r][c] !== '#') {
        const start = r;
        let len = 0;
        while (r < size && rawGrid[r][c] !== '#') {
          len++;
          r++;
        }
        if (len >= 2) {
          downStart.add(cellKey(start, c));
          for (let k = start; k < start + len; k++) {
            inDown.add(cellKey(k, c));
          }
        }
      } else {
        r++;
      }
    }
  }

  const words: DetectedWord[] = [];
  const cellNumbers: Record<string, number> = {};
  const twoLetterWords: string[] = [];
  let nextNum = 1;

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const key = cellKey(r, c);
      const isA = acrossStart.has(key);
      const isD = downStart.has(key);
      if (!isA && !isD) continue;

      const num = nextNum++;
      cellNumbers[key] = num;

      if (isA) {
        let answer = '';
        let k = c;
        let complete = true;
        while (k < size && rawGrid[r][k] !== '#') {
          const ch = rawGrid[r][k];
          if (/^[A-Z]$/.test(ch)) {
            answer += ch;
          } else {
            answer += '·';
            complete = false;
          }
          k++;
        }
        const id = `${num}A`;
        if (answer.length === 2) twoLetterWords.push(id);
        words.push({ id, number: num, answer, row: r, col: c, direction: 'A', complete });
      }

      if (isD) {
        let answer = '';
        let k = r;
        let complete = true;
        while (k < size && rawGrid[k][c] !== '#') {
          const ch = rawGrid[k][c];
          if (/^[A-Z]$/.test(ch)) {
            answer += ch;
          } else {
            answer += '·';
            complete = false;
          }
          k++;
        }
        const id = `${num}D`;
        if (answer.length === 2) twoLetterWords.push(id);
        words.push({ id, number: num, answer, row: r, col: c, direction: 'D', complete });
      }
    }
  }

  let isolatedLetters = 0;
  let crossings = 0;
  for (const [r, c] of whiteCells) {
    const k = cellKey(r, c);
    const a = inAcross.has(k);
    const d = inDown.has(k);
    if (!a && !d) isolatedLetters++;
    if (a && d) crossings++;
  }

  const uncheckedCount = whiteCells.length - crossings;
  const uncheckedPercent =
    whiteCells.length > 0 ? Math.round((uncheckedCount / whiteCells.length) * 100) : 0;

  const readyToPlay =
    words.length >= 2 &&
    isConnected &&
    isolatedLetters === 0 &&
    incompleteLetters === 0 &&
    crossings >= 1;

  return {
    words,
    cellNumbers,
    has180Symmetry,
    isConnected,
    twoLetterWords,
    isolatedLetters,
    crossings,
    whiteCount: whiteCells.length,
    uncheckedPercent,
    incompleteLetters,
    readyToPlay,
  };
}
