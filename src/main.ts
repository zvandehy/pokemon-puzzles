import './styles.css';
import { compilePuzzle, countSolvedEntries } from './engine/crossword';
import { generateDailyPuzzle, getLocalDateKey } from './engine/dailyGenerator';
import { escapeHtml, formatTime } from './engine/escape';
import { loadCustomPuzzles } from './engine/storage';
import { BattlePuzzleView } from './views/battlePuzzleView';
import { PlayView } from './views/playView';
import { StudyDeckView } from './views/studyDeckView';
import { StudioView } from './views/studioView';
import type { ComputedPuzzle, PuzzleData, PuzzleProgress } from './types';

type ActiveTab = 'play' | 'battle' | 'study' | 'studio';

let activeDailyDateKey = getLocalDateKey();

function getAllCompiledPuzzles(): ComputedPuzzle[] {
  const daily = generateDailyPuzzle(activeDailyDateKey);
  const custom = loadCustomPuzzles();
  return [daily, ...custom].map(compilePuzzle);
}

const panelPlay = document.getElementById('panel-play')!;
const panelBattle = document.getElementById('panel-battle')!;
const panelStudy = document.getElementById('panel-study')!;
const panelStudio = document.getElementById('panel-studio')!;
const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-view]'));

const completeDialog = document.getElementById('complete-dialog') as HTMLDialogElement;
const completeSummary = document.getElementById('complete-summary')!;
const completeStats = document.getElementById('complete-stats')!;
const completeLesson = document.getElementById('complete-lesson')!;

// Progressive enhancement fallback for browsers without native <dialog closedby="any">
if (completeDialog && !('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e: PointerEvent, dlg: HTMLDialogElement) => {
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  completeDialog.addEventListener('pointerdown', (e) => {
    pressedOutside = outside(e, completeDialog);
  });
  completeDialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e, completeDialog)) {
      completeDialog.close();
    }
  });
}

let playView: PlayView;
let battlePuzzleView: BattlePuzzleView;
let studyDeckView: StudyDeckView;
let studioView: StudioView;

function switchTab(next: ActiveTab): void {
  const map: Record<ActiveTab, HTMLElement> = {
    play: panelPlay,
    battle: panelBattle,
    study: panelStudy,
    studio: panelStudio,
  };

  for (const btn of tabButtons) {
    const view = btn.dataset.view as ActiveTab;
    const isActive = view === next;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  }

  for (const [key, panel] of Object.entries(map) as Array<[ActiveTab, HTMLElement]>) {
    const isActive = key === next;
    panel.hidden = !isActive;
    panel.classList.toggle('is-active', isActive);
  }

  playView.setVisible(next === 'play');
  if (next === 'battle') battlePuzzleView.render();
  if (next === 'study') studyDeckView.render();
  if (next === 'studio') studioView.render();
}

function showCompletionModal(puzzle: ComputedPuzzle, progress: PuzzleProgress): void {
  const totalWords = puzzle.across.length + puzzle.down.length;
  const solvedWords = countSolvedEntries(puzzle, progress);

  completeSummary.textContent = `You completed "${puzzle.data.title}" and unlocked every competitive study note in this grid.`;
  completeStats.innerHTML = `
    <div class="diag-box">
      <div class="diag-label">Time</div>
      <div class="diag-value">${escapeHtml(formatTime(progress.elapsedSeconds))}</div>
    </div>
    <div class="diag-box">
      <div class="diag-label">Words</div>
      <div class="diag-value diag-pass">${solvedWords}/${totalWords}</div>
    </div>
    <div class="diag-box">
      <div class="diag-label">Hints Used</div>
      <div class="diag-value">${progress.hintsUsed}</div>
    </div>
  `;
  completeLesson.innerHTML = `<strong>Design Takeaway:</strong> ${escapeHtml(puzzle.data.designLesson)}`;

  completeDialog.showModal();
}

playView = new PlayView(panelPlay, {
  getPuzzles: getAllCompiledPuzzles,
  getDailyDateKey: () => activeDailyDateKey,
  onChangeDailyDate: (nextDateKey) => {
    activeDailyDateKey = nextDateKey;
    playView.selectPuzzle(`daily-${nextDateKey}`);
  },
  onPuzzleCompleted: showCompletionModal,
  onProgressChanged: () => {
    // Keep Study Deck fresh if switched to later
  },
});

battlePuzzleView = new BattlePuzzleView(panelBattle);

studyDeckView = new StudyDeckView(panelStudy, {
  getPuzzles: getAllCompiledPuzzles,
  onJumpToClue: (puzzleId, entryId) => {
    if (puzzleId.startsWith('daily-')) {
      activeDailyDateKey = puzzleId.slice('daily-'.length);
    }
    switchTab('play');
    playView.selectPuzzle(puzzleId, entryId);
  },
  onGoToPlay: () => {
    switchTab('play');
  },
});

studioView = new StudioView(panelStudio, {
  onPlaytestPuzzle: (puzzle) => {
    switchTab('play');
    playView.selectPuzzle(puzzle.id);
  },
});

for (const btn of tabButtons) {
  btn.addEventListener('click', () => {
    const target = btn.dataset.view as ActiveTab;
    if (target) switchTab(target);
  });
}

document.getElementById('btn-modal-study')?.addEventListener('click', () => {
  completeDialog.close();
  switchTab('study');
});

document.getElementById('btn-modal-studio')?.addEventListener('click', () => {
  completeDialog.close();
  switchTab('studio');
});

// Initial render of Study & Studio isn't needed until tab switch, PlayView already rendered
playView.setVisible(true);
