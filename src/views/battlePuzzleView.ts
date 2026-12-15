import {
  getEffectivePriority,
  getLv50SpeedBenchmarks,
  getLv50SpeedRange,
  resolveTurnTiers,
  type TurnTierStep,
} from '../engine/battleEngine';
import {
  generateBestPlayScenario,
  generateTurnOrderScenario,
  getDailyBestPlayScenario,
  getDailyTurnOrderScenario,
} from '../engine/battleGenerator';
import { formatDateLabel, getLocalDateKey, shiftDateKey } from '../engine/dailyGenerator';
import { escapeHtml } from '../engine/escape';
import { getPokemonBackSpriteUrl, getPokemonSpriteUrl } from '../engine/sprites';
import {
  clearIssueReports,
  loadBattleProgress,
  loadIssueReports,
  saveBattleProgress,
  saveIssueReport,
} from '../engine/storage';
import type {
  BattleActor,
  BattleDifficulty,
  BattleMode,
  BattleMove,
  BattlePlaySolution,
  BattleProgress,
  BattleScenario,
  BestPlayScenario,
  IssueCategory,
  PokemonSlotId,
  PuzzleIssueReport,
} from '../types';

const ISSUE_CATEGORIES: Array<{ key: IssueCategory; label: string }> = [
  { key: 'immunity', label: 'Wrong Immunity / Rule' },
  { key: 'ambiguous', label: 'Ambiguous / Impossible' },
  { key: 'damage', label: 'Wrong Damage Calc' },
  { key: 'ui', label: 'UI / Sprite Bug' },
  { key: 'other', label: 'Other' },
];

type BattleSource = 'daily' | 'endless';
type AllySlot = 'ally-1' | 'ally-2';

const TYPE_COLORS: Record<string, string> = {
  Normal: '#9ca3af',
  Fire: '#ef4444',
  Water: '#3b82f6',
  Grass: '#22c55e',
  Electric: '#eab308',
  Ice: '#06b6d4',
  Fighting: '#dc2626',
  Poison: '#a855f7',
  Ground: '#d97706',
  Flying: '#60a5fa',
  Psychic: '#ec4899',
  Bug: '#84cc16',
  Rock: '#b45309',
  Ghost: '#6366f1',
  Dragon: '#4f46e5',
  Dark: '#334155',
  Steel: '#64748b',
  Fairy: '#f472b6',
};

function typeColor(type: string): string {
  return TYPE_COLORS[type] ?? '#64748b';
}

function hpClass(hp: number): string {
  if (hp > 50) return 'is-high';
  if (hp > 20) return 'is-mid';
  return 'is-low';
}

function formatPriorityBadge(prio: number): string {
  if (prio === 0) return '0';
  return prio > 0 ? `+${prio}` : `${prio}`;
}

export class BattlePuzzleView {
  private container: HTMLElement;
  private progress: BattleProgress;

  private activeMode: BattleMode = 'turn-order';
  private sourceMode: BattleSource = 'daily';
  private dailyDateKey: string = getLocalDateKey();
  private endlessDifficulty: BattleDifficulty = 'Medium';
  private activeEndlessSpec: Record<BattleMode, { difficulty: BattleDifficulty; count: number }> = {
    'turn-order': { difficulty: 'Medium', count: 1 },
    'best-play': { difficulty: 'Medium', count: 1 },
  };
  private endlessSeedBase = Math.floor(Math.random() * 100000);

  private hintOpen = false;
  private hintSpeedFactors = false;
  private revealSpeedRanges = false;
  private revealFoeSpeeds = false;
  private revealMovePriorities = false;
  private pickedOrder: PokemonSlotId[] = [];
  private revealedOrderSolution = false;

  private activeCommandAlly: AllySlot = 'ally-1';
  private commandSelections: Record<AllySlot, { moveId: string | null; targetSlot: PokemonSlotId | null }> = {
    'ally-1': { moveId: null, targetSlot: null },
    'ally-2': { moveId: null, targetSlot: null },
  };

  private submissionFeedback: {
    ok: boolean;
    headline: string;
    detail: string;
    tieFlags?: string[];
    tiers?: TurnTierStep[];
    breakdown?: string[];
  } | null = null;

  private reportModalOpen = false;
  private reportsDrawerOpen = false;
  private reportCategory: IssueCategory = 'immunity';
  private reportNote = '';
  private submittedReport: PuzzleIssueReport | null = null;
  private submittedIssueUrl: string | null = null;
  private submittedIssueNumber: number | null = null;
  private copiedReportId: string | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.progress = loadBattleProgress();
  }

  private getCurrentScenario(): BattleScenario {
    if (this.sourceMode === 'daily') {
      return this.activeMode === 'turn-order'
        ? getDailyTurnOrderScenario(this.dailyDateKey)
        : getDailyBestPlayScenario(this.dailyDateKey);
    }
    const spec = this.activeEndlessSpec[this.activeMode];
    const seed = `${this.endlessSeedBase}-${spec.difficulty}-${spec.count}`;
    if (this.activeMode === 'turn-order') {
      return generateTurnOrderScenario(
        seed,
        spec.difficulty,
        `Turn Order · ${spec.difficulty} #${spec.count}`
      );
    }
    return generateBestPlayScenario(
      seed,
      spec.difficulty,
      `Tactical Read · ${spec.difficulty} #${spec.count}`
    );
  }

  private resetInteractionState(): void {
    this.hintOpen = false;
    this.hintSpeedFactors = false;
    this.revealSpeedRanges = false;
    this.revealFoeSpeeds = false;
    this.revealMovePriorities = false;
    this.pickedOrder = [];
    this.revealedOrderSolution = false;
    this.activeCommandAlly = 'ally-1';
    this.commandSelections = {
      'ally-1': { moveId: null, targetSlot: null },
      'ally-2': { moveId: null, targetSlot: null },
    };
    this.submissionFeedback = null;
    this.reportModalOpen = false;
    this.submittedReport = null;
    this.submittedIssueUrl = null;
    this.submittedIssueNumber = null;
    this.reportNote = '';
  }

  private rollNextRandomPuzzle(): void {
    this.sourceMode = 'endless';
    const nextCount = this.activeEndlessSpec[this.activeMode].count + 1;
    this.activeEndlessSpec[this.activeMode] = {
      difficulty: this.endlessDifficulty,
      count: nextCount,
    };
    this.resetInteractionState();
    this.render();
  }

  private getDifficultyDescription(mode: BattleMode, diff: BattleDifficulty): string {
    if (mode === 'turn-order') {
      if (diff === 'Easy') {
        return '1 modifier (Priority, Trick Room, or Tailwind) + opponent base Speed tier grouping.';
      }
      if (diff === 'Medium') {
        return '2–3 modifiers (Choice Scarf, Iron Ball, Paralysis, Unburden) + Speed range ties.';
      }
      return 'Multi-layer reads (dynamic mid-turn Tailwind, Weather Speed, and stacked priority tiers).';
    }
    if (diff === 'Easy') {
      return 'Command 1 ally around your partner (Immunities, Grassy Terrain, Prankster, or Earthquake Protect).';
    }
    if (diff === 'Medium') {
      return 'Command BOTH allies together (Helping Hand rolls, EQ + Protect, Double-Targets, Tailwind sweeps).';
    }
    return 'Command BOTH allies on deep VGC boards (Commander Haze, Doodle + Slow Start, and double-target traps).';
  }

  private findSlotOrderIndex(slot: PokemonSlotId): number {
    return this.pickedOrder.indexOf(slot);
  }

  private toggleSlotInOrder(slot: PokemonSlotId): void {
    if (this.pickedOrder.includes(slot)) {
      this.pickedOrder = this.pickedOrder.filter((s) => s !== slot);
    } else if (this.pickedOrder.length < 4) {
      this.pickedOrder.push(slot);
    }
    this.submissionFeedback = null;
    this.render();
  }

  private buildTieFlags(expectedTiers: TurnTierStep[]): string[] {
    const flags: string[] = [];
    let rankCursor = 1;
    for (const tier of expectedTiers) {
      const startRank = rankCursor;
      const endRank = rankCursor + tier.entries.length - 1;
      rankCursor += tier.entries.length;
      if (tier.isOverlappingTier && tier.entries.length > 1) {
        const names = tier.entries.map((e) => e.species).join(' & ');
        flags.push(
          `${names} (Ranks #${startRank}–#${endRank} — overlapping Lv.50 Speed ranges; either order accepted)`
        );
      }
    }
    return flags;
  }

  private findOverlappingRankRange(slot: PokemonSlotId): string | null {
    const tiers = this.submissionFeedback?.tiers;
    if (!tiers || (!this.revealedOrderSolution && !this.submissionFeedback?.ok)) return null;
    let rankCursor = 1;
    for (const tier of tiers) {
      const startRank = rankCursor;
      const endRank = rankCursor + tier.entries.length - 1;
      rankCursor += tier.entries.length;
      if (tier.isOverlappingTier && tier.entries.some((e) => e.slot === slot)) {
        return `#${startRank}–${endRank} Tie`;
      }
    }
    return null;
  }

  private hasMatchingWeatherAbility(actor: BattleActor, weather: BattleScenario['field']['weather']): boolean {
    if (!weather) return false;
    return (
      (actor.ability === 'Chlorophyll' && weather === 'Sun') ||
      (actor.ability === 'Swift Swim' && weather === 'Rain') ||
      (actor.ability === 'Sand Rush' && weather === 'Sand') ||
      (actor.ability === 'Slush Rush' && weather === 'Snow')
    );
  }

  private getActorSpeedHighlights(scenario: BattleScenario, actor: BattleActor) {
    const active = scenario.mode === 'turn-order' && this.hintSpeedFactors;
    if (!active) {
      return {
        ability: false,
        item: false,
        status: false,
        speStage: false,
        unburdenFlag: false,
        moveTailwind: false,
      };
    }
    const weatherAbility = this.hasMatchingWeatherAbility(actor, scenario.field.weather);
    const unburden = actor.ability === 'Unburden' && Boolean(actor.flags?.unburdenActive);
    const quickFeet = actor.ability === 'Quick Feet' && Boolean(actor.status);
    return {
      ability: weatherAbility || unburden || quickFeet,
      item: actor.item === 'Choice Scarf' || actor.item === 'Iron Ball',
      status: actor.status === 'PAR' || quickFeet,
      speStage: (actor.statBoosts?.Spe ?? 0) !== 0,
      unburdenFlag: Boolean(actor.flags?.unburdenActive),
      moveTailwind: actor.selectedMove?.name.toLowerCase() === 'tailwind',
    };
  }

  private renderFieldBanner(scenario: BattleScenario): string {
    const f = scenario.field;
    const hl = scenario.mode === 'turn-order' && this.hintSpeedFactors;
    const weatherMatchesAny =
      hl && Boolean(f.weather) && scenario.actors.some((a) => this.hasMatchingWeatherAbility(a, f.weather));
    const pills: string[] = [];
    if (f.trickRoom) {
      pills.push(
        `<span class="field-pill is-tr ${hl ? 'is-speed-hint-highlight' : ''}">Trick Room Active</span>`
      );
    }
    if (f.allyTailwind) {
      pills.push(
        `<span class="field-pill is-tw ${hl ? 'is-speed-hint-highlight' : ''}">Your Tailwind (2× Spe)</span>`
      );
    }
    if (f.foeTailwind) {
      pills.push(
        `<span class="field-pill is-tw-foe ${hl ? 'is-speed-hint-highlight' : ''}">Foe Tailwind (2× Spe)</span>`
      );
    }
    if (f.weather) {
      pills.push(
        `<span class="field-pill is-weather ${weatherMatchesAny ? 'is-speed-hint-highlight' : ''}">${escapeHtml(
          f.weather
        )}</span>`
      );
    }
    if (f.terrain) pills.push(`<span class="field-pill is-terrain">${escapeHtml(f.terrain)} Terrain</span>`);
    if (pills.length === 0) {
      pills.push(`<span class="field-pill is-clear">Clear Field · No Active Weather / Terrain</span>`);
    }
    return `
      <div class="battle-field-banner">
        <span class="field-banner-label">${escapeHtml(scenario.formatLabel)}</span>
        <div class="field-pills-row">${pills.join('')}</div>
      </div>
    `;
  }

  private getValidTargetsForMove(
    scenario: BestPlayScenario,
    actingSlot: AllySlot,
    move: BattleMove
  ): BattleActor[] {
    if (move.target === 'single-foe') {
      return scenario.actors.filter((a) => a.side === 'foe');
    }
    if (move.target === 'ally') {
      return scenario.actors.filter((a) => a.side === 'ally' && a.slot !== actingSlot);
    }
    return [];
  }

  private getActiveCommandSlot(scenario: BestPlayScenario): AllySlot {
    return scenario.commandMode === 'dual' ? this.activeCommandAlly : scenario.controlledSlot;
  }

  private isAllySelectionComplete(scenario: BestPlayScenario, slot: AllySlot): boolean {
    const actor = scenario.actors.find((a) => a.slot === slot);
    const sel = this.commandSelections[slot];
    if (!actor || !sel.moveId) return false;
    const move = actor.moves?.find((m) => m.id === sel.moveId);
    if (!move) return false;
    const validTargets = this.getValidTargetsForMove(scenario, slot, move);
    return validTargets.length === 0 || Boolean(sel.targetSlot);
  }

  private renderActorCard(
    scenario: BattleScenario,
    actor: BattleActor,
    side: 'foe' | 'ally'
  ): string {
    const frontUrl = escapeHtml(getPokemonSpriteUrl(actor.species));
    const spriteUrl =
      side === 'ally' ? escapeHtml(getPokemonBackSpriteUrl(actor.species)) : frontUrl;

    const typeBadges = actor.types
      .map(
        (t) =>
          `<span class="type-pill" style="background:${typeColor(t)};">${escapeHtml(t)}</span>`
      )
      .join('');

    const hl = this.getActorSpeedHighlights(scenario, actor);

    const stagePills = actor.statBoosts
      ? Object.entries(actor.statBoosts)
          .filter(([, val]) => val !== 0 && val !== undefined)
          .map(([stat, val]) => {
            const sign = (val ?? 0) > 0 ? `+${val}` : `${val}`;
            const speHl = stat === 'Spe' && hl.speStage ? 'is-speed-hint-highlight' : '';
            return `<span class="boost-chip ${(val ?? 0) > 0 ? 'is-up' : 'is-down'} ${speHl}">${escapeHtml(
              sign
            )} ${escapeHtml(stat)}</span>`;
          })
          .join('')
      : '';

    const flagPills = [
      actor.flags?.unburdenActive
        ? `<span class="boost-chip is-up ${hl.unburdenFlag ? 'is-speed-hint-highlight' : ''}">Unburden 2×</span>`
        : '',
      actor.flags?.commanderActive ? `<span class="boost-chip is-up">Commander</span>` : '',
    ].join('');

    const statusBadge = actor.status
      ? `<span class="status-pill status-${actor.status.toLowerCase()} ${
          hl.status ? 'is-speed-hint-highlight' : ''
        }">${escapeHtml(actor.status)}</span>`
      : '';

    const orderIdx = this.findSlotOrderIndex(actor.slot);
    const tieRangeLabel = this.findOverlappingRankRange(actor.slot);
    const orderBadge =
      scenario.mode === 'turn-order' && tieRangeLabel
        ? `<span class="order-rank-badge is-tie">${escapeHtml(tieRangeLabel)}</span>`
        : scenario.mode === 'turn-order' && orderIdx !== -1
          ? `<span class="order-rank-badge">#${orderIdx + 1}</span>`
          : '';

    const showExactSpeed =
      scenario.mode === 'best-play' ||
      actor.side === 'ally' ||
      this.revealFoeSpeeds ||
      this.revealedOrderSolution ||
      Boolean(this.submissionFeedback?.ok);

    const speedBadgeHtml = showExactSpeed
      ? `<span class="speed-stat-pill">Spe ${actor.speedStat}</span>`
      : `<span class="speed-stat-pill is-hidden" title="Exact opponent SP/Nature is hidden in-game">Spe ???</span>`;

    let interactiveClass = '';
    let targetPromptPill = '';
    let isClickableTarget = false;

    if (scenario.mode === 'turn-order') {
      interactiveClass = orderIdx !== -1 ? 'is-order-picked' : 'is-order-pickable';
      isClickableTarget = true;
    } else {
      const actingSlot = this.getActiveCommandSlot(scenario);
      const actingActor = scenario.actors.find((a) => a.slot === actingSlot);
      const sel = this.commandSelections[actingSlot];
      const selectedMove = actingActor?.moves?.find((m) => m.id === sel.moveId) ?? null;

      if (actor.slot === actingSlot) {
        interactiveClass = 'is-controlled';
      } else if (selectedMove) {
        const validTargets = this.getValidTargetsForMove(scenario, actingSlot, selectedMove);
        if (validTargets.some((t) => t.slot === actor.slot)) {
          isClickableTarget = true;
          const isTargetSelected = sel.targetSlot === actor.slot;
          interactiveClass = isTargetSelected ? 'is-target-selected' : 'is-target-candidate';
          targetPromptPill = isTargetSelected
            ? `<span class="target-flag is-selected">Target Locked</span>`
            : `<span class="target-flag">Click to Target</span>`;
        }
      }
    }

    const moveIntentHtml =
      scenario.mode === 'turn-order' && actor.selectedMove
        ? (() => {
            const effPrio = getEffectivePriority(actor, actor.selectedMove, scenario.field);
            const prioHtml = this.revealMovePriorities
              ? `<span class="prio-tag">Prio ${escapeHtml(
                  formatPriorityBadge(effPrio.priority)
                )}</span>`
              : '';
            return `
              <div class="move-intent-pill ${
                hl.moveTailwind ? 'is-speed-hint-highlight' : ''
              }" style="border-left-color:${typeColor(actor.selectedMove.type)};">
                <span class="move-intent-label">Move</span>
                <strong>${escapeHtml(actor.selectedMove.name)}</strong>
                ${prioHtml}
              </div>
            `;
          })()
        : '';

    return `
      <div
        class="battle-hud-card side-${side} ${interactiveClass}"
        ${isClickableTarget ? `data-arena-slot="${actor.slot}" role="button" tabindex="0"` : ''}
      >
        ${orderBadge}
        ${targetPromptPill}
        <div class="battle-hud-main">
          <div class="battle-sprite-stage">
            <img
              class="battle-sprite ${side === 'ally' ? 'is-ally' : 'is-foe'}"
              src="${spriteUrl}"
              data-fallback="${frontUrl}"
              alt="${escapeHtml(actor.species)}"
              width="72"
              height="72"
              onerror="if(this.dataset.fallback && this.src !== this.dataset.fallback){this.src=this.dataset.fallback;}else{this.style.visibility='hidden';}"
            />
          </div>
          <div class="battle-plate">
            <div class="plate-head">
              <strong class="plate-name">${escapeHtml(actor.species)}</strong>
              <span class="plate-lvl">Lv.${actor.level}</span>
              ${statusBadge}
            </div>
            <div class="hp-row">
              <div class="hp-bar-track" aria-label="HP ${actor.hpPercent}%">
                <div class="hp-bar-fill ${hpClass(actor.hpPercent)}" style="width:${
      actor.hpPercent
    }%;"></div>
              </div>
              <span class="hp-pct">${actor.hpPercent}%</span>
            </div>
            <div class="plate-types">
              ${typeBadges}
              ${speedBadgeHtml}
              ${stagePills}
              ${flagPills}
            </div>
            <div class="plate-ots">
              <span class="${hl.ability ? 'is-speed-hint-highlight ots-hint-chip' : ''}"><strong>Ability:</strong> ${escapeHtml(
      actor.ability
    )}</span>
              <span class="${hl.item ? 'is-speed-hint-highlight ots-hint-chip' : ''}"><strong>Item:</strong> ${escapeHtml(
      actor.item ?? 'None'
    )}</span>
            </div>
          </div>
        </div>
        ${moveIntentHtml}
      </div>
    `;
  }

  private renderSpeedRangeGraphic(scenario: BattleScenario): string {
    const showGraphic =
      this.revealSpeedRanges || this.revealedOrderSolution || Boolean(this.submissionFeedback?.ok);
    if (scenario.mode !== 'turn-order' || !showGraphic) return '';

    const entries = scenario.actors
      .map((actor) => {
        const base = actor.baseSpeed ?? Math.max(20, actor.speedStat - 32);
        const benchmarks = getLv50SpeedBenchmarks(base);
        const showPin =
          actor.side === 'ally' ||
          this.revealFoeSpeeds ||
          this.revealedOrderSolution ||
          Boolean(this.submissionFeedback?.ok);
        return { actor, base, benchmarks, showPin };
      })
      .sort((a, b) => b.base - a.base);

    const axisMin = Math.min(...entries.map((e) => e.benchmarks.minMinus)) - 6;
    const axisMax = Math.max(...entries.map((e) => e.benchmarks.maxPlus)) + 6;
    const span = Math.max(1, axisMax - axisMin);
    const pct = (v: number): string => `${(((v - axisMin) / span) * 100).toFixed(2)}%`;

    const rowsHtml = entries
      .map(({ actor, base, benchmarks, showPin }) => {
        const leftMinus = pct(benchmarks.minMinus);
        const wMinus = pct(axisMin + (benchmarks.neutral0 - benchmarks.minMinus));
        const leftNeutral = pct(benchmarks.neutral0);
        const wNeutral = pct(axisMin + (benchmarks.neutral32 - benchmarks.neutral0));
        const leftPlus = pct(benchmarks.neutral32);
        const wPlus = pct(axisMin + (benchmarks.maxPlus - benchmarks.neutral32));
        const clampedPin = Math.min(axisMax, Math.max(axisMin, actor.speedStat));

        return `
          <div class="speed-range-row side-${actor.side}">
            <div class="speed-range-meta">
              <img src="${escapeHtml(getPokemonSpriteUrl(actor.species))}" alt="" width="24" height="24" />
              <div class="speed-range-meta-text">
                <div class="speed-range-name-line">
                  <strong>${escapeHtml(actor.species)}</strong>
                  <span class="sr-side-tag is-${actor.side}">${
          actor.side === 'ally' ? 'Ally' : 'Foe'
        }</span>
                  <span class="sr-base-pill">Base ${base}</span>
                </div>
                <div class="sr-ticks">
                  <span title="0 IV / 0 SP / -Spe">${benchmarks.minMinus} (-Spe)</span>
                  <span title="31 IV / 0 SP / Neutral">${benchmarks.neutral0} (0 SP)</span>
                  <span title="31 IV / 32 SP / Neutral">${benchmarks.neutral32} (32 SP)</span>
                  <span title="31 IV / 32 SP / +Spe">${benchmarks.maxPlus} (+Spe)</span>
                </div>
              </div>
            </div>
            <div class="speed-range-track" aria-label="${escapeHtml(
              actor.species
            )} Base ${base} Lv.50 range ${benchmarks.minMinus} to ${benchmarks.maxPlus}">
              <div
                class="sr-seg sr-seg-minus"
                style="left:${leftMinus}; width:${wMinus};"
                title="-Spe (0 IV, 0 SP): ${benchmarks.minMinus} → ${benchmarks.neutral0 - 1}"
              ></div>
              <div
                class="sr-seg sr-seg-neutral"
                style="left:${leftNeutral}; width:${wNeutral};"
                title="Neutral (0 → 32 SP): ${benchmarks.neutral0} → ${benchmarks.neutral32}"
              ></div>
              <div
                class="sr-seg sr-seg-plus"
                style="left:${leftPlus}; width:${wPlus};"
                title="+Spe (32 SP): ${benchmarks.neutral32 + 1} → ${benchmarks.maxPlus}"
              ></div>
              <span class="sr-bound is-min" style="left:${leftMinus};">${benchmarks.minMinus}</span>
              <span class="sr-bound is-max" style="left:${pct(benchmarks.maxPlus)};">${
          benchmarks.maxPlus
        }</span>
              ${
                showPin
                  ? `<span class="sr-pin is-${actor.side}" style="left:${pct(
                      clampedPin
                    )};" title="Actual unmodified Lv.50 Speed: ${actor.speedStat}"><em>${
                      actor.speedStat
                    }</em></span>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <div class="speed-range-card">
        <div class="speed-range-head">
          <div>
            <strong>Base Speed &amp; Lv.50 Range (0–32 SP)</strong>
            <span class="speed-range-sub">Compare natural Lv.50 tiers before field modifiers</span>
          </div>
          <div class="speed-range-legend">
            <span class="legend-item"><i class="leg-swatch is-minus"></i>-Spe (0 SP)</span>
            <span class="legend-item"><i class="leg-swatch is-neutral"></i>0 → 32 SP</span>
            <span class="legend-item"><i class="leg-swatch is-plus"></i>+Spe (32 SP)</span>
            <span class="legend-item"><i class="leg-pin"></i>Exact Lv.50</span>
          </div>
        </div>
        <div class="speed-range-rows">${rowsHtml}</div>
      </div>
    `;
  }

  private renderTurnOrderControls(scenario: BattleScenario): string {
    const actorMap = new Map(scenario.actors.map((a) => [a.slot, a]));
    const pickedCount = this.pickedOrder.length;
    const ready = pickedCount === scenario.actors.length;
    const slotLabels = ['#1 First', '#2', '#3', '#4 Last'];

    const slotsHtml = slotLabels
      .map((label, idx) => {
        const slot = this.pickedOrder[idx];
        const actor = slot ? actorMap.get(slot) : undefined;
        if (!actor || !slot) {
          return `
            <div class="order-slot">
              <span class="order-slot-num">${label}</span>
              <span class="order-slot-empty">Click a Pokémon</span>
            </div>
          `;
        }
        const move = actor.selectedMove;
        const effPrio = move ? getEffectivePriority(actor, move, scenario.field) : null;
        const prioSuffix =
          this.revealMovePriorities && effPrio
            ? ` · Prio ${formatPriorityBadge(effPrio.priority)}`
            : '';
        return `
          <button
            type="button"
            class="order-slot is-filled"
            data-toggle-order="${slot}"
            title="Click to remove ${escapeHtml(actor.species)}"
          >
            <span class="order-slot-num">${label}</span>
            <div class="order-slot-mon">
              <img src="${escapeHtml(getPokemonSpriteUrl(actor.species))}" alt="" width="28" height="28" />
              <span>
                <strong>${escapeHtml(actor.species)}</strong>
                <small>${actor.side === 'ally' ? 'Ally' : 'Foe'} · ${escapeHtml(
          move?.name ?? ''
        )}${escapeHtml(prioSuffix)}</small>
              </span>
              <span class="order-remove-hint" aria-hidden="true">×</span>
            </div>
          </button>
        `;
      })
      .join('');

    const poolChipsHtml = scenario.actors
      .map((actor) => {
        const orderIdx = this.findSlotOrderIndex(actor.slot);
        const picked = orderIdx !== -1;
        const move = actor.selectedMove;
        const effPrio = move ? getEffectivePriority(actor, move, scenario.field) : null;
        const prioSuffix =
          this.revealMovePriorities && effPrio
            ? ` · Prio ${formatPriorityBadge(effPrio.priority)}`
            : '';
        return `
          <button
            type="button"
            class="mon-pick-btn ${picked ? 'is-picked' : ''}"
            data-toggle-order="${actor.slot}"
          >
            <img src="${escapeHtml(getPokemonSpriteUrl(actor.species))}" alt="" width="28" height="28" />
            <span>
              <strong>${escapeHtml(actor.species)}</strong>
              <small>${actor.side === 'ally' ? 'Ally' : 'Foe'} · ${escapeHtml(
          move?.name ?? ''
        )}${escapeHtml(prioSuffix)}</small>
            </span>
            ${picked ? `<span class="mon-pick-rank">#${orderIdx + 1}</span>` : ''}
          </button>
        `;
      })
      .join('');

    return `
      <div class="command-tray">
        <div class="tray-head">
          <strong>Your Predicted Turn Order</strong>
          <span class="tray-sub">${pickedCount}/${scenario.actors.length} selected · ${
      this.revealFoeSpeeds
        ? 'Opponent Speeds shown'
        : 'Overlapping opposing Speeds accept either order'
    }</span>
        </div>
        <div class="order-slots-grid">${slotsHtml}</div>
        <div class="order-pool-row">${poolChipsHtml}</div>
        <div class="turn-order-hints-bar" role="group" aria-label="Turn order hints">
          <span class="hints-bar-label">Hints:</span>
          <button type="button" class="btn btn-sm ${
            this.hintSpeedFactors ? 'is-hint-active' : ''
          }" id="btn-hint-speed-factors">
            ${this.hintSpeedFactors ? '1. Speed Factors Highlighted ✓' : '1. Highlight Speed Factors'}
          </button>
          <button type="button" class="btn btn-sm ${
            this.revealSpeedRanges || this.revealedOrderSolution || this.submissionFeedback?.ok
              ? 'is-hint-active'
              : ''
          }" id="btn-hint-speed-ranges" ${
            this.revealedOrderSolution || this.submissionFeedback?.ok ? 'disabled' : ''
          }>
            ${
              this.revealSpeedRanges || this.revealedOrderSolution || this.submissionFeedback?.ok
                ? '2. Base Speed Ranges Shown ✓'
                : '2. Show Base Speed Ranges'
            }
          </button>
          <button type="button" class="btn btn-sm" id="btn-reveal-speeds" ${
            this.revealFoeSpeeds ? 'disabled' : ''
          }>
            ${this.revealFoeSpeeds ? '3. Opponent Speeds Shown ✓' : '3. Exact Opponent Speeds'}
          </button>
          <button type="button" class="btn btn-sm ${
            this.revealMovePriorities ? 'is-hint-active' : ''
          }" id="btn-hint-priorities">
            ${this.revealMovePriorities ? '4. Move Priorities Shown ✓' : '4. Show Move Priorities'}
          </button>
        </div>
        <div class="tray-actions">
          <button type="button" class="btn btn-sm" id="btn-order-undo" ${
            pickedCount === 0 ? 'disabled' : ''
          }>Undo</button>
          <button type="button" class="btn btn-sm btn-ghost" id="btn-order-clear" ${
            pickedCount === 0 ? 'disabled' : ''
          }>Clear</button>
          <button type="button" class="btn btn-primary" id="btn-submit-order" ${
            ready ? '' : 'disabled'
          }>Lock In Turn Order</button>
        </div>
      </div>
    `;
  }

  private formatSelectionSummary(scenario: BestPlayScenario, slot: AllySlot): string {
    const actor = scenario.actors.find((a) => a.slot === slot);
    const sel = this.commandSelections[slot];
    if (!actor || !sel.moveId) return 'Pick move…';
    const move = actor.moves?.find((m) => m.id === sel.moveId);
    if (!move) return 'Pick move…';
    const validTargets = this.getValidTargetsForMove(scenario, slot, move);
    if (validTargets.length > 0) {
      if (!sel.targetSlot) return `${move.name} → Pick target…`;
      const targetActor = scenario.actors.find((a) => a.slot === sel.targetSlot);
      return `${move.name} → ${targetActor?.species ?? ''}`;
    }
    return move.name;
  }

  private renderBestPlayControls(scenario: BestPlayScenario): string {
    const actingSlot = this.getActiveCommandSlot(scenario);
    const controlled = scenario.actors.find((a) => a.slot === actingSlot);
    const moves = controlled?.moves ?? [];
    const sel = this.commandSelections[actingSlot];
    const selectedMove = moves.find((m) => m.id === sel.moveId) ?? null;
    const validTargets = selectedMove ? this.getValidTargetsForMove(scenario, actingSlot, selectedMove) : [];
    const needsTarget = validTargets.length > 0;

    const dualQueueHtml =
      scenario.commandMode === 'dual'
        ? `
          <div class="dual-command-bar" role="tablist" aria-label="Choose Ally to Command">
            ${(['ally-1', 'ally-2'] as AllySlot[])
              .map((slot, idx) => {
                const ally = scenario.actors.find((a) => a.slot === slot);
                if (!ally) return '';
                const isActive = actingSlot === slot;
                const done = this.isAllySelectionComplete(scenario, slot);
                return `
                  <button
                    type="button"
                    class="dual-ally-tab ${isActive ? 'is-active' : ''} ${done ? 'is-done' : ''}"
                    data-command-ally="${slot}"
                  >
                    <img src="${escapeHtml(getPokemonSpriteUrl(ally.species))}" alt="" width="30" height="30" />
                    <span>
                      <strong>Ally ${idx + 1}: ${escapeHtml(ally.species)}</strong>
                      <small>${escapeHtml(this.formatSelectionSummary(scenario, slot))}</small>
                    </span>
                    ${done ? `<span class="clue-check">✓</span>` : ''}
                  </button>
                `;
              })
              .join('')}
          </div>
        `
        : '';

    const movesHtml = moves
      .map((m) => {
        const active = sel.moveId === m.id;
        const prioBadge =
          m.priority !== 0
            ? `<span class="move-prio-badge">${m.priority > 0 ? `+${m.priority}` : m.priority}</span>`
            : '';
        return `
          <button
            type="button"
            class="move-btn ${active ? 'is-selected' : ''}"
            data-select-move="${escapeHtml(m.id)}"
            style="--move-color:${typeColor(m.type)};"
          >
            <div class="move-btn-top">
              <strong class="move-btn-name">${escapeHtml(m.name)}</strong>
              ${prioBadge}
            </div>
            <div class="move-btn-meta">
              <span class="type-pill" style="background:${typeColor(m.type)};">${escapeHtml(
          m.type
        )}</span>
              ${
                m.power !== null
                  ? `<span>${escapeHtml(m.category)}</span><span>${m.power} BP</span>`
                  : `<span>Status</span>`
              }
            </div>
            ${m.note ? `<div class="move-btn-note">${escapeHtml(m.note)}</div>` : ''}
          </button>
        `;
      })
      .join('');

    let targetPickerHtml = '';
    if (selectedMove && needsTarget) {
      const targetButtons = validTargets
        .map((targetActor) => {
          const isChosen = sel.targetSlot === targetActor.slot;
          return `
            <button
              type="button"
              class="target-mon-btn ${isChosen ? 'is-selected' : ''}"
              data-select-target="${targetActor.slot}"
            >
              <img src="${escapeHtml(getPokemonSpriteUrl(targetActor.species))}" alt="" width="34" height="34" />
              <span class="target-mon-info">
                <strong>${escapeHtml(targetActor.species)}</strong>
                <small>${targetActor.side === 'ally' ? 'Ally' : 'Foe'} · ${targetActor.hpPercent}% HP · ${escapeHtml(
            targetActor.ability
          )}</small>
              </span>
            </button>
          `;
        })
        .join('');

      targetPickerHtml = `
        <div class="target-picker-box">
          <div class="target-picker-label">
            Select target Pokémon for <strong>${escapeHtml(controlled?.species ?? '')}'s ${escapeHtml(
        selectedMove.name
      )}</strong> (or click directly on the arena):
          </div>
          <div class="target-mon-row">${targetButtons}</div>
        </div>
      `;
    } else if (selectedMove) {
      const scopeLabel =
        selectedMove.target === 'all-foes'
          ? 'Targets BOTH opposing Pokémon'
          : selectedMove.target === 'all-adjacent'
            ? 'Targets BOTH foes AND your ally partner'
            : selectedMove.target === 'field'
              ? 'Affects the entire battlefield'
              : `Protects ${controlled?.species ?? 'user'}`;
      targetPickerHtml = `
        <div class="target-picker-box is-auto">
          <span class="target-auto-note"><strong>${escapeHtml(selectedMove.name)}</strong>: ${escapeHtml(
        scopeLabel
      )}</span>
        </div>
      `;
    }

    const ready =
      scenario.commandMode === 'dual'
        ? this.isAllySelectionComplete(scenario, 'ally-1') &&
          this.isAllySelectionComplete(scenario, 'ally-2')
        : this.isAllySelectionComplete(scenario, scenario.controlledSlot);

    return `
      <div class="command-tray">
        ${dualQueueHtml}
        <div class="tray-head">
          <div>
            <strong>Command ${escapeHtml(controlled?.species ?? '')}</strong>
            ${
              scenario.commandMode === 'single' && scenario.allyPartnerAction
                ? `<span class="tray-partner-note"> · Partner note: ${escapeHtml(
                    scenario.allyPartnerAction
                  )}</span>`
                : ''
            }
          </div>
        </div>
        <div class="move-grid-2x2">${movesHtml}</div>
        ${targetPickerHtml}
        <div class="tray-actions">
          <button type="button" class="btn btn-sm" id="btn-battle-hint">${
            this.hintOpen ? 'Hide Hint' : 'Hint'
          }</button>
          <button type="button" class="btn btn-primary" id="btn-submit-play" ${
            ready ? '' : 'disabled'
          }>${scenario.commandMode === 'dual' ? 'Execute Turn' : 'Execute Play'}</button>
        </div>
      </div>
    `;
  }

  private renderResolutionPanel(scenario: BattleScenario): string {
    if (!this.submissionFeedback) return '';

    const fb = this.submissionFeedback;
    const isUnlocked = fb.ok || this.revealedOrderSolution;

    const tiersHtml = fb.tiers
      ? `
        <ol class="resolution-steps">
          ${fb.tiers
            .map(
              (tier) => `
              <li>
                <span class="res-rank">Tier #${tier.tierIndex}${
                tier.isOverlappingTier ? ' (Tie)' : ''
              }</span>
                <div class="res-body">
                  ${tier.entries
                    .map(
                      (e) => `
                      <div class="res-entry-line">
                        <img src="${escapeHtml(getPokemonSpriteUrl(e.species))}" alt="" width="28" height="28" />
                        <div style="flex:1; min-width:0;">
                          <div class="res-title">
                            <strong>${escapeHtml(e.species)}</strong> (${
                        e.side === 'ally' ? 'Ally' : 'Foe'
                      }) used <strong>${escapeHtml(e.moveName)}</strong>
                            <span class="res-pills">
                              <span class="prio-tag">Prio ${escapeHtml(
                                formatPriorityBadge(e.effectivePriority)
                              )}</span>
                              <span class="speed-stat-pill">${
                                e.isRange
                                  ? `Range ${e.speedMin}–${e.speedMax} (Exact ${e.exactSpeed})`
                                  : `Eff. Spe ${e.exactSpeed}`
                              }${tier.trickRoomActive ? ' · TR' : ''}</span>
                            </span>
                          </div>
                          <div class="res-math">
                            ${escapeHtml(e.priorityReasons.join(' + '))} · ${escapeHtml(
                        e.speedReasons.join(' → ')
                      )}
                          </div>
                          ${
                            e.dynamicNote
                              ? `<div class="res-dynamic-note">${escapeHtml(e.dynamicNote)}</div>`
                              : ''
                          }
                        </div>
                      </div>
                    `
                    )
                    .join('')}
                  ${
                    tier.overlapReason
                      ? `<div class="res-overlap-note">${escapeHtml(tier.overlapReason)}</div>`
                      : ''
                  }
                </div>
              </li>
            `
            )
            .join('')}
        </ol>
      `
      : '';

    const breakdownHtml = fb.breakdown
      ? `
        <ul class="breakdown-list">
          ${fb.breakdown.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
        </ul>
      `
      : '';

    const postSolveTagsHtml =
      isUnlocked && scenario.conceptTags.length > 0
        ? `
          <div class="post-solve-tags">
            <span class="notable-label">Concepts Tested:</span>
            ${scenario.conceptTags
              .map((tag) => `<span class="concept-mini-tag">${escapeHtml(tag)}</span>`)
              .join('')}
          </div>
        `
        : '';

    const showRevealBtn =
      scenario.mode === 'turn-order' && !fb.ok && !this.revealedOrderSolution;

    return `
      <div class="resolution-card ${fb.ok ? 'is-ok' : 'is-err'}">
        <div class="resolution-head">
          <strong>${escapeHtml(fb.headline)}</strong>
          <div style="display:flex; gap:0.4rem;">
            ${
              showRevealBtn
                ? `<button type="button" class="btn btn-sm" id="btn-reveal-order">Show Breakdown</button>`
                : ''
            }
            ${
              fb.ok
                ? `<button type="button" class="btn btn-sm btn-primary" id="btn-next-battle">${
                    this.sourceMode === 'endless' ? 'Next Random Puzzle →' : 'Try Endless Random →'
                  }</button>`
                : ''
            }
          </div>
        </div>
        <p class="resolution-detail">${escapeHtml(fb.detail)}</p>
        ${
          fb.tieFlags && fb.tieFlags.length > 0
            ? `
              <div class="tie-flag-callout">
                <strong>⇔ Speed-Range Tie Flagged (Either Order Accepted):</strong>
                <ul>
                  ${fb.tieFlags.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}
                </ul>
              </div>
            `
            : ''
        }
        ${tiersHtml}
        ${breakdownHtml}
        ${postSolveTagsHtml}
        ${
          isUnlocked
            ? `<div class="takeaway-box"><strong>Competitive Takeaway:</strong> ${escapeHtml(
                scenario.takeaway
              )}</div>`
            : ''
        }
      </div>
    `;
  }

  private handleTurnOrderSubmit(scenario: BattleScenario): void {
    const expectedTiers = resolveTurnTiers(scenario.actors, scenario.field, this.revealFoeSpeeds);
    if (this.pickedOrder.length !== scenario.actors.length) return;

    this.progress.attemptsById[scenario.id] = (this.progress.attemptsById[scenario.id] ?? 0) + 1;

    let offset = 0;
    const isValidOrder = expectedTiers.every((expTier) => {
      const chunk = this.pickedOrder.slice(offset, offset + expTier.entries.length);
      offset += expTier.entries.length;
      const chunkSet = new Set(chunk);
      if (chunkSet.size !== expTier.entries.length) return false;
      return expTier.entries.every((e) => chunkSet.has(e.slot));
    });

    if (isValidOrder) {
      if (!this.progress.solvedIds.includes(scenario.id)) {
        this.progress.solvedIds.push(scenario.id);
      }
      if (
        !this.progress.hintsUsedById[scenario.id] &&
        !this.revealFoeSpeeds &&
        this.progress.attemptsById[scenario.id] === 1 &&
        !this.progress.cleanSolveIds.includes(scenario.id)
      ) {
        this.progress.cleanSolveIds.push(scenario.id);
      }
      saveBattleProgress(this.progress);
      this.revealedOrderSolution = true;
      const tieFlags = this.buildTieFlags(expectedTiers);
      this.submissionFeedback = {
        ok: true,
        headline:
          tieFlags.length > 0
            ? 'Turn Order Verified! (Speed Tie Flagged)'
            : 'Turn Order Verified!',
        detail: this.revealFoeSpeeds
          ? 'You nailed the exact 1–4 resolution order using revealed Speeds.'
          : tieFlags.length > 0
            ? 'Your order is valid! Pokémon with overlapping hidden Lv.50 Speed ranges were accepted in either order and flagged below.'
            : 'Clean read! Every Speed range and priority bracket was cleanly separated.',
        tieFlags,
        tiers: expectedTiers,
      };
    } else {
      saveBattleProgress(this.progress);
      this.submissionFeedback = {
        ok: false,
        headline: 'Not Quite — Check Priority Brackets & Speed Ranges',
        detail:
          'Check priority brackets, Trick Room reversal, or Speed modifiers on one of your picks. (Use Hints or Show Breakdown if stuck.)',
      };
    }
    this.render();
  }

  private matchesSolution(
    picked: { moveId: string | null; targetSlot: PokemonSlotId | null },
    sol: BattlePlaySolution
  ): boolean {
    return (
      picked.moveId === sol.moveId &&
      (sol.targetSlot === undefined || sol.targetSlot === picked.targetSlot)
    );
  }

  private handleBestPlaySubmit(scenario: BestPlayScenario): void {
    this.progress.attemptsById[scenario.id] = (this.progress.attemptsById[scenario.id] ?? 0) + 1;

    if (scenario.commandMode === 'dual' && scenario.validTurnSolutions) {
      const a1 = this.commandSelections['ally-1'];
      const a2 = this.commandSelections['ally-2'];
      if (!this.isAllySelectionComplete(scenario, 'ally-1') || !this.isAllySelectionComplete(scenario, 'ally-2')) {
        return;
      }

      const matches = scenario.validTurnSolutions.some(
        (sol) => this.matchesSolution(a1, sol.ally1) && this.matchesSolution(a2, sol.ally2)
      );

      if (matches) {
        if (!this.progress.solvedIds.includes(scenario.id)) {
          this.progress.solvedIds.push(scenario.id);
        }
        if (
          !this.progress.hintsUsedById[scenario.id] &&
          this.progress.attemptsById[scenario.id] === 1 &&
          !this.progress.cleanSolveIds.includes(scenario.id)
        ) {
          this.progress.cleanSolveIds.push(scenario.id);
        }
        saveBattleProgress(this.progress);
        this.submissionFeedback = {
          ok: true,
          headline: `Winning 2v2 Turn Executed: ${this.formatSelectionSummary(
            scenario,
            'ally-1'
          )} + ${this.formatSelectionSummary(scenario, 'ally-2')}`,
          detail: scenario.setupSummary,
          breakdown: scenario.winningBreakdown,
        };
      } else {
        saveBattleProgress(this.progress);
        const k1Spec = a1.targetSlot ? `a1:${a1.moveId}@${a1.targetSlot}` : `a1:${a1.moveId}`;
        const k2Spec = a2.targetSlot ? `a2:${a2.moveId}@${a2.targetSlot}` : `a2:${a2.moveId}`;
        const trapReason =
          scenario.trapFeedback[k1Spec] ??
          scenario.trapFeedback[`a1:${a1.moveId}`] ??
          scenario.trapFeedback[k2Spec] ??
          scenario.trapFeedback[`a2:${a2.moveId}`] ??
          'Those two commands leave a gap on the board—check friendly fire, partner buffs, Covert Cloak, or target focus!';
        this.submissionFeedback = {
          ok: false,
          headline: 'Turn Punished — Adjust Your Dual Commands',
          detail: trapReason,
        };
      }
      this.render();
      return;
    }

    // Single command mode
    const sel = this.commandSelections[scenario.controlledSlot];
    if (!this.isAllySelectionComplete(scenario, scenario.controlledSlot)) return;

    const matches = scenario.validSolutions.some((sol) => this.matchesSolution(sel, sol));
    const controlled = scenario.actors.find((a) => a.slot === scenario.controlledSlot);
    const move = controlled?.moves?.find((m) => m.id === sel.moveId);

    if (matches && move) {
      if (!this.progress.solvedIds.includes(scenario.id)) {
        this.progress.solvedIds.push(scenario.id);
      }
      if (
        !this.progress.hintsUsedById[scenario.id] &&
        this.progress.attemptsById[scenario.id] === 1 &&
        !this.progress.cleanSolveIds.includes(scenario.id)
      ) {
        this.progress.cleanSolveIds.push(scenario.id);
      }
      saveBattleProgress(this.progress);
      const targetActor = sel.targetSlot
        ? scenario.actors.find((a) => a.slot === sel.targetSlot)
        : undefined;
      const moveLabel = targetActor ? `${move.name} → ${targetActor.species}` : move.name;
      this.submissionFeedback = {
        ok: true,
        headline: `Winning Play Executed: ${moveLabel}`,
        detail: scenario.setupSummary,
        breakdown: scenario.winningBreakdown,
      };
    } else if (move) {
      saveBattleProgress(this.progress);
      const specificKey = sel.targetSlot ? `${move.id}@${sel.targetSlot}` : move.id;
      const trapReason =
        scenario.trapFeedback[specificKey] ??
        scenario.trapFeedback[move.id] ??
        'That line falls short against the opposing board state—check Abilities, Items, or Priority interactions!';
      this.submissionFeedback = {
        ok: false,
        headline: 'Play Punished — Try Another Line',
        detail: trapReason,
      };
    }
    this.render();
  }

  render(): void {
    const scenario = this.getCurrentScenario();
    const todayKey = getLocalDateKey();
    const solvedCount = this.progress.solvedIds.length;
    const cleanCount = this.progress.cleanSolveIds.length;
    const isSolved = this.progress.solvedIds.includes(scenario.id);

    const foes = scenario.actors.filter((a) => a.side === 'foe');
    const allies = scenario.actors.filter((a) => a.side === 'ally');

    const difficulties: BattleDifficulty[] = ['Easy', 'Medium', 'Hard'];
    const activeEndless = this.activeEndlessSpec[this.activeMode];
    const diffDesc = this.getDifficultyDescription(this.activeMode, this.endlessDifficulty);

    const sourceControlsHtml =
      this.sourceMode === 'daily'
        ? `
          <div class="daily-seed-bar battle-seed-bar is-daily">
            <div class="daily-seed-label">
              <strong>Daily Seed · ${escapeHtml(formatDateLabel(this.dailyDateKey))}</strong>
              <span>Procedural 2v2 battle puzzle for this calendar day.</span>
            </div>
            <div class="daily-seed-controls">
              <button type="button" class="btn btn-sm" id="btn-battle-prev-day">← Prev Day</button>
              <input
                type="date"
                class="daily-date-input"
                id="input-battle-date"
                value="${escapeHtml(this.dailyDateKey)}"
                max="${escapeHtml(todayKey)}"
                aria-label="Choose daily battle puzzle date"
              />
              <button type="button" class="btn btn-sm" id="btn-battle-next-day" ${
                this.dailyDateKey >= todayKey ? 'disabled' : ''
              }>Next Day →</button>
              ${
                this.dailyDateKey !== todayKey
                  ? `<button type="button" class="btn btn-sm btn-primary" id="btn-battle-today">Today</button>`
                  : ''
              }
            </div>
          </div>
        `
        : `
          <div class="daily-seed-bar battle-seed-bar is-endless">
            <div class="endless-diff-col">
              <div class="endless-diff-row">
                <span class="endless-mode-tag">Next Puzzle Difficulty</span>
                <div class="filter-pills" role="group" aria-label="Endless puzzle difficulty">
                  ${difficulties
                    .map(
                      (d) => `
                        <button
                          type="button"
                          class="pill-btn ${this.endlessDifficulty === d ? 'is-active' : ''}"
                          data-endless-diff="${d}"
                        >${escapeHtml(d)}</button>
                      `
                    )
                    .join('')}
                </div>
              </div>
              <div class="endless-diff-desc">
                <strong>${escapeHtml(this.endlessDifficulty)}:</strong> ${escapeHtml(diffDesc)}
                ${
                  activeEndless.difficulty !== this.endlessDifficulty
                    ? ` · <em>Click New Random Puzzle to generate a ${escapeHtml(
                        this.endlessDifficulty
                      )} board.</em>`
                    : ''
                }
              </div>
            </div>
            <button type="button" class="btn btn-primary" id="btn-new-random-battle">
              🎲 New Random Puzzle
            </button>
          </div>
        `;

    const reports = loadIssueReports();
    const bannerReportsBtn =
      reports.length > 0
        ? `<button type="button" class="btn btn-sm" id="btn-open-reports">Reports (${reports.length})</button>`
        : '';

    this.container.innerHTML = `
      <div class="battle-top-bar">
        <div>
          <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
            <h2 style="font-size:1.2rem; margin:0;">Doubles Battle Puzzles</h2>
            <span class="difficulty-badge">${solvedCount} Solved · ${cleanCount} Clean</span>
            ${bannerReportsBtn}
          </div>
          <p style="margin:0.2rem 0 0; font-size:0.86rem; color:var(--ink-secondary);">
            Procedurally generated 2v2 VGC Doubles boards from Pokémon Champions (Reg M-D).
          </p>
        </div>
        <div class="battle-mode-switches">
          <div class="switch-group">
            <span class="switch-group-label">Puzzle Type</span>
            <div class="segmented-control is-type" role="group" aria-label="Puzzle type">
              <button type="button" class="seg-btn ${
                this.activeMode === 'turn-order' ? 'is-active' : ''
              }" data-battle-mode="turn-order">Turn Order</button>
              <button type="button" class="seg-btn ${
                this.activeMode === 'best-play' ? 'is-active' : ''
              }" data-battle-mode="best-play">Find the Play</button>
            </div>
          </div>
          <span class="switch-divider" aria-hidden="true"></span>
          <div class="switch-group">
            <span class="switch-group-label">Mode</span>
            <div class="segmented-control is-source" role="group" aria-label="Puzzle source">
              <button type="button" class="seg-btn ${
                this.sourceMode === 'daily' ? 'is-active' : ''
              }" data-battle-source="daily">Daily Challenge</button>
              <button type="button" class="seg-btn ${
                this.sourceMode === 'endless' ? 'is-active' : ''
              }" data-battle-source="endless">Endless Generator</button>
            </div>
          </div>
        </div>
      </div>

      ${sourceControlsHtml}

      <div class="battle-workspace">
        <div class="battle-stage-card">
          <div class="scenario-banner">
            <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
              <span class="cat-badge ${
                scenario.mode === 'turn-order' ? 'cat-priority' : 'cat-mechanic'
              }">${scenario.mode === 'turn-order' ? 'Turn Order' : 'Find the Play'}</span>
              <span class="difficulty-badge">${escapeHtml(scenario.difficulty)}</span>
              ${
                scenario.mode === 'best-play' && scenario.commandMode === 'dual'
                  ? `<span class="dual-mode-pill">Dual 2v2 Command</span>`
                  : ''
              }
              ${isSolved ? `<span class="mastery-badge is-mastered">Solved ✓</span>` : ''}
              <button type="button" class="report-btn-trigger" id="btn-report-issue" title="Report a rule, immunity, damage, or UI bug on this puzzle">
                🚩 Report Issue
              </button>
            </div>
            <h3 style="font-size:1.08rem; margin:0.35rem 0 0.2rem;">${escapeHtml(scenario.title)}</h3>
            <p class="scenario-objective">${escapeHtml(scenario.objective)}</p>
            ${
              scenario.mode === 'turn-order'
                ? `<p class="scenario-setup">${escapeHtml(scenario.setupSummary)}</p>`
                : ''
            }
          </div>

          <div class="battle-arena">
            ${this.renderFieldBanner(scenario)}
            <div class="battle-sides-grid">
              <div class="battle-side-row side-foe-row">
                <div class="side-caption">Opposing Team (Click Target / Order)</div>
                <div class="battle-cards-pair">
                  ${foes.map((a) => this.renderActorCard(scenario, a, 'foe')).join('')}
                </div>
              </div>
              <div class="battle-side-row side-ally-row">
                <div class="side-caption">Your Team (Open Team Sheet · Lv.50)</div>
                <div class="battle-cards-pair">
                  ${allies.map((a) => this.renderActorCard(scenario, a, 'ally')).join('')}
                </div>
              </div>
            </div>
          </div>

          ${this.renderSpeedRangeGraphic(scenario)}

          ${
            scenario.mode === 'best-play' && this.hintOpen
              ? `<div class="battle-hint-banner"><strong>Tactical Hint:</strong> ${escapeHtml(
                  scenario.setupSummary
                )} ${escapeHtml(scenario.hint)}</div>`
              : ''
          }

          ${
            scenario.mode === 'turn-order'
              ? this.renderTurnOrderControls(scenario)
              : this.renderBestPlayControls(scenario)
          }

          ${this.renderResolutionPanel(scenario)}
        </div>
      </div>
      ${this.renderReportModal(scenario)}
      ${this.renderReportsDrawer()}
    `;

    this.attachEvents(scenario);
  }

  private attachEvents(scenario: BattleScenario): void {
    this.container.querySelectorAll<HTMLButtonElement>('[data-battle-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.battleMode as BattleMode;
        if (nextMode && nextMode !== this.activeMode) {
          this.activeMode = nextMode;
          this.resetInteractionState();
          this.render();
        }
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-battle-source]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSource = btn.dataset.battleSource as BattleSource;
        if (nextSource && nextSource !== this.sourceMode) {
          this.sourceMode = nextSource;
          this.resetInteractionState();
          this.render();
        }
      });
    });

    this.container.querySelector('#btn-battle-prev-day')?.addEventListener('click', () => {
      this.dailyDateKey = shiftDateKey(this.dailyDateKey, -1);
      this.resetInteractionState();
      this.render();
    });

    this.container.querySelector('#btn-battle-next-day')?.addEventListener('click', () => {
      const next = shiftDateKey(this.dailyDateKey, 1);
      const today = getLocalDateKey();
      if (next <= today) {
        this.dailyDateKey = next;
        this.resetInteractionState();
        this.render();
      }
    });

    this.container.querySelector('#btn-battle-today')?.addEventListener('click', () => {
      this.dailyDateKey = getLocalDateKey();
      this.resetInteractionState();
      this.render();
    });

    this.container
      .querySelector<HTMLInputElement>('#input-battle-date')
      ?.addEventListener('change', (e) => {
        const val = (e.target as HTMLInputElement).value;
        if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
          const today = getLocalDateKey();
          this.dailyDateKey = val > today ? today : val;
          this.resetInteractionState();
          this.render();
        }
      });

    this.container.querySelectorAll<HTMLButtonElement>('[data-endless-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextDiff = btn.dataset.endlessDiff as BattleDifficulty;
        if (nextDiff && nextDiff !== this.endlessDifficulty) {
          this.endlessDifficulty = nextDiff;
          this.render();
        }
      });
    });

    this.container.querySelector('#btn-new-random-battle')?.addEventListener('click', () => {
      this.rollNextRandomPuzzle();
    });

    this.container.querySelector('#btn-battle-hint')?.addEventListener('click', () => {
      this.hintOpen = !this.hintOpen;
      if (this.hintOpen && !this.progress.hintsUsedById[scenario.id]) {
        this.progress.hintsUsedById[scenario.id] = true;
        saveBattleProgress(this.progress);
      }
      this.render();
    });

    // Arena Pokémon card clicks (Tier toggling OR Target picking)
    this.container.querySelectorAll<HTMLElement>('[data-arena-slot]').forEach((card) => {
      const handler = () => {
        const slot = card.dataset.arenaSlot as PokemonSlotId;
        if (!slot) return;
        if (scenario.mode === 'turn-order') {
          this.toggleSlotInOrder(slot);
        } else {
          const actingSlot = this.getActiveCommandSlot(scenario);
          this.commandSelections[actingSlot].targetSlot = slot;
          if (scenario.commandMode === 'dual') {
            const other: AllySlot = actingSlot === 'ally-1' ? 'ally-2' : 'ally-1';
            if (!this.isAllySelectionComplete(scenario, other)) {
              this.activeCommandAlly = other;
            }
          }
          this.submissionFeedback = null;
          this.render();
        }
      };
      card.addEventListener('click', handler);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handler();
        }
      });
    });

    if (scenario.mode === 'turn-order') {
      this.container.querySelectorAll<HTMLElement>('[data-toggle-order]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const slot = btn.dataset.toggleOrder as PokemonSlotId;
          if (slot) this.toggleSlotInOrder(slot);
        });
      });

      this.container.querySelector('#btn-hint-speed-factors')?.addEventListener('click', () => {
        this.hintSpeedFactors = !this.hintSpeedFactors;
        if (this.hintSpeedFactors && !this.progress.hintsUsedById[scenario.id]) {
          this.progress.hintsUsedById[scenario.id] = true;
          saveBattleProgress(this.progress);
        }
        this.render();
      });

      this.container.querySelector('#btn-hint-speed-ranges')?.addEventListener('click', () => {
        this.revealSpeedRanges = !this.revealSpeedRanges;
        if (this.revealSpeedRanges && !this.progress.hintsUsedById[scenario.id]) {
          this.progress.hintsUsedById[scenario.id] = true;
          saveBattleProgress(this.progress);
        }
        this.render();
      });

      this.container.querySelector('#btn-hint-priorities')?.addEventListener('click', () => {
        this.revealMovePriorities = !this.revealMovePriorities;
        if (this.revealMovePriorities && !this.progress.hintsUsedById[scenario.id]) {
          this.progress.hintsUsedById[scenario.id] = true;
          saveBattleProgress(this.progress);
        }
        this.render();
      });

      this.container.querySelector('#btn-order-undo')?.addEventListener('click', () => {
        this.pickedOrder.pop();
        this.submissionFeedback = null;
        this.render();
      });

      this.container.querySelector('#btn-order-clear')?.addEventListener('click', () => {
        this.pickedOrder = [];
        this.submissionFeedback = null;
        this.render();
      });

      this.container.querySelector('#btn-reveal-speeds')?.addEventListener('click', () => {
        this.revealFoeSpeeds = true;
        this.progress.hintsUsedById[scenario.id] = true;
        saveBattleProgress(this.progress);
        this.submissionFeedback = null;
        this.render();
      });

      this.container.querySelector('#btn-submit-order')?.addEventListener('click', () => {
        this.handleTurnOrderSubmit(scenario);
      });

      this.container.querySelector('#btn-reveal-order')?.addEventListener('click', () => {
        this.revealedOrderSolution = true;
        this.progress.hintsUsedById[scenario.id] = true;
        saveBattleProgress(this.progress);
        const expectedTiers = resolveTurnTiers(scenario.actors, scenario.field, this.revealFoeSpeeds);
        const tieFlags = this.buildTieFlags(expectedTiers);
        this.submissionFeedback = {
          ok: false,
          headline: 'Turn Order Breakdown',
          detail: 'Review how Priority Brackets, Dynamic Tailwind, and Lv.50 Speed ranges resolved:',
          tieFlags,
          tiers: expectedTiers,
        };
        this.render();
      });
    } else {
      this.container.querySelectorAll<HTMLButtonElement>('[data-command-ally]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const slot = btn.dataset.commandAlly as AllySlot;
          if (slot) {
            this.activeCommandAlly = slot;
            this.render();
          }
        });
      });

      this.container.querySelectorAll<HTMLButtonElement>('[data-select-move]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const actingSlot = this.getActiveCommandSlot(scenario);
          const moveId = btn.dataset.selectMove ?? null;
          const controlled = scenario.actors.find((a) => a.slot === actingSlot);
          const move = controlled?.moves?.find((m) => m.id === moveId);
          this.commandSelections[actingSlot].moveId = moveId;

          if (move) {
            const validTargets = this.getValidTargetsForMove(scenario, actingSlot, move);
            if (!validTargets.some((t) => t.slot === this.commandSelections[actingSlot].targetSlot)) {
              this.commandSelections[actingSlot].targetSlot = null;
            }
            if (validTargets.length === 0 && scenario.commandMode === 'dual') {
              const other: AllySlot = actingSlot === 'ally-1' ? 'ally-2' : 'ally-1';
              if (!this.isAllySelectionComplete(scenario, other)) {
                this.activeCommandAlly = other;
              }
            }
          } else {
            this.commandSelections[actingSlot].targetSlot = null;
          }
          this.submissionFeedback = null;
          this.render();
        });
      });

      this.container.querySelectorAll<HTMLButtonElement>('[data-select-target]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const actingSlot = this.getActiveCommandSlot(scenario);
          this.commandSelections[actingSlot].targetSlot =
            (btn.dataset.selectTarget as PokemonSlotId) ?? null;
          if (scenario.commandMode === 'dual') {
            const other: AllySlot = actingSlot === 'ally-1' ? 'ally-2' : 'ally-1';
            if (!this.isAllySelectionComplete(scenario, other)) {
              this.activeCommandAlly = other;
            }
          }
          this.submissionFeedback = null;
          this.render();
        });
      });

      this.container.querySelector('#btn-submit-play')?.addEventListener('click', () => {
        this.handleBestPlaySubmit(scenario);
      });
    }

    this.container.querySelector('#btn-next-battle')?.addEventListener('click', () => {
      this.rollNextRandomPuzzle();
    });

    this.container.querySelector('#btn-report-issue')?.addEventListener('click', () => {
      this.reportModalOpen = true;
      this.reportsDrawerOpen = false;
      this.submittedReport = null;
      this.submittedIssueUrl = null;
      this.submittedIssueNumber = null;
      this.copiedReportId = null;
      this.render();
    });

    this.container.querySelector('#btn-open-reports')?.addEventListener('click', () => {
      this.reportsDrawerOpen = true;
      this.reportModalOpen = false;
      this.copiedReportId = null;
      this.render();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-report-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.reportCategory = (btn.dataset.reportCat as IssueCategory) ?? 'immunity';
        this.render();
      });
    });

    this.container
      .querySelector<HTMLTextAreaElement>('#input-report-note')
      ?.addEventListener('input', (e) => {
        this.reportNote = (e.target as HTMLTextAreaElement).value;
      });

    this.container.querySelectorAll<HTMLButtonElement>('[data-close-report]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.reportModalOpen = false;
        this.render();
      });
    });

    this.container.querySelector('#btn-close-reports-drawer')?.addEventListener('click', () => {
      this.reportsDrawerOpen = false;
      this.render();
    });

    this.container.querySelector('#btn-submit-report')?.addEventListener('click', () => {
      const report: PuzzleIssueReport = {
        id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
        category: this.reportCategory,
        note: this.reportNote.trim(),
        scenarioId: scenario.id,
        title: scenario.title,
        mode: scenario.mode,
        difficulty: scenario.difficulty,
        snapshot: JSON.parse(JSON.stringify(scenario)),
      };
      saveIssueReport(report);
      this.submittedReport = report;
      this.submittedIssueUrl = null;
      this.submittedIssueNumber = null;
      fetch('/api/report-issue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as {
            issueUrl?: string | null;
            issueNumber?: number | null;
          };
          if (
            data.issueUrl &&
            this.reportModalOpen &&
            this.submittedReport?.id === report.id
          ) {
            this.submittedIssueUrl = data.issueUrl;
            this.submittedIssueNumber = data.issueNumber ?? null;
            this.render();
          }
        })
        .catch(() => {
          // Local storage persistence already succeeded
        });
      this.render();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-copy-report]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.copyReport;
        if (!id) return;
        const target =
          this.submittedReport?.id === id
            ? this.submittedReport
            : loadIssueReports().find((r) => r.id === id);
        if (!target) return;
        const md = this.formatReportMarkdown(target);
        navigator.clipboard?.writeText(md).catch(() => {});
        this.copiedReportId = id;
        this.render();
      });
    });

    this.container.querySelector('#btn-clear-reports')?.addEventListener('click', () => {
      clearIssueReports();
      this.reportsDrawerOpen = false;
      this.render();
    });
  }

  private formatReportMarkdown(report: PuzzleIssueReport): string {
    const sc = report.snapshot;
    const catLabel = ISSUE_CATEGORIES.find((c) => c.key === report.category)?.label ?? report.category;
    const fieldBits = [
      sc.field.trickRoom ? 'Trick Room' : null,
      sc.field.weather ? `Weather: ${sc.field.weather}` : null,
      sc.field.terrain ? `Terrain: ${sc.field.terrain}` : null,
      sc.field.allyTailwind ? 'Ally Tailwind' : null,
      sc.field.foeTailwind ? 'Foe Tailwind' : null,
    ]
      .filter(Boolean)
      .join(', ');

    const mons = sc.actors
      .map(
        (a) =>
          `- [${a.side}] **${a.species}** (${a.types.join('/')}) · ${a.hpPercent}% HP · Spe ${a.speedStat} · Ability: ${a.ability} · Item: ${a.item ?? 'None'}${a.selectedMove ? ` · Move: ${a.selectedMove.name}` : ''}`
      )
      .join('\n');

    return [
      `### PokéGrid Bug Report (${catLabel})`,
      `- **Title**: ${report.title}`,
      `- **Scenario ID**: \`${report.scenarioId}\``,
      `- **Mode / Difficulty**: ${report.mode} / ${report.difficulty}`,
      `- **Objective**: ${sc.objective}`,
      `- **Setup**: ${sc.setupSummary}`,
      `- **Field**: ${fieldBits || 'Clear'}`,
      report.note ? `- **Details**: ${report.note}` : null,
      `\n**Board Snapshot:**\n${mons}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private renderReportModal(scenario: BattleScenario): string {
    if (!this.reportModalOpen) return '';
    const boardSummary = scenario.actors
      .map((a) => `${a.species} (${a.ability}, ${a.hpPercent}% HP)`)
      .join(' · ');

    if (this.submittedReport) {
      const copied = this.copiedReportId === this.submittedReport.id;
      const issueLinkHtml = this.submittedIssueUrl
        ? `<a href="${escapeHtml(
            this.submittedIssueUrl
          )}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">View GitHub Issue ${
            this.submittedIssueNumber ? `#${this.submittedIssueNumber}` : ''
          } →</a>`
        : '';
      return `
        <div class="report-overlay" role="dialog" aria-modal="true" aria-label="Issue report submitted">
          <div class="report-modal">
            <div class="resolution-head">
              <strong>Report Submitted &amp; Saved</strong>
              <button type="button" class="btn btn-sm btn-ghost" data-close-report>Close</button>
            </div>
            <p class="report-subtitle">
              Captured snapshot for <strong>${escapeHtml(scenario.title)}</strong> (<code>${escapeHtml(
        scenario.id
      )}</code>). ${
        this.submittedIssueUrl
          ? 'Opened a GitHub Issue and saved locally to your Reports history.'
          : 'Logged to server and saved to your browser\'s Reports history.'
      }
            </p>
            <div class="report-actions">
              ${issueLinkHtml}
              <button type="button" class="btn btn-sm" data-copy-report="${escapeHtml(
                this.submittedReport.id
              )}">${copied ? 'Copied Markdown ✓' : 'Copy Markdown Report'}</button>
              <button type="button" class="btn btn-primary btn-sm" data-close-report>Done</button>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="report-overlay" role="dialog" aria-modal="true" aria-label="Report a puzzle issue">
        <div class="report-modal">
          <div class="resolution-head">
            <strong>🚩 Report Puzzle Issue</strong>
            <button type="button" class="btn btn-sm btn-ghost" data-close-report>Cancel</button>
          </div>
          <div class="report-preview-box">
            <div><strong>${escapeHtml(scenario.title)}</strong> · <code>${escapeHtml(scenario.id)}</code></div>
            <div class="report-board-line">${escapeHtml(boardSummary)}</div>
          </div>
          <div class="report-cat-row" role="group" aria-label="Issue category">
            ${ISSUE_CATEGORIES.map(
              (c) => `
                <button type="button" class="pill-btn ${
                  this.reportCategory === c.key ? 'is-active' : ''
                }" data-report-cat="${c.key}">${escapeHtml(c.label)}</button>
              `
            ).join('')}
          </div>
          <textarea
            id="input-report-note"
            class="report-textarea"
            rows="3"
            placeholder="Describe what looks wrong (e.g., Rotom-Wash has Levitate so it's immune to Earthquake)…"
          >${escapeHtml(this.reportNote)}</textarea>
          <div class="report-actions">
            <button type="button" class="btn btn-primary" id="btn-submit-report">Submit Report</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderReportsDrawer(): string {
    if (!this.reportsDrawerOpen) return '';
    const reports = loadIssueReports();
    return `
      <div class="report-overlay" role="dialog" aria-modal="true" aria-label="Saved issue reports">
        <div class="report-modal">
          <div class="resolution-head">
            <strong>Saved Issue Reports (${reports.length})</strong>
            <div style="display:flex; gap:0.4rem;">
              ${
                reports.length > 0
                  ? `<button type="button" class="btn btn-sm btn-ghost" id="btn-clear-reports">Clear All</button>`
                  : ''
              }
              <button type="button" class="btn btn-sm" id="btn-close-reports-drawer">Close</button>
            </div>
          </div>
          <div class="reports-list">
            ${
              reports.length === 0
                ? '<p class="report-subtitle">No saved reports yet.</p>'
                : reports
                    .map((r) => {
                      const catLabel =
                        ISSUE_CATEGORIES.find((c) => c.key === r.category)?.label ?? r.category;
                      const copied = this.copiedReportId === r.id;
                      return `
                        <div class="report-item-card">
                          <div class="resolution-head">
                            <strong>${escapeHtml(r.title)}</strong>
                            <span class="concept-mini-tag">${escapeHtml(catLabel)}</span>
                          </div>
                          ${
                            r.note
                              ? `<p class="report-item-note">${escapeHtml(r.note)}</p>`
                              : ''
                          }
                          <div class="report-item-foot">
                            <code>${escapeHtml(r.scenarioId)}</code>
                            <button type="button" class="btn btn-sm" data-copy-report="${escapeHtml(
                              r.id
                            )}">${copied ? 'Copied ✓' : 'Copy Markdown'}</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
        </div>
      </div>
    `;
  }
}

// Keep unused export check satisfied if needed
void getLv50SpeedRange;
