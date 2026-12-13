export type Direction = 'A' | 'D';

export type Category = 'priority' | 'ability' | 'immunity' | 'mechanic';

export type NotableLabel = 'Signature' | 'Notable Users' | 'Key Learners';

export interface PuzzleEntry {
  answer: string;
  row: number;
  col: number;
  direction: Direction;
  category: Category;
  badge: string;
  clue: string;
  hint: string;
  studyNote: string;
  notableLabel?: NotableLabel;
  notablePokemon?: string[];
}

export interface PuzzleData {
  id: string;
  title: string;
  subtitle: string;
  difficulty: 'Daily' | 'Beginner' | 'Intermediate' | 'Advanced' | 'Custom';
  size: number;
  designLesson: string;
  entries: PuzzleEntry[];
}

export interface CompiledEntry extends PuzzleEntry {
  id: string; // e.g., "4A" or "1D"
  number: number;
  cells: Array<{ row: number; col: number }>;
}

export interface GridCell {
  row: number;
  col: number;
  isBlock: boolean;
  solution: string; // '#' for block, 'A'-'Z' for letter
  number: number | null;
  acrossEntryId: string | null;
  downEntryId: string | null;
}

export interface ComputedPuzzle {
  data: PuzzleData;
  grid: GridCell[][];
  entriesById: Record<string, CompiledEntry>;
  across: CompiledEntry[];
  down: CompiledEntry[];
}

export type CellStatus = 'none' | 'correct' | 'wrong' | 'revealed';

export interface PuzzleProgress {
  puzzleId: string;
  values: Record<string, string>; // key: `${row},${col}` -> letter
  status: Record<string, CellStatus>; // key: `${row},${col}` -> check/reveal status
  elapsedSeconds: number;
  hintsUsed: number;
  revealedHints: string[]; // entry IDs whose hint was toggled
  revealedNotes: string[]; // entry IDs whose study note was manually peeked
  solved: boolean;
}

export type TermMastery = 'mastered' | 'review' | 'in-progress';

export interface TermStudyRecord {
  answer: string;
  category: Category;
  badge: string;
  clue: string;
  studyNote: string;
  notableLabel?: NotableLabel;
  notablePokemon?: string[];
  lastPuzzleId: string;
  lastPuzzleTitle: string;
  lastEntryId: string;
  lastPlayedAt: number;
  solvedInPuzzleIds: string[];
  cleanSolvePuzzleIds: string[];
  hintedPuzzleIds: string[];
  revealedPuzzleIds: string[];
  wrongCheckPuzzleIds: string[];
  peekedNotePuzzleIds: string[];
}

export type BattleMode = 'turn-order' | 'best-play';

export type BattleDifficulty = 'Easy' | 'Medium' | 'Hard';

export type PokemonSlotId = 'ally-1' | 'ally-2' | 'foe-1' | 'foe-2';

export type MoveCategory = 'Physical' | 'Special' | 'Status';

export type MoveTargetType = 'single-foe' | 'all-foes' | 'all-adjacent' | 'ally' | 'self' | 'field';

export type BattleStatus = 'PAR' | 'BRN' | 'PSN' | 'SLP';

export interface BattleMove {
  id: string;
  name: string;
  type: string;
  category: MoveCategory;
  power: number | null;
  accuracy: number | null;
  priority: number;
  target: MoveTargetType;
  note?: string;
}

export interface BattleActor {
  slot: PokemonSlotId;
  side: 'ally' | 'foe';
  species: string;
  types: string[];
  hpPercent: number;
  level: number;
  baseSpeed?: number;
  speedStat: number;
  ability: string;
  item?: string;
  status?: BattleStatus | null;
  teraType?: string;
  statBoosts?: Partial<Record<'Atk' | 'Def' | 'SpA' | 'SpD' | 'Spe', number>>;
  selectedMove?: BattleMove;
  moves?: BattleMove[];
  flags?: {
    unburdenActive?: boolean;
    fullHp?: boolean;
    commanderActive?: boolean;
  };
}

export interface BattleFieldState {
  trickRoom?: boolean;
  weather?: 'Sun' | 'Rain' | 'Sand' | 'Snow' | null;
  terrain?: 'Grassy' | 'Electric' | 'Psychic' | 'Misty' | null;
  allyTailwind?: boolean;
  foeTailwind?: boolean;
  gravity?: boolean;
}

export interface BattlePlaySolution {
  moveId: string;
  targetSlot?: PokemonSlotId;
}

export interface BattleTurnSolution {
  ally1: BattlePlaySolution;
  ally2: BattlePlaySolution;
}

interface BattleScenarioBase {
  id: string;
  title: string;
  difficulty: BattleDifficulty;
  formatLabel: string;
  conceptTags: string[];
  objective: string;
  setupSummary: string;
  hint: string;
  field: BattleFieldState;
  actors: BattleActor[];
  takeaway: string;
}

export interface TurnOrderScenario extends BattleScenarioBase {
  mode: 'turn-order';
}

export interface BestPlayScenario extends BattleScenarioBase {
  mode: 'best-play';
  commandMode: 'single' | 'dual';
  controlledSlot: 'ally-1' | 'ally-2';
  allyPartnerAction?: string;
  validSolutions: BattlePlaySolution[];
  validTurnSolutions?: BattleTurnSolution[];
  trapFeedback: Record<string, string>;
  winningBreakdown: string[];
}

export type BattleScenario = TurnOrderScenario | BestPlayScenario;

export interface BattleProgress {
  solvedIds: string[];
  cleanSolveIds: string[];
  attemptsById: Record<string, number>;
  hintsUsedById: Record<string, boolean>;
}

export type IssueCategory = 'immunity' | 'ambiguous' | 'damage' | 'ui' | 'other';

export interface PuzzleIssueReport {
  id: string;
  createdAt: number;
  category: IssueCategory;
  note: string;
  scenarioId: string;
  title: string;
  mode: BattleMode;
  difficulty: BattleDifficulty;
  snapshot: BattleScenario;
}
