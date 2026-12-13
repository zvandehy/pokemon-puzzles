import {
  CATEGORY_LABELS,
  cellKey,
  countSolvedEntries,
  isEntrySolved,
  isPuzzleComplete,
} from '../engine/crossword';
import { formatDateLabel, getLocalDateKey, shiftDateKey } from '../engine/dailyGenerator';
import { escapeHtml, formatTime } from '../engine/escape';
import { renderPokeChip } from '../engine/sprites';
import {
  createEmptyProgress,
  loadPuzzleProgress,
  loadStudyHistory,
  recordTermEvent,
  savePuzzleProgress,
} from '../engine/storage';
import type { ComputedPuzzle, Direction, PuzzleProgress } from '../types';

export interface PlayViewCallbacks {
  getPuzzles: () => ComputedPuzzle[];
  getDailyDateKey: () => string;
  onChangeDailyDate: (nextDateKey: string) => void;
  onPuzzleCompleted: (puzzle: ComputedPuzzle, progress: PuzzleProgress) => void;
  onProgressChanged: () => void;
}

export class PlayView {
  private container: HTMLElement;
  private callbacks: PlayViewCallbacks;
  private activePuzzleId = '';
  private activeRow = 0;
  private activeCol = 0;
  private activeDir: Direction = 'A';
  private progress: PuzzleProgress = createEmptyProgress('');
  private timerHandle: number | null = null;
  private isVisible = true;

  constructor(container: HTMLElement, callbacks: PlayViewCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    const list = this.callbacks.getPuzzles();
    if (list.length > 0) {
      this.selectPuzzle(list[0].data.id);
    }
    this.startTimer();
  }

  public setVisible(visible: boolean): void {
    this.isVisible = visible;
    if (visible) {
      this.render();
    }
  }

  public selectPuzzle(puzzleId: string, focusEntryId?: string): void {
    const puzzles = this.callbacks.getPuzzles();
    const target = puzzles.find((p) => p.data.id === puzzleId) ?? puzzles[0];
    if (!target) return;

    this.activePuzzleId = target.data.id;
    this.progress = loadPuzzleProgress(this.activePuzzleId);

    if (focusEntryId && target.entriesById[focusEntryId]) {
      const entry = target.entriesById[focusEntryId];
      this.activeRow = entry.row;
      this.activeCol = entry.col;
      this.activeDir = entry.direction;
    } else {
      const firstEntry = target.across[0] ?? target.down[0];
      if (firstEntry) {
        this.activeRow = firstEntry.row;
        this.activeCol = firstEntry.col;
        this.activeDir = firstEntry.direction;
      }
    }

    this.render();
  }

  public refresh(): void {
    const puzzles = this.callbacks.getPuzzles();
    if (!puzzles.some((p) => p.data.id === this.activePuzzleId) && puzzles[0]) {
      this.selectPuzzle(puzzles[0].data.id);
    } else {
      this.render();
    }
  }

  private getCurrentPuzzle(): ComputedPuzzle | undefined {
    return this.callbacks.getPuzzles().find((p) => p.data.id === this.activePuzzleId);
  }

  private startTimer(): void {
    if (this.timerHandle !== null) window.clearInterval(this.timerHandle);
    this.timerHandle = window.setInterval(() => {
      if (!this.isVisible || this.progress.solved) return;
      const puzzle = this.getCurrentPuzzle();
      if (!puzzle) return;
      this.progress.elapsedSeconds += 1;
      savePuzzleProgress(this.progress);
      const timerEl = this.container.querySelector<HTMLElement>('[data-role="timer"]');
      if (timerEl) {
        timerEl.textContent = formatTime(this.progress.elapsedSeconds);
      }
    }, 1000);
  }

  private getActiveEntryId(puzzle: ComputedPuzzle): string | null {
    const cell = puzzle.grid[this.activeRow]?.[this.activeCol];
    if (!cell || cell.isBlock) return null;
    if (this.activeDir === 'A') {
      return cell.acrossEntryId ?? cell.downEntryId;
    }
    return cell.downEntryId ?? cell.acrossEntryId;
  }

  private syncDirectionToCell(puzzle: ComputedPuzzle): void {
    const cell = puzzle.grid[this.activeRow]?.[this.activeCol];
    if (!cell || cell.isBlock) return;
    if (this.activeDir === 'A' && !cell.acrossEntryId && cell.downEntryId) {
      this.activeDir = 'D';
    } else if (this.activeDir === 'D' && !cell.downEntryId && cell.acrossEntryId) {
      this.activeDir = 'A';
    }
  }

  private focusActiveCell(): void {
    const cellEl = this.container.querySelector<HTMLElement>(
      `button.cw-cell[data-row="${this.activeRow}"][data-col="${this.activeCol}"]`
    );
    if (cellEl) {
      cellEl.focus();
      cellEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  private handleCellSelect(row: number, col: number): void {
    const puzzle = this.getCurrentPuzzle();
    if (!puzzle) return;
    const cell = puzzle.grid[row]?.[col];
    if (!cell || cell.isBlock) return;

    if (this.activeRow === row && this.activeCol === col) {
      if (cell.acrossEntryId && cell.downEntryId) {
        this.activeDir = this.activeDir === 'A' ? 'D' : 'A';
      }
    } else {
      this.activeRow = row;
      this.activeCol = col;
      this.syncDirectionToCell(puzzle);
    }

    this.render();
    this.focusActiveCell();
  }

  private stepAlongWord(puzzle: ComputedPuzzle, delta: 1 | -1): boolean {
    const entryId = this.getActiveEntryId(puzzle);
    if (!entryId) return false;
    const entry = puzzle.entriesById[entryId];
    if (!entry) return false;
    const idx = entry.cells.findIndex((c) => c.row === this.activeRow && c.col === this.activeCol);
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < entry.cells.length) {
      this.activeRow = entry.cells[nextIdx].row;
      this.activeCol = entry.cells[nextIdx].col;
      return true;
    }
    return false;
  }

  private handleLetterInput(letter: string): void {
    const puzzle = this.getCurrentPuzzle();
    if (!puzzle) return;
    const key = cellKey(this.activeRow, this.activeCol);
    this.progress.values[key] = letter.toUpperCase();
    if (this.progress.status[key] === 'wrong' || this.progress.status[key] === 'correct') {
      this.progress.status[key] = 'none';
    }

    this.stepAlongWord(puzzle, 1);
    this.commitProgressAndCheckWin(puzzle);
    this.render();
    this.focusActiveCell();
  }

  private handleBackspace(): void {
    const puzzle = this.getCurrentPuzzle();
    if (!puzzle) return;
    const key = cellKey(this.activeRow, this.activeCol);
    if (this.progress.values[key]) {
      delete this.progress.values[key];
      delete this.progress.status[key];
    } else if (this.stepAlongWord(puzzle, -1)) {
      const prevKey = cellKey(this.activeRow, this.activeCol);
      delete this.progress.values[prevKey];
      delete this.progress.status[prevKey];
    }
    savePuzzleProgress(this.progress);
    this.callbacks.onProgressChanged();
    this.render();
    this.focusActiveCell();
  }

  private moveInDirection(puzzle: ComputedPuzzle, dr: number, dc: number): boolean {
    let r = this.activeRow + dr;
    let c = this.activeCol + dc;
    const size = puzzle.data.size;
    while (r >= 0 && r < size && c >= 0 && c < size) {
      if (!puzzle.grid[r][c].isBlock) {
        this.activeRow = r;
        this.activeCol = c;
        this.syncDirectionToCell(puzzle);
        this.render();
        this.focusActiveCell();
        return true;
      }
      r += dr;
      c += dc;
    }
    return false;
  }

  private moveClue(puzzle: ComputedPuzzle, delta: 1 | -1): boolean {
    const all = [...puzzle.across, ...puzzle.down];
    if (all.length === 0) return false;
    const activeId = this.getActiveEntryId(puzzle);
    const idx = all.findIndex((e) => e.id === activeId);
    if (idx === -1) return false;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= all.length) {
      return false; // allow Tab to naturally leave grid at boundaries
    }
    const target = all[nextIdx];
    this.activeRow = target.row;
    this.activeCol = target.col;
    this.activeDir = target.direction;
    this.render();
    this.focusActiveCell();
    return true;
  }

  private getPuzzleDisplayTitle(puzzle: ComputedPuzzle): string {
    if (puzzle.data.id.startsWith('daily-')) {
      return `Daily Challenge (${formatDateLabel(puzzle.data.id.slice('daily-'.length))})`;
    }
    return puzzle.data.title;
  }

  private commitProgressAndCheckWin(puzzle: ComputedPuzzle): void {
    const title = this.getPuzzleDisplayTitle(puzzle);
    const history = loadStudyHistory();
    for (const entry of [...puzzle.across, ...puzzle.down]) {
      if (isEntrySolved(puzzle, this.progress, entry.id)) {
        const rec = history[entry.answer];
        if (!rec || !rec.solvedInPuzzleIds.includes(puzzle.data.id)) {
          recordTermEvent(entry, puzzle.data.id, title, 'solved');
        }
      }
    }

    const wasSolved = this.progress.solved;
    const nowSolved = isPuzzleComplete(puzzle, this.progress);
    if (nowSolved) {
      this.progress.solved = true;
    }
    savePuzzleProgress(this.progress);
    this.callbacks.onProgressChanged();
    if (!wasSolved && nowSolved) {
      this.callbacks.onPuzzleCompleted(puzzle, this.progress);
    }
  }

  private checkCells(cells: Array<{ row: number; col: number }>): void {
    const puzzle = this.getCurrentPuzzle();
    if (!puzzle) return;
    const title = this.getPuzzleDisplayTitle(puzzle);
    for (const { row, col } of cells) {
      const cell = puzzle.grid[row]?.[col];
      if (!cell || cell.isBlock) continue;
      const key = cellKey(row, col);
      const val = this.progress.values[key];
      if (!val) continue;
      if (this.progress.status[key] === 'revealed') continue;
      const isRight = val === cell.solution;
      this.progress.status[key] = isRight ? 'correct' : 'wrong';
      if (!isRight) {
        for (const eid of [cell.acrossEntryId, cell.downEntryId]) {
          if (eid && puzzle.entriesById[eid]) {
            recordTermEvent(puzzle.entriesById[eid], puzzle.data.id, title, 'wrong');
          }
        }
      }
    }
    savePuzzleProgress(this.progress);
    this.render();
    this.focusActiveCell();
  }

  private revealActiveWord(): void {
    const puzzle = this.getCurrentPuzzle();
    if (!puzzle) return;
    const entryId = this.getActiveEntryId(puzzle);
    if (!entryId) return;
    const entry = puzzle.entriesById[entryId];
    if (!entry) return;
    recordTermEvent(entry, puzzle.data.id, this.getPuzzleDisplayTitle(puzzle), 'reveal');
    for (let i = 0; i < entry.cells.length; i++) {
      const { row, col } = entry.cells[i];
      const key = cellKey(row, col);
      this.progress.values[key] = entry.answer[i];
      this.progress.status[key] = 'revealed';
    }
    this.commitProgressAndCheckWin(puzzle);
    this.render();
    this.focusActiveCell();
  }

  private resetPuzzle(): void {
    const puzzle = this.getCurrentPuzzle();
    if (!puzzle) return;
    this.progress = createEmptyProgress(puzzle.data.id);
    savePuzzleProgress(this.progress);
    this.callbacks.onProgressChanged();
    this.render();
    this.focusActiveCell();
  }

  private toggleHint(entryId: string): void {
    const puzzle = this.getCurrentPuzzle();
    if (!this.progress.revealedHints.includes(entryId)) {
      this.progress.revealedHints.push(entryId);
      this.progress.hintsUsed += 1;
      if (puzzle && puzzle.entriesById[entryId]) {
        recordTermEvent(
          puzzle.entriesById[entryId],
          puzzle.data.id,
          this.getPuzzleDisplayTitle(puzzle),
          'hint'
        );
      }
    } else {
      this.progress.revealedHints = this.progress.revealedHints.filter((id) => id !== entryId);
    }
    savePuzzleProgress(this.progress);
    this.render();
    this.focusActiveCell();
  }

  private peekStudyNote(entryId: string): void {
    const puzzle = this.getCurrentPuzzle();
    if (!this.progress.revealedNotes.includes(entryId)) {
      this.progress.revealedNotes.push(entryId);
      savePuzzleProgress(this.progress);
    }
    if (puzzle && puzzle.entriesById[entryId]) {
      recordTermEvent(
        puzzle.entriesById[entryId],
        puzzle.data.id,
        this.getPuzzleDisplayTitle(puzzle),
        'peek'
      );
    }
    this.render();
  }

  public render(): void {
    const puzzles = this.callbacks.getPuzzles();
    const puzzle = this.getCurrentPuzzle();
    if (!puzzle) {
      this.container.innerHTML = '<p>No puzzles available.</p>';
      return;
    }

    const activeEntryId = this.getActiveEntryId(puzzle);
    const activeEntry = activeEntryId ? puzzle.entriesById[activeEntryId] : undefined;
    const allEntries = [...puzzle.across, ...puzzle.down];
    const solvedCount = countSolvedEntries(puzzle, this.progress);

    const activeCellsSet = new Set<string>(
      activeEntry ? activeEntry.cells.map((c) => cellKey(c.row, c.col)) : []
    );

    const hintOpen = activeEntry ? this.progress.revealedHints.includes(activeEntry.id) : false;
    const activeEntrySolved = activeEntry ? isEntrySolved(puzzle, this.progress, activeEntry.id) : false;
    const activeNoteVisible =
      activeEntry && (activeEntrySolved || this.progress.revealedNotes.includes(activeEntry.id));

    const selectorHtml = puzzles
      .map((p) => {
        const prog = p.data.id === puzzle.data.id ? this.progress : loadPuzzleProgress(p.data.id);
        const total = p.across.length + p.down.length;
        const solved = countSolvedEntries(p, prog);
        const pct = total > 0 ? Math.round((solved / total) * 100) : 0;
        const selectedClass = p.data.id === puzzle.data.id ? 'is-selected' : '';
        const isDaily = p.data.difficulty === 'Daily';
        const dailyLabel = isDaily ? formatDateLabel(this.callbacks.getDailyDateKey()) : `${p.data.size}×${p.data.size} · ${total} clues`;
        return `
          <button type="button" class="puzzle-card-btn ${selectedClass}" data-select-puzzle="${escapeHtml(p.data.id)}">
            <div class="puzzle-card-top">
              <span class="puzzle-card-title">${escapeHtml(p.data.title)}</span>
              <span class="diff-badge ${isDaily ? 'is-daily' : ''}">${escapeHtml(p.data.difficulty)}</span>
            </div>
            <div class="puzzle-card-meta">
              <span>${escapeHtml(dailyLabel)}</span>
              <span>${solved}/${total} solved</span>
            </div>
            <div class="progress-track" aria-hidden="true">
              <div class="progress-fill" style="width: ${pct}%"></div>
            </div>
          </button>
        `;
      })
      .join('');

    const isDailyActive = puzzle.data.id.startsWith('daily-');
    const dailyKey = this.callbacks.getDailyDateKey();
    const todayKey = getLocalDateKey();
    const isToday = dailyKey >= todayKey;
    const dailySwitcherHtml = isDailyActive
      ? `
        <div class="daily-bar" aria-label="Daily puzzle date switcher">
          <span class="daily-bar-label">Daily Seed · ${escapeHtml(formatDateLabel(dailyKey))}</span>
          <div class="daily-bar-controls">
            <button type="button" class="btn btn-sm" data-daily-step="-1">← Prev Day</button>
            <input
              type="date"
              class="daily-date-input"
              id="daily-date-picker"
              aria-label="Choose daily puzzle date"
              max="${escapeHtml(todayKey)}"
              value="${escapeHtml(dailyKey)}"
            />
            <button type="button" class="btn btn-sm" data-daily-step="1" ${isToday ? 'disabled' : ''}>Next Day →</button>
            ${!isToday ? `<button type="button" class="btn btn-sm btn-primary" data-daily-today="1">Today</button>` : ''}
          </div>
        </div>
      `
      : '';

    const gridRowsHtml = puzzle.grid
      .map((rowCells) => {
        const colsHtml = rowCells
          .map((cell) => {
            if (cell.isBlock) {
              return `<div class="cw-cell is-block" role="gridcell" aria-hidden="true"></div>`;
            }
            const key = cellKey(cell.row, cell.col);
            const isActive = cell.row === this.activeRow && cell.col === this.activeCol;
            const isInWord = activeCellsSet.has(key);
            const status = this.progress.status[key] ?? 'none';
            const val = this.progress.values[key] ?? '';
            const classes = [
              'cw-cell',
              isInWord ? 'is-in-word' : '',
              isActive ? 'is-active' : '',
              status === 'correct' ? 'is-correct' : '',
              status === 'wrong' ? 'is-wrong' : '',
              status === 'revealed' ? 'is-revealed' : '',
            ]
              .filter(Boolean)
              .join(' ');
            const ariaLabel = `Row ${cell.row + 1} Column ${cell.col + 1}${
              cell.number ? `, Clue ${cell.number}` : ''
            }, ${val ? `Letter ${val}` : 'Blank'}`;

            return `
              <button
                type="button"
                role="gridcell"
                class="${classes}"
                tabindex="${isActive ? '0' : '-1'}"
                data-row="${cell.row}"
                data-col="${cell.col}"
                aria-label="${escapeHtml(ariaLabel)}"
              >
                ${cell.number !== null ? `<span class="cw-cell-num" aria-hidden="true">${cell.number}</span>` : ''}
                <span class="cw-cell-letter" aria-hidden="true">${escapeHtml(val)}</span>
              </button>
            `;
          })
          .join('');
        return `<div role="row" style="display: contents">${colsHtml}</div>`;
      })
      .join('');

    const renderClueList = (entries: typeof puzzle.across) =>
      entries
        .map((entry) => {
          const solved = isEntrySolved(puzzle, this.progress, entry.id);
          const isActive = entry.id === activeEntry?.id;
          return `
            <li>
              <button
                type="button"
                class="clue-item-btn ${isActive ? 'is-active' : ''} ${solved ? 'is-solved' : ''}"
                data-focus-entry="${escapeHtml(entry.id)}"
              >
                <span class="clue-num">${entry.number}</span>
                <span>${escapeHtml(entry.clue)}</span>
                ${solved ? '<span class="clue-check" aria-label="Solved">✓</span>' : ''}
              </button>
            </li>
          `;
        })
        .join('');

    this.container.innerHTML = `
      ${
        puzzles.length > 1
          ? `<div class="puzzle-strip" aria-label="Choose a puzzle">${selectorHtml}</div>`
          : ''
      }

      <div class="play-layout">
        <div class="board-panel">
          ${dailySwitcherHtml}
          ${
            activeEntry
              ? `
                <div class="active-clue-banner">
                  <div class="active-clue-head">
                    <span class="active-clue-tag">
                      ${activeEntry.number} ${activeEntry.direction === 'A' ? 'ACROSS' : 'DOWN'} (${activeEntry.answer.length})
                    </span>
                    <div style="display:flex; gap:0.4rem; align-items:center;">
                      <span class="cat-badge cat-${activeEntry.category}">${escapeHtml(
                        CATEGORY_LABELS[activeEntry.category]
                      )}</span>
                      <button type="button" class="btn btn-sm" data-action="toggle-hint">
                        ${hintOpen ? 'Hide Hint' : 'Study Hint'}
                      </button>
                    </div>
                  </div>
                  <p class="active-clue-text">${escapeHtml(activeEntry.clue)}</p>
                  ${
                    hintOpen
                      ? `<div class="active-hint-box"><strong>Hint:</strong> ${escapeHtml(activeEntry.hint)}</div>`
                      : ''
                  }
                </div>
              `
              : ''
          }

          <div class="grid-wrapper">
            <div
              class="cw-grid"
              role="grid"
              aria-label="${escapeHtml(puzzle.data.title)} crossword grid"
              style="grid-template-columns: repeat(${puzzle.data.size}, minmax(0, 1fr));"
            >
              ${gridRowsHtml}
            </div>
          </div>

          <div class="mobile-input-bar">
            <label for="mobile-letter-input" style="font-size:0.8rem; font-weight:600; white-space:nowrap;">Type cell:</label>
            <input
              id="mobile-letter-input"
              type="text"
              inputmode="text"
              autocomplete="off"
              autocapitalize="characters"
              maxlength="1"
              placeholder="Tap to type A–Z"
            />
          </div>

          <div class="board-toolbar">
            <div class="toolbar-actions">
              <button type="button" class="btn btn-sm" data-action="check-letter">Check Letter</button>
              <button type="button" class="btn btn-sm" data-action="check-word">Check Word</button>
              <button type="button" class="btn btn-sm" data-action="check-puzzle">Check Puzzle</button>
              <button type="button" class="btn btn-sm" data-action="reveal-word">Reveal Word</button>
              <button type="button" class="btn btn-sm btn-ghost" data-action="reset">Reset</button>
            </div>
            <div class="toolbar-stats">
              <span>${solvedCount}/${allEntries.length} solved</span>
              <span data-role="timer" aria-label="Elapsed time">${formatTime(
                this.progress.elapsedSeconds
              )}</span>
            </div>
          </div>
        </div>

        <aside class="side-panel">
          <div class="clues-card">
            <div class="clues-columns">
              <div>
                <h2 class="clue-col-title">Across</h2>
                <ul class="clue-list">${renderClueList(puzzle.across)}</ul>
              </div>
              <div>
                <h2 class="clue-col-title">Down</h2>
                <ul class="clue-list">${renderClueList(puzzle.down)}</ul>
              </div>
            </div>
          </div>

          ${
            activeEntry
              ? `
                <div class="study-insight-card ${activeNoteVisible ? '' : 'is-locked'}">
                  <div class="study-insight-head">
                    <strong style="font-size:0.9rem;">
                      ${
                        activeNoteVisible
                          ? `Study Note · ${escapeHtml(activeEntry.answer)}`
                          : `Study Note Locked (${activeEntry.number} ${
                              activeEntry.direction === 'A' ? 'Across' : 'Down'
                            })`
                      }
                    </strong>
                    <span class="cat-badge cat-${activeEntry.category}">${escapeHtml(activeEntry.badge)}</span>
                  </div>
                  ${
                    activeNoteVisible
                      ? `<p style="margin:0; font-size:0.88rem; color:var(--ink-secondary);">${escapeHtml(
                          activeEntry.studyNote
                        )}</p>
                        ${
                          activeEntry.notablePokemon && activeEntry.notablePokemon.length > 0
                            ? `<div class="notable-pokemon-row">
                                 <span class="notable-label">${escapeHtml(
                                   activeEntry.notableLabel ?? 'Notable Users'
                                 )}:</span>
                                 ${activeEntry.notablePokemon
                                   .map((mon) => renderPokeChip(mon, escapeHtml))
                                   .join('')}
                               </div>`
                            : ''
                        }`
                      : `<div style="display:flex; align-items:center; justify-content:space-between; gap:0.75rem; flex-wrap:wrap;">
                           <p style="margin:0; font-size:0.84rem; color:var(--ink-muted);">Solve this clue to unlock the competitive breakdown, or peek early in study mode.</p>
                           <button type="button" class="btn btn-sm" data-action="peek-note">Show Study Note</button>
                         </div>`
                  }
                </div>
              `
              : ''
          }

          <div class="design-lesson-card">
            <div class="design-lesson-title">Puzzle Design Lesson · ${escapeHtml(puzzle.data.title)}</div>
            <p style="margin:0; font-size:0.85rem; color:var(--ink-secondary);">${escapeHtml(
              puzzle.data.designLesson
            )}</p>
          </div>
        </aside>
      </div>
    `;

    this.bindEvents(puzzle, activeEntry?.id);
  }

  private bindEvents(puzzle: ComputedPuzzle, activeEntryId?: string): void {
    this.container.querySelectorAll<HTMLButtonElement>('[data-select-puzzle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.selectPuzzle;
        if (id) this.selectPuzzle(id);
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('button.cw-cell').forEach((cellBtn) => {
      cellBtn.addEventListener('click', () => {
        const row = Number(cellBtn.dataset.row);
        const col = Number(cellBtn.dataset.col);
        this.handleCellSelect(row, col);
      });

      cellBtn.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (/^[a-zA-Z]$/.test(e.key)) {
          e.preventDefault();
          this.handleLetterInput(e.key);
          return;
        }

        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault();
          this.handleBackspace();
          return;
        }

        if (e.key === ' ') {
          e.preventDefault();
          const cell = puzzle.grid[this.activeRow]?.[this.activeCol];
          if (cell && cell.acrossEntryId && cell.downEntryId) {
            this.activeDir = this.activeDir === 'A' ? 'D' : 'A';
            this.render();
            this.focusActiveCell();
          }
          return;
        }

        if (e.key === 'ArrowRight') {
          if (this.moveInDirection(puzzle, 0, 1)) e.preventDefault();
          return;
        }
        if (e.key === 'ArrowLeft') {
          if (this.moveInDirection(puzzle, 0, -1)) e.preventDefault();
          return;
        }
        if (e.key === 'ArrowDown') {
          if (this.moveInDirection(puzzle, 1, 0)) e.preventDefault();
          return;
        }
        if (e.key === 'ArrowUp') {
          if (this.moveInDirection(puzzle, -1, 0)) e.preventDefault();
          return;
        }

        if (e.key === 'Tab') {
          const moved = this.moveClue(puzzle, e.shiftKey ? -1 : 1);
          if (moved) e.preventDefault();
        }
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-focus-entry]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.focusEntry;
        if (!id) return;
        const entry = puzzle.entriesById[id];
        if (!entry) return;
        this.activeRow = entry.row;
        this.activeCol = entry.col;
        this.activeDir = entry.direction;
        this.render();
        this.focusActiveCell();
      });
    });

    const mobileInput = this.container.querySelector<HTMLInputElement>('#mobile-letter-input');
    if (mobileInput) {
      mobileInput.addEventListener('input', () => {
        const raw = mobileInput.value.replace(/[^a-zA-Z]/g, '');
        mobileInput.value = '';
        if (raw.length > 0) {
          this.handleLetterInput(raw[raw.length - 1]);
        }
      });
      mobileInput.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace') {
          e.preventDefault();
          this.handleBackspace();
        }
      });
    }

    this.container.querySelector('[data-action="toggle-hint"]')?.addEventListener('click', () => {
      if (activeEntryId) this.toggleHint(activeEntryId);
    });

    this.container.querySelector('[data-action="peek-note"]')?.addEventListener('click', () => {
      if (activeEntryId) this.peekStudyNote(activeEntryId);
    });

    this.container.querySelector('[data-action="check-letter"]')?.addEventListener('click', () => {
      this.checkCells([{ row: this.activeRow, col: this.activeCol }]);
    });

    this.container.querySelector('[data-action="check-word"]')?.addEventListener('click', () => {
      if (activeEntryId && puzzle.entriesById[activeEntryId]) {
        this.checkCells(puzzle.entriesById[activeEntryId].cells);
      }
    });

    this.container.querySelector('[data-action="check-puzzle"]')?.addEventListener('click', () => {
      const allCells: Array<{ row: number; col: number }> = [];
      for (const row of puzzle.grid) {
        for (const cell of row) {
          if (!cell.isBlock) allCells.push({ row: cell.row, col: cell.col });
        }
      }
      this.checkCells(allCells);
    });

    this.container.querySelector('[data-action="reveal-word"]')?.addEventListener('click', () => {
      this.revealActiveWord();
    });

    this.container.querySelector('[data-action="reset"]')?.addEventListener('click', () => {
      this.resetPuzzle();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-daily-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.dailyStep);
        const current = this.callbacks.getDailyDateKey();
        const today = getLocalDateKey();
        const next = shiftDateKey(current, delta);
        if (next <= today) {
          this.callbacks.onChangeDailyDate(next);
        }
      });
    });

    const datePicker = this.container.querySelector<HTMLInputElement>('#daily-date-picker');
    datePicker?.addEventListener('change', () => {
      if (!datePicker.value) return;
      const today = getLocalDateKey();
      const chosen = datePicker.value > today ? today : datePicker.value;
      this.callbacks.onChangeDailyDate(chosen);
    });

    this.container.querySelector('[data-daily-today]')?.addEventListener('click', () => {
      this.callbacks.onChangeDailyDate(getLocalDateKey());
    });
  }
}
