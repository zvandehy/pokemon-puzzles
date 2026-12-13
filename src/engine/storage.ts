import type {
  BattleProgress,
  CompiledEntry,
  PuzzleData,
  PuzzleIssueReport,
  PuzzleProgress,
  TermMastery,
  TermStudyRecord,
} from '../types';

const PROGRESS_KEY = 'pokegrid_progress_v1';
const CUSTOM_PUZZLES_KEY = 'pokegrid_custom_puzzles_v1';
const STUDY_HISTORY_KEY = 'pokegrid_study_history_v1';
const BATTLE_PROGRESS_KEY = 'pokegrid_battle_progress_v1';
const ISSUE_REPORTS_KEY = 'pokegrid_issue_reports_v1';

export function createEmptyProgress(puzzleId: string): PuzzleProgress {
  return {
    puzzleId,
    values: {},
    status: {},
    elapsedSeconds: 0,
    hintsUsed: 0,
    revealedHints: [],
    revealedNotes: [],
    solved: false,
  };
}

export function loadAllProgress(): Record<string, PuzzleProgress> {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function loadPuzzleProgress(puzzleId: string): PuzzleProgress {
  const all = loadAllProgress();
  return all[puzzleId] ?? createEmptyProgress(puzzleId);
}

export function savePuzzleProgress(progress: PuzzleProgress): void {
  try {
    const all = loadAllProgress();
    all[progress.puzzleId] = progress;
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(all));
  } catch {
    // Ignore quota or storage restriction errors cleanly
  }
}

export function loadCustomPuzzles(): PuzzleData[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PUZZLES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomPuzzle(puzzle: PuzzleData): void {
  try {
    const existing = loadCustomPuzzles().filter((p) => p.id !== puzzle.id);
    existing.push(puzzle);
    localStorage.setItem(CUSTOM_PUZZLES_KEY, JSON.stringify(existing));
  } catch {
    // Ignore storage errors
  }
}

export function deleteCustomPuzzle(puzzleId: string): void {
  try {
    const remaining = loadCustomPuzzles().filter((p) => p.id !== puzzleId);
    localStorage.setItem(CUSTOM_PUZZLES_KEY, JSON.stringify(remaining));
  } catch {
    // Ignore storage errors
  }
}

export function loadStudyHistory(): Record<string, TermStudyRecord> {
  try {
    const raw = localStorage.getItem(STUDY_HISTORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStudyHistory(history: Record<string, TermStudyRecord>): void {
  try {
    localStorage.setItem(STUDY_HISTORY_KEY, JSON.stringify(history));
  } catch {
    // Ignore quota or storage restriction errors cleanly
  }
}

export function clearStudyHistory(): void {
  try {
    localStorage.removeItem(STUDY_HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
}

function addUnique(list: string[], value: string): void {
  if (!list.includes(value)) list.push(value);
}

export type TermStudyEvent = 'solved' | 'hint' | 'reveal' | 'wrong' | 'peek';

export function recordTermEvent(
  entry: CompiledEntry,
  puzzleId: string,
  puzzleTitle: string,
  event: TermStudyEvent
): void {
  const history = loadStudyHistory();
  const existing = history[entry.answer];
  const record: TermStudyRecord = existing
    ? {
        ...existing,
        category: entry.category,
        badge: entry.badge,
        clue: entry.clue,
        studyNote: entry.studyNote,
        notableLabel: entry.notableLabel ?? existing.notableLabel,
        notablePokemon: entry.notablePokemon ?? existing.notablePokemon,
        lastPuzzleId: puzzleId,
        lastPuzzleTitle: puzzleTitle,
        lastEntryId: entry.id,
        lastPlayedAt: Date.now(),
        solvedInPuzzleIds: [...(existing.solvedInPuzzleIds ?? [])],
        cleanSolvePuzzleIds: [...(existing.cleanSolvePuzzleIds ?? [])],
        hintedPuzzleIds: [...(existing.hintedPuzzleIds ?? [])],
        revealedPuzzleIds: [...(existing.revealedPuzzleIds ?? [])],
        wrongCheckPuzzleIds: [...(existing.wrongCheckPuzzleIds ?? [])],
        peekedNotePuzzleIds: [...(existing.peekedNotePuzzleIds ?? [])],
      }
    : {
        answer: entry.answer,
        category: entry.category,
        badge: entry.badge,
        clue: entry.clue,
        studyNote: entry.studyNote,
        ...(entry.notableLabel && entry.notablePokemon
          ? {
              notableLabel: entry.notableLabel,
              notablePokemon: entry.notablePokemon,
            }
          : {}),
        lastPuzzleId: puzzleId,
        lastPuzzleTitle: puzzleTitle,
        lastEntryId: entry.id,
        lastPlayedAt: Date.now(),
        solvedInPuzzleIds: [],
        cleanSolvePuzzleIds: [],
        hintedPuzzleIds: [],
        revealedPuzzleIds: [],
        wrongCheckPuzzleIds: [],
        peekedNotePuzzleIds: [],
      };

  if (event === 'hint') addUnique(record.hintedPuzzleIds, puzzleId);
  if (event === 'reveal') addUnique(record.revealedPuzzleIds, puzzleId);
  if (event === 'wrong') addUnique(record.wrongCheckPuzzleIds, puzzleId);
  if (event === 'peek') addUnique(record.peekedNotePuzzleIds, puzzleId);

  if (event === 'solved') {
    addUnique(record.solvedInPuzzleIds, puzzleId);
    const usedAid =
      record.hintedPuzzleIds.includes(puzzleId) ||
      record.revealedPuzzleIds.includes(puzzleId) ||
      record.wrongCheckPuzzleIds.includes(puzzleId) ||
      record.peekedNotePuzzleIds.includes(puzzleId);
    if (!usedAid) {
      addUnique(record.cleanSolvePuzzleIds, puzzleId);
    }
  }

  history[entry.answer] = record;
  saveStudyHistory(history);
}

export function getTermMastery(rec: TermStudyRecord): TermMastery {
  if (rec.solvedInPuzzleIds.length === 0) return 'in-progress';
  const lastWasAided =
    rec.hintedPuzzleIds.includes(rec.lastPuzzleId) ||
    rec.revealedPuzzleIds.includes(rec.lastPuzzleId) ||
    rec.wrongCheckPuzzleIds.includes(rec.lastPuzzleId) ||
    rec.peekedNotePuzzleIds.includes(rec.lastPuzzleId);
  if (rec.cleanSolvePuzzleIds.includes(rec.lastPuzzleId) || (rec.cleanSolvePuzzleIds.length > 0 && !lastWasAided)) {
    return 'mastered';
  }
  return 'review';
}

export function createEmptyBattleProgress(): BattleProgress {
  return {
    solvedIds: [],
    cleanSolveIds: [],
    attemptsById: {},
    hintsUsedById: {},
  };
}

export function loadBattleProgress(): BattleProgress {
  try {
    const raw = localStorage.getItem(BATTLE_PROGRESS_KEY);
    if (!raw) return createEmptyBattleProgress();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return createEmptyBattleProgress();
    return {
      solvedIds: Array.isArray(parsed.solvedIds) ? parsed.solvedIds : [],
      cleanSolveIds: Array.isArray(parsed.cleanSolveIds) ? parsed.cleanSolveIds : [],
      attemptsById: parsed.attemptsById && typeof parsed.attemptsById === 'object' ? parsed.attemptsById : {},
      hintsUsedById: parsed.hintsUsedById && typeof parsed.hintsUsedById === 'object' ? parsed.hintsUsedById : {},
    };
  } catch {
    return createEmptyBattleProgress();
  }
}

export function saveBattleProgress(progress: BattleProgress): void {
  try {
    localStorage.setItem(BATTLE_PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadIssueReports(): PuzzleIssueReport[] {
  try {
    const raw = localStorage.getItem(ISSUE_REPORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveIssueReport(report: PuzzleIssueReport): void {
  try {
    const existing = loadIssueReports().filter((r) => r.id !== report.id);
    existing.unshift(report);
    localStorage.setItem(ISSUE_REPORTS_KEY, JSON.stringify(existing.slice(0, 50)));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearIssueReports(): void {
  try {
    localStorage.removeItem(ISSUE_REPORTS_KEY);
  } catch {
    // Ignore storage errors
  }
}
