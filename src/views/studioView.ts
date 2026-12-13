import { analyzeGridDesign, CATEGORY_LABELS, cellKey } from '../engine/crossword';
import { escapeHtml } from '../engine/escape';
import { saveCustomPuzzle } from '../engine/storage';
import type { Category, PuzzleData, PuzzleEntry } from '../types';

export interface StudioViewCallbacks {
  onPlaytestPuzzle: (puzzle: PuzzleData) => void;
}

interface EntryDraft {
  category: Category;
  badge: string;
  clue: string;
  hint: string;
  studyNote: string;
}

const STARTER_TEMPLATE: PuzzleData = {
  id: 'custom-starter-7x7',
  title: 'Mini Priority & Status Lab',
  subtitle: 'A compact 7×7 starter grid you can tweak, re-clue, and playtest.',
  difficulty: 'Custom',
  size: 7,
  designLesson:
    'Built in Puzzle Studio: 6 interlocking Pokémon terms using a 7×7 spine-and-bridge layout.',
  entries: [
    {
      answer: 'FAKEOUT',
      row: 0,
      col: 0,
      direction: 'A',
      category: 'priority',
      badge: 'Priority +3',
      clue: '+3 priority move that guarantees a flinch on turn 1 (2 words)',
      hint: 'Only works on the user’s very first turn on the field; blocked by Inner Focus',
      studyNote:
        'Fake Out (+3) outpaces Extreme Speed (+2) and Prankster (+1), making it the cornerstone momentum tool in VGC doubles.',
    },
    {
      answer: 'FAIRY',
      row: 0,
      col: 0,
      direction: 'D',
      category: 'immunity',
      badge: '0× vs Dragon',
      clue: 'Type completely immune to Dragon-type attacks',
      hint: 'Flutter Mane and Tapu Koko share this typing',
      studyNote:
        'Fairy-types force Dragon sweepers off Choice-locked Outrage and resist Dark, Fighting, and Bug.',
    },
    {
      answer: 'TOXIC',
      row: 0,
      col: 6,
      direction: 'D',
      category: 'mechanic',
      badge: 'Badly Poisoned',
      clue: 'Status move inflicting escalating poison damage each turn',
      hint: 'Never misses when used by a Poison-type',
      studyNote:
        'Toxic damage rises by 1/16th max HP every turn on the field, punishing passive walls.',
    },
    {
      answer: 'ROAR',
      row: 3,
      col: 0,
      direction: 'A',
      category: 'priority',
      badge: 'Priority -6',
      clue: 'Sound-based -6 priority move that forces the foe to switch',
      hint: 'Blocked by Soundproof and Suction Cups',
      studyNote:
        'Phazing moves like Roar reset opponent stat boosts and rack up Stealth Rock and Spikes chip.',
    },
    {
      answer: 'DRACO',
      row: 2,
      col: 3,
      direction: 'D',
      category: 'mechanic',
      badge: '130 BP Dragon',
      clue: '___ Meteor: 130-BP Dragon nuke that drops the user’s SpA by 2 stages',
      hint: 'Choice Specs users often fire it and pivot out',
      studyNote:
        'Draco Meteor’s -2 SpA recoil encourages hit-and-run play; White Herb or Contrary can turn the drop around.',
    },
    {
      answer: 'SPORE',
      row: 6,
      col: 1,
      direction: 'A',
      category: 'mechanic',
      badge: '100% Sleep',
      clue: '100%-accurate Grass-type sleep move blocked by Grass-types and Safety Goggles',
      hint: 'Amoonguss and Breloom are famous for it',
      studyNote:
        'Spore is blocked by Grass-types, Overcoat, Safety Goggles, Insomnia, and Electric/Misty Terrain.',
    },
  ],
};

export class StudioView {
  private container: HTMLElement;
  private callbacks: StudioViewCallbacks;
  private size = 7;
  private grid: string[][] = [];
  private title = 'My Competitive Grid';
  private subtitle = 'Custom competitive Pokémon study puzzle';
  private designLesson = 'Created in PokéGrid Puzzle Studio.';
  private symmetry180 = true;
  private paintMode: 'letters' | 'blocks' = 'letters';
  private activeRow = 0;
  private activeCol = 0;
  private activeDir: 'A' | 'D' = 'A';
  private drafts: Record<string, EntryDraft> = {};
  private toast: { ok: boolean; text: string } | null = null;

  constructor(container: HTMLElement, callbacks: StudioViewCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.loadPuzzleIntoEditor(STARTER_TEMPLATE);
  }

  private createEmptyGrid(size: number): string[][] {
    return Array.from({ length: size }, () => Array(size).fill(''));
  }

  private loadPuzzleIntoEditor(puzzle: PuzzleData): void {
    this.size = [7, 9, 11].includes(puzzle.size) ? puzzle.size : 9;
    this.title = puzzle.title;
    this.subtitle = puzzle.subtitle;
    this.designLesson = puzzle.designLesson;
    const g = Array.from({ length: this.size }, () => Array(this.size).fill('#'));
    this.drafts = {};

    for (const entry of puzzle.entries) {
      const dr = entry.direction === 'D' ? 1 : 0;
      const dc = entry.direction === 'A' ? 1 : 0;
      for (let i = 0; i < entry.answer.length; i++) {
        const r = entry.row + dr * i;
        const c = entry.col + dc * i;
        if (r >= 0 && r < this.size && c >= 0 && c < this.size) {
          g[r][c] = entry.answer[i];
        }
      }
      const posKey = `${entry.row},${entry.col},${entry.direction}`;
      this.drafts[posKey] = {
        category: entry.category,
        badge: entry.badge,
        clue: entry.clue,
        hint: entry.hint,
        studyNote: entry.studyNote,
      };
    }

    this.grid = g;
    this.activeRow = 0;
    this.activeCol = 0;
    this.toast = null;
  }

  private toggleBlockAt(r: number, c: number): void {
    const nextIsBlock = this.grid[r][c] !== '#';
    this.grid[r][c] = nextIsBlock ? '#' : '';
    if (this.symmetry180) {
      const mr = this.size - 1 - r;
      const mc = this.size - 1 - c;
      if (mr !== r || mc !== c) {
        this.grid[mr][mc] = nextIsBlock ? '#' : '';
      }
    }
    this.toast = null;
    this.render();
  }

  private focusCell(r: number, c: number): void {
    const btn = this.container.querySelector<HTMLElement>(
      `[data-studio-cell="1"][data-row="${r}"][data-col="${c}"]`
    );
    btn?.focus();
  }

  private getDraftForWord(row: number, col: number, direction: 'A' | 'D'): EntryDraft {
    const key = `${row},${col},${direction}`;
    if (!this.drafts[key]) {
      this.drafts[key] = {
        category: 'mechanic',
        badge: 'Custom Concept',
        clue: '',
        hint: '',
        studyNote: '',
      };
    }
    return this.drafts[key];
  }

  private buildPuzzleData(): { puzzle: PuzzleData | null; error?: string } {
    const analysis = analyzeGridDesign(this.grid);
    if (analysis.words.length < 2) {
      return { puzzle: null, error: 'Add at least 2 intersecting words to create a puzzle.' };
    }
    if (!analysis.isConnected) {
      return { puzzle: null, error: 'All white cells must form a single connected component.' };
    }
    if (analysis.isolatedLetters > 0) {
      return {
        puzzle: null,
        error: `${analysis.isolatedLetters} isolated letter cell(s) are not part of any Across or Down word.`,
      };
    }
    if (analysis.incompleteLetters > 0) {
      return {
        puzzle: null,
        error: `Fill in all ${analysis.incompleteLetters} blank white cell(s) with letters A–Z.`,
      };
    }
    if (analysis.crossings < 1) {
      return { puzzle: null, error: 'Words must cross at least once.' };
    }

    const entries: PuzzleEntry[] = analysis.words.map((w) => {
      const draft = this.getDraftForWord(w.row, w.col, w.direction);
      return {
        answer: w.answer,
        row: w.row,
        col: w.col,
        direction: w.direction,
        category: draft.category,
        badge: draft.badge.trim() || CATEGORY_LABELS[draft.category],
        clue: draft.clue.trim() || `Competitive Pokémon term (${w.answer.length} letters)`,
        hint: draft.hint.trim() || `Starts with ${w.answer[0]} (${w.answer.length} letters)`,
        studyNote:
          draft.studyNote.trim() ||
          `Custom study note for ${w.answer}. Edit this in Puzzle Studio to add competitive battle context.`,
      };
    });

    const slug =
      this.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'custom-grid';

    return {
      puzzle: {
        id: `custom-${slug}`,
        title: this.title.trim() || 'My Competitive Grid',
        subtitle: this.subtitle.trim() || 'Custom competitive Pokémon study puzzle',
        difficulty: 'Custom',
        size: this.size,
        designLesson: this.designLesson.trim() || 'Created in PokéGrid Puzzle Studio.',
        entries,
      },
    };
  }

  public render(): void {
    const analysis = analyzeGridDesign(this.grid);

    const gridHtml = this.grid
      .map((rowVals, r) =>
        rowVals
          .map((val, c) => {
            const isBlock = val === '#';
            const num = analysis.cellNumbers[cellKey(r, c)];
            const isActive = r === this.activeRow && c === this.activeCol;
            const classes = [
              'cw-cell',
              isBlock ? 'is-block' : '',
              isActive ? 'is-active' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return `
              <button
                type="button"
                class="${classes}"
                data-studio-cell="1"
                data-row="${r}"
                data-col="${c}"
                aria-label="Studio cell row ${r + 1} col ${c + 1} ${isBlock ? 'blocked' : val || 'empty'}"
              >
                ${!isBlock && num ? `<span class="cw-cell-num" aria-hidden="true">${num}</span>` : ''}
                ${!isBlock ? `<span class="cw-cell-letter" aria-hidden="true">${escapeHtml(val)}</span>` : ''}
              </button>
            `;
          })
          .join('')
      )
      .join('');

    const wordRowsHtml = analysis.words
      .map((w) => {
        const draft = this.getDraftForWord(w.row, w.col, w.direction);
        const posKey = `${w.row},${w.col},${w.direction}`;
        return `
          <div class="word-editor-row" data-pos-key="${escapeHtml(posKey)}">
            <div class="word-editor-head">
              <span class="word-pattern">${w.number} ${w.direction === 'A' ? 'ACROSS' : 'DOWN'} · ${escapeHtml(
          w.answer
        )} (${w.answer.length})</span>
              <select class="studio-input" style="width:auto; padding:0.25rem 0.45rem;" data-field="category">
                <option value="priority" ${draft.category === 'priority' ? 'selected' : ''}>Priority &amp; Speed</option>
                <option value="ability" ${draft.category === 'ability' ? 'selected' : ''}>Abilities</option>
                <option value="immunity" ${draft.category === 'immunity' ? 'selected' : ''}>Immunities &amp; Types</option>
                <option value="mechanic" ${draft.category === 'mechanic' ? 'selected' : ''}>Hazards &amp; Mechanics</option>
              </select>
            </div>
            <input
              type="text"
              class="studio-input"
              data-field="clue"
              placeholder="Write a fair, fun clue..."
              value="${escapeHtml(draft.clue)}"
            />
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:0.4rem;">
              <input
                type="text"
                class="studio-input"
                data-field="badge"
                placeholder="Badge (e.g. Priority +3)"
                value="${escapeHtml(draft.badge)}"
              />
              <input
                type="text"
                class="studio-input"
                data-field="hint"
                placeholder="Optional study hint..."
                value="${escapeHtml(draft.hint)}"
              />
            </div>
            <input
              type="text"
              class="studio-input"
              data-field="studyNote"
              placeholder="Study note (competitive breakdown unlocked on solve)..."
              value="${escapeHtml(draft.studyNote)}"
            />
          </div>
        `;
      })
      .join('');

    this.container.innerHTML = `
      <div class="studio-layout">
        <div>
          <div class="studio-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.75rem;">
              <div>
                <h2 style="font-size:1.15rem;">Grid Skeleton &amp; Letter Editor</h2>
                <p style="margin:0; font-size:0.82rem; color:var(--ink-secondary);">
                  Click a cell to type letters (or toggle Paint Blocks mode / right-click any cell to place black squares).
                </p>
              </div>
              <div style="display:flex; gap:0.4rem;">
                <button type="button" class="btn btn-sm" id="btn-load-template">Load Starter Template</button>
                <button type="button" class="btn btn-sm btn-ghost" id="btn-clear-grid">Clear Grid</button>
              </div>
            </div>

            <div class="studio-meta-grid">
              <input
                type="text"
                id="studio-title"
                class="studio-input"
                aria-label="Puzzle title"
                placeholder="Puzzle Title"
                value="${escapeHtml(this.title)}"
              />
              <select id="studio-size" class="studio-input" aria-label="Grid size" style="width:auto;">
                <option value="7" ${this.size === 7 ? 'selected' : ''}>7×7 Mini</option>
                <option value="9" ${this.size === 9 ? 'selected' : ''}>9×9 Standard</option>
                <option value="11" ${this.size === 11 ? 'selected' : ''}>11×11 Thematic</option>
              </select>
            </div>

            <div class="studio-controls">
              <button
                type="button"
                class="btn btn-sm ${this.paintMode === 'letters' ? 'btn-secondary' : ''}"
                id="btn-mode-letters"
              >
                Type Letters (${this.activeDir === 'A' ? 'Across' : 'Down'})
              </button>
              <button
                type="button"
                class="btn btn-sm ${this.paintMode === 'blocks' ? 'btn-secondary' : ''}"
                id="btn-mode-blocks"
              >
                Paint Blocks
              </button>
              <label class="toggle-label" style="margin-left:auto;">
                <input type="checkbox" id="toggle-symmetry" ${this.symmetry180 ? 'checked' : ''} />
                180° Symmetry
              </label>
            </div>

            <div class="grid-wrapper">
              <div
                class="cw-grid"
                style="grid-template-columns: repeat(${this.size}, minmax(0, 1fr)); max-width:440px;"
              >
                ${gridHtml}
              </div>
            </div>

            <div class="diagnostics-strip" aria-label="Live crossword craft diagnostics">
              <div class="diag-box">
                <div class="diag-label">Words</div>
                <div class="diag-value ${analysis.words.length >= 2 ? 'diag-pass' : 'diag-warn'}">${analysis.words.length}</div>
              </div>
              <div class="diag-box">
                <div class="diag-label">Crossings</div>
                <div class="diag-value ${analysis.crossings >= 1 ? 'diag-pass' : 'diag-warn'}">${analysis.crossings}</div>
              </div>
              <div class="diag-box">
                <div class="diag-label">Symmetry</div>
                <div class="diag-value ${analysis.has180Symmetry ? 'diag-pass' : 'diag-warn'}">
                  ${analysis.has180Symmetry ? '180° Pass' : 'Asymmetric'}
                </div>
              </div>
              <div class="diag-box">
                <div class="diag-label">Connected</div>
                <div class="diag-value ${analysis.isConnected ? 'diag-pass' : 'diag-fail'}">
                  ${analysis.isConnected ? 'Single Graph' : 'Islands!'}
                </div>
              </div>
              <div class="diag-box">
                <div class="diag-label">2-Letter Runs</div>
                <div class="diag-value ${analysis.twoLetterWords.length === 0 ? 'diag-pass' : 'diag-warn'}">
                  ${analysis.twoLetterWords.length === 0 ? 'None' : analysis.twoLetterWords.join(', ')}
                </div>
              </div>
              <div class="diag-box">
                <div class="diag-label">Unchecked</div>
                <div class="diag-value">${analysis.uncheckedPercent}%</div>
              </div>
            </div>

            <div style="display:flex; flex-wrap:wrap; gap:0.5rem; margin-top:0.9rem; align-items:center;">
              <button type="button" class="btn btn-primary" id="btn-playtest">Playtest Puzzle</button>
              <button type="button" class="btn" id="btn-export-json">Export JSON</button>
              <label class="btn" style="margin:0;">
                Import JSON
                <input type="file" id="input-import-json" accept="application/json,.json" hidden />
              </label>
            </div>

            ${
              this.toast
                ? `<div class="status-toast ${this.toast.ok ? 'is-ok' : 'is-err'}" role="status">${escapeHtml(
                    this.toast.text
                  )}</div>`
                : ''
            }
          </div>
        </div>

        <div>
          <div class="studio-card">
            <h2 style="font-size:1.15rem; margin-bottom:0.6rem;">Auto-Detected Clues &amp; Study Notes (${
              analysis.words.length
            })</h2>
            <div class="word-editor-list">
              ${
                wordRowsHtml ||
                '<p style="color:var(--ink-muted); font-size:0.86rem;">Paint white cells and type letters to detect Across &amp; Down entries automatically.</p>'
              }
            </div>
          </div>

          <div class="studio-card craft-guide">
            <h2 style="font-size:1.1rem; margin-bottom:0.4rem;">Crossword Craft 101</h2>
            <details open>
              <summary>1. Grid Skeletons &amp; 180° Symmetry</summary>
              <p>
                Classic crosswords rotate 180° and keep the exact same black-square pattern. Turning on
                <strong>180° Symmetry</strong> automatically mirrors every block you place so your puzzle looks balanced from the start.
              </p>
            </details>
            <details>
              <summary>2. Interlocking, Connectivity &amp; Word Lengths</summary>
              <p>
                Every white square should belong to one connected cluster—no isolated islands. Standard American grids require
                words of 3+ letters and every cell checked in both directions, while thematic study grids allow higher unchecked counts so exact competitive terms shine.
              </p>
            </details>
            <details>
              <summary>3. Writing Fair, Fun Clues</summary>
              <p>
                Match part of speech and tense, and flag multi-word answers like <code>(2 words)</code>. For study puzzles,
                pair a crisp battle clue with a hint and a rich <strong>Study Note</strong> explaining the edge-case interaction.
              </p>
            </details>
            <details>
              <summary>4. Anchor Spines &amp; Pivot Bridges</summary>
              <p>
                Start by placing 2–3 long theme entries (like <code>WONDERGUARD</code> or <code>TRICKROOM</code>) as vertical or horizontal spines,
                then use short common-letter words (<code>STAB</code>, <code>ROAR</code>, <code>HAZE</code>) to bridge across quadrants.
              </p>
            </details>
          </div>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.container.querySelector('#studio-title')?.addEventListener('input', (e) => {
      this.title = (e.target as HTMLInputElement).value;
    });

    this.container.querySelector('#studio-size')?.addEventListener('change', (e) => {
      const nextSize = Number((e.target as HTMLSelectElement).value);
      this.size = nextSize;
      this.grid = this.createEmptyGrid(nextSize);
      this.activeRow = 0;
      this.activeCol = 0;
      this.toast = null;
      this.render();
    });

    this.container.querySelector('#btn-mode-letters')?.addEventListener('click', () => {
      if (this.paintMode === 'letters') {
        this.activeDir = this.activeDir === 'A' ? 'D' : 'A';
      }
      this.paintMode = 'letters';
      this.render();
    });

    this.container.querySelector('#btn-mode-blocks')?.addEventListener('click', () => {
      this.paintMode = 'blocks';
      this.render();
    });

    const symToggle = this.container.querySelector<HTMLInputElement>('#toggle-symmetry');
    symToggle?.addEventListener('change', () => {
      this.symmetry180 = symToggle.checked;
      this.render();
    });

    this.container.querySelector('#btn-load-template')?.addEventListener('click', () => {
      this.loadPuzzleIntoEditor(STARTER_TEMPLATE);
      this.toast = { ok: true, text: 'Loaded 7×7 Pokémon starter template.' };
      this.render();
    });

    this.container.querySelector('#btn-clear-grid')?.addEventListener('click', () => {
      this.grid = this.createEmptyGrid(this.size);
      this.drafts = {};
      this.activeRow = 0;
      this.activeCol = 0;
      this.toast = null;
      this.render();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-studio-cell]').forEach((btn) => {
      const r = Number(btn.dataset.row);
      const c = Number(btn.dataset.col);

      btn.addEventListener('click', () => {
        if (this.paintMode === 'blocks') {
          this.activeRow = r;
          this.activeCol = c;
          this.toggleBlockAt(r, c);
          this.focusCell(r, c);
        } else {
          if (this.grid[r][c] === '#') {
            this.toggleBlockAt(r, c);
          } else if (this.activeRow === r && this.activeCol === c) {
            this.activeDir = this.activeDir === 'A' ? 'D' : 'A';
            this.render();
          } else {
            this.activeRow = r;
            this.activeCol = c;
            this.render();
          }
          this.focusCell(r, c);
        }
      });

      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.activeRow = r;
        this.activeCol = c;
        this.toggleBlockAt(r, c);
        this.focusCell(r, c);
      });

      btn.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (/^[a-zA-Z]$/.test(e.key)) {
          e.preventDefault();
          if (this.grid[r][c] === '#') return;
          this.grid[r][c] = e.key.toUpperCase();
          const nr = this.activeDir === 'D' ? Math.min(this.size - 1, r + 1) : r;
          const nc = this.activeDir === 'A' ? Math.min(this.size - 1, c + 1) : c;
          if (this.grid[nr][nc] !== '#') {
            this.activeRow = nr;
            this.activeCol = nc;
          }
          this.toast = null;
          this.render();
          this.focusCell(this.activeRow, this.activeCol);
          return;
        }

        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault();
          if (this.grid[r][c] !== '#') {
            this.grid[r][c] = '';
          }
          this.toast = null;
          this.render();
          this.focusCell(r, c);
          return;
        }

        if (e.key === '.') {
          e.preventDefault();
          this.toggleBlockAt(r, c);
          this.focusCell(r, c);
          return;
        }

        const dirMap: Record<string, [number, number]> = {
          ArrowRight: [0, 1],
          ArrowLeft: [0, -1],
          ArrowDown: [1, 0],
          ArrowUp: [-1, 0],
        };
        const delta = dirMap[e.key];
        if (delta) {
          const nr = r + delta[0];
          const nc = c + delta[1];
          if (nr >= 0 && nr < this.size && nc >= 0 && nc < this.size) {
            e.preventDefault();
            this.activeRow = nr;
            this.activeCol = nc;
            this.render();
            this.focusCell(nr, nc);
          }
        }
      });
    });

    this.container.querySelectorAll<HTMLElement>('[data-pos-key]').forEach((rowEl) => {
      const posKey = rowEl.dataset.posKey!;
      const [r, c, d] = posKey.split(',');
      const draft = this.getDraftForWord(Number(r), Number(c), d as 'A' | 'D');

      rowEl.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-field]').forEach((input) => {
        const eventName = input.tagName === 'SELECT' ? 'change' : 'input';
        input.addEventListener(eventName, () => {
          const field = input.dataset.field as keyof EntryDraft;
          if (field === 'category') {
            draft.category = input.value as Category;
          } else {
            draft[field] = input.value;
          }
        });
      });
    });

    this.container.querySelector('#btn-playtest')?.addEventListener('click', () => {
      const { puzzle, error } = this.buildPuzzleData();
      if (!puzzle) {
        this.toast = { ok: false, text: error ?? 'Puzzle is incomplete.' };
        this.render();
        return;
      }
      saveCustomPuzzle(puzzle);
      this.callbacks.onPlaytestPuzzle(puzzle);
    });

    this.container.querySelector('#btn-export-json')?.addEventListener('click', () => {
      const { puzzle, error } = this.buildPuzzleData();
      if (!puzzle) {
        this.toast = { ok: false, text: error ?? 'Complete all cells before exporting.' };
        this.render();
        return;
      }
      const blob = new Blob([JSON.stringify(puzzle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${puzzle.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      this.toast = { ok: true, text: `Exported ${puzzle.id}.json` };
      this.render();
    });

    const importInput = this.container.querySelector<HTMLInputElement>('#input-import-json');
    importInput?.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as PuzzleData;
        if (!parsed || typeof parsed.size !== 'number' || !Array.isArray(parsed.entries)) {
          throw new Error('Invalid puzzle JSON format.');
        }
        this.loadPuzzleIntoEditor(parsed);
        this.toast = { ok: true, text: `Imported "${parsed.title || file.name}".` };
        this.render();
      } catch (err) {
        this.toast = {
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to import JSON.',
        };
        this.render();
      }
    });
  }
}
