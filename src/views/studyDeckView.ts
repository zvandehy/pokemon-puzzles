import { CATEGORY_LABELS } from '../engine/crossword';
import { getConceptMeta } from '../engine/dailyGenerator';
import { escapeHtml } from '../engine/escape';
import { renderPokeChip } from '../engine/sprites';
import { clearStudyHistory, getTermMastery, loadStudyHistory } from '../engine/storage';
import type { Category, ComputedPuzzle, TermMastery, TermStudyRecord } from '../types';

export interface StudyDeckCallbacks {
  getPuzzles: () => ComputedPuzzle[];
  onJumpToClue: (puzzleId: string, entryId: string) => void;
  onGoToPlay: () => void;
}

type CategoryFilter = 'all' | Category;
type MasteryFilter = 'all' | TermMastery;

export class StudyDeckView {
  private container: HTMLElement;
  private callbacks: StudyDeckCallbacks;
  private categoryFilter: CategoryFilter = 'all';
  private masteryFilter: MasteryFilter = 'all';
  private hideUnsolved = true;

  constructor(container: HTMLElement, callbacks: StudyDeckCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
  }

  private renderAidTags(rec: TermStudyRecord): string {
    const tags: Array<{ label: string; kind: 'clean' | 'aid' | 'neutral' }> = [];

    if (rec.cleanSolvePuzzleIds.length > 0) {
      tags.push({ label: 'Clean Solve', kind: 'clean' });
    }
    if (rec.hintedPuzzleIds.length > 0) {
      tags.push({ label: 'Hint Used', kind: 'aid' });
    }
    if (rec.revealedPuzzleIds.length > 0) {
      tags.push({ label: 'Word Revealed', kind: 'aid' });
    }
    if (rec.wrongCheckPuzzleIds.length > 0) {
      tags.push({ label: 'Missed Check', kind: 'aid' });
    }
    if (rec.peekedNotePuzzleIds.length > 0) {
      tags.push({ label: 'Note Peeked', kind: 'aid' });
    }
    if (rec.solvedInPuzzleIds.length > 1) {
      tags.push({ label: `Solved ${rec.solvedInPuzzleIds.length}×`, kind: 'neutral' });
    }

    if (tags.length === 0) {
      tags.push({ label: 'Attempted', kind: 'neutral' });
    }

    return `
      <div class="aid-tags">
        ${tags
          .map((t) => `<span class="aid-tag is-${t.kind}">${escapeHtml(t.label)}</span>`)
          .join('')}
      </div>
    `;
  }

  public render(): void {
    const allRecords = Object.values(loadStudyHistory()).sort(
      (a, b) => b.lastPlayedAt - a.lastPlayedAt
    );

    const counts = {
      all: allRecords.length,
      review: 0,
      mastered: 0,
      'in-progress': 0,
    };
    for (const rec of allRecords) {
      counts[getTermMastery(rec)] += 1;
    }

    const filtered = allRecords.filter((rec) => {
      if (this.categoryFilter !== 'all' && rec.category !== this.categoryFilter) return false;
      if (this.masteryFilter !== 'all' && getTermMastery(rec) !== this.masteryFilter) return false;
      return true;
    });

    const masteryFilters: Array<{ key: MasteryFilter; label: string }> = [
      { key: 'all', label: `All Played (${counts.all})` },
      { key: 'review', label: `Needs Review (${counts.review})` },
      { key: 'mastered', label: `Mastered (${counts.mastered})` },
      { key: 'in-progress', label: `In Progress (${counts['in-progress']})` },
    ];

    const categoryFilters: Array<{ key: CategoryFilter; label: string }> = [
      { key: 'all', label: 'All Topics' },
      { key: 'priority', label: 'Priority & Speed' },
      { key: 'ability', label: 'Abilities' },
      { key: 'immunity', label: 'Immunities & Types' },
      { key: 'mechanic', label: 'Hazards & Mechanics' },
    ];

    const masteryHtml = masteryFilters
      .map(
        (f) => `
          <button
            type="button"
            class="pill-btn ${this.masteryFilter === f.key ? 'is-active' : ''}"
            data-mastery-filter="${f.key}"
          >
            ${escapeHtml(f.label)}
          </button>
        `
      )
      .join('');

    const categoryHtml = categoryFilters
      .map(
        (f) => `
          <button
            type="button"
            class="pill-btn ${this.categoryFilter === f.key ? 'is-active' : ''}"
            data-category-filter="${f.key}"
          >
            ${escapeHtml(f.label)}
          </button>
        `
      )
      .join('');

    const cardsHtml = filtered
      .map((rec) => {
        const mastery = getTermMastery(rec);
        const masked = this.hideUnsolved && mastery === 'in-progress';
        const answerDisplay = masked
          ? `${'• '.repeat(Math.min(rec.answer.length, 10)).trim()} (${rec.answer.length})`
          : rec.answer;

        const masteryLabel =
          mastery === 'mastered'
            ? 'Mastered ✓'
            : mastery === 'review'
              ? 'Needs Review'
              : 'In Progress';
        const masteryClass =
          mastery === 'mastered'
            ? 'is-mastered'
            : mastery === 'review'
              ? 'is-review'
              : 'is-progress';

        const bankMeta = getConceptMeta(rec.answer);
        const notableLabel = rec.notableLabel ?? bankMeta?.notableLabel;
        const notablePokemon = rec.notablePokemon ?? bankMeta?.notablePokemon;

        return `
          <article class="study-card">
            <div class="study-card-top">
              <span class="cat-badge cat-${rec.category}">${escapeHtml(rec.badge)}</span>
              <span class="mastery-badge ${masteryClass}">${escapeHtml(masteryLabel)}</span>
            </div>
            <div class="study-answer ${masked ? 'is-masked' : ''}">
              ${escapeHtml(answerDisplay)}
            </div>
            ${this.renderAidTags(rec)}
            <p class="study-note-text">
              ${
                masked
                  ? `<em>Clue:</em> ${escapeHtml(rec.clue)}`
                  : escapeHtml(rec.studyNote)
              }
            </p>
            ${
              !masked && notablePokemon && notablePokemon.length > 0
                ? `<div class="notable-pokemon-row">
                     <span class="notable-label">${escapeHtml(notableLabel ?? 'Notable Users')}:</span>
                     ${notablePokemon.map((mon) => renderPokeChip(mon, escapeHtml)).join('')}
                   </div>`
                : ''
            }
            <div class="study-card-foot">
              <span>${escapeHtml(rec.lastPuzzleTitle)} · ${escapeHtml(
          CATEGORY_LABELS[rec.category]
        )}</span>
              <button
                type="button"
                class="btn btn-sm"
                data-jump-puzzle="${escapeHtml(rec.lastPuzzleId)}"
                data-jump-entry="${escapeHtml(rec.lastEntryId)}"
              >
                Jump to Clue
              </button>
            </div>
          </article>
        `;
      })
      .join('');

    const emptyStateHtml = `
      <div class="study-empty-card">
        <h3 style="font-size:1.1rem; margin-bottom:0.35rem;">Your Personal Study Deck is Empty</h3>
        <p style="margin:0 0 0.85rem; font-size:0.9rem; color:var(--ink-secondary); max-width:56ch;">
          Solve clues or use hints in <strong>Play &amp; Study</strong> to build your personal competitive Pokémon study deck.
          PokéGrid tracks every term you encounter and flags concepts where you needed a hint, reveal, or extra check.
        </p>
        <button type="button" class="btn btn-primary" id="btn-empty-go-play">Go to Play &amp; Study</button>
      </div>
    `;

    this.container.innerHTML = `
      <div class="study-header-bar">
        <div>
          <h2 style="font-size:1.2rem; margin-bottom:0.2rem;">Competitive Study Deck</h2>
          <p style="margin:0; font-size:0.86rem; color:var(--ink-secondary);">
            Personal history of ${counts.all} played term${counts.all === 1 ? '' : 's'} saved in this browser—tracking clean solves vs. hints, reveals, and missed checks.
          </p>
        </div>
        <div style="display:flex; align-items:center; gap:0.75rem; flex-wrap:wrap;">
          <label class="toggle-label">
            <input type="checkbox" id="toggle-spoilers" ${this.hideUnsolved ? 'checked' : ''} />
            Hide Unsolved Answers (No Spoilers)
          </label>
          ${
            allRecords.length > 0
              ? `<button type="button" class="btn btn-sm btn-ghost" id="btn-clear-study">Clear History</button>`
              : ''
          }
        </div>
      </div>

      ${
        allRecords.length === 0
          ? emptyStateHtml
          : `
            <div class="study-filter-stack">
              <div class="filter-pills" role="group" aria-label="Filter by mastery status">
                ${masteryHtml}
              </div>
              <div class="filter-pills" role="group" aria-label="Filter by competitive topic">
                ${categoryHtml}
              </div>
            </div>

            <div class="study-grid">
              ${cardsHtml || '<p style="color:var(--ink-secondary);">No played terms match these filters.</p>'}
            </div>
          `
      }
    `;

    this.container.querySelectorAll<HTMLButtonElement>('[data-mastery-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.masteryFilter = (btn.dataset.masteryFilter as MasteryFilter) ?? 'all';
        this.render();
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-category-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.categoryFilter = (btn.dataset.categoryFilter as CategoryFilter) ?? 'all';
        this.render();
      });
    });

    const spoilerCheckbox = this.container.querySelector<HTMLInputElement>('#toggle-spoilers');
    spoilerCheckbox?.addEventListener('change', () => {
      this.hideUnsolved = spoilerCheckbox.checked;
      this.render();
    });

    this.container.querySelector('#btn-clear-study')?.addEventListener('click', () => {
      clearStudyHistory();
      this.masteryFilter = 'all';
      this.categoryFilter = 'all';
      this.render();
    });

    this.container.querySelector('#btn-empty-go-play')?.addEventListener('click', () => {
      this.callbacks.onGoToPlay();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-jump-puzzle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.jumpPuzzle;
        const eid = btn.dataset.jumpEntry;
        if (pid && eid) {
          this.callbacks.onJumpToClue(pid, eid);
        }
      });
    });
  }
}
