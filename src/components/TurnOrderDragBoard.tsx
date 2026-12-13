import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DraggableRenderer, translate, type Draggable } from 'dragology';
import type { PokemonSlotId } from '../types';

export interface TurnOrderCardInfo {
  slot: PokemonSlotId;
  species: string;
  side: 'ally' | 'foe';
  moveName: string;
  basePriority: number;
  isPriorityMod: boolean;
  spriteUrl: string;
  typeColor: string;
  speedLabel: string;
}

export interface TurnOrderDragBoardProps {
  cards: TurnOrderCardInfo[];
  pickedTiers: PokemonSlotId[][];
  revealFoeSpeeds: boolean;
  onChangeTiers: (nextTiers: PokemonSlotId[][]) => void;
}

type LaneTuple = [
  PokemonSlotId[],
  PokemonSlotId[],
  PokemonSlotId[],
  PokemonSlotId[],
];

interface TierBoardState {
  unplaced: PokemonSlotId[];
  lanes: LaneTuple;
}

function cloneLanes(lanes: LaneTuple): LaneTuple {
  return [
    [...lanes[0]],
    [...lanes[1]],
    [...lanes[2]],
    [...lanes[3]],
  ];
}

function buildBoardState(
  cards: TurnOrderCardInfo[],
  pickedTiers: PokemonSlotId[][]
): TierBoardState {
  const placed = new Set<PokemonSlotId>();
  const lanes: LaneTuple = [[], [], [], []];

  for (let i = 0; i < 4; i++) {
    const src = pickedTiers[i] ?? [];
    for (const slot of src) {
      if (!placed.has(slot)) {
        lanes[i].push(slot);
        placed.add(slot);
      }
    }
  }

  const unplaced = cards.map((c) => c.slot).filter((s) => !placed.has(s));
  return { unplaced, lanes };
}

function formatPriorityShort(prio: number, isMod: boolean): string {
  const base = prio === 0 ? 'P0' : prio > 0 ? `+${prio}` : `${prio}`;
  return isMod ? `${base}*` : base;
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function buildCandidateStates(
  state: TierBoardState,
  slot: PokemonSlotId,
  revealFoeSpeeds: boolean
): TierBoardState[] {
  const candidates: TierBoardState[] = [state];

  const sourceLaneIdx = state.lanes.findIndex((lane) => lane.includes(slot));
  const inUnplaced = sourceLaneIdx === -1;

  // Option A: Drop back into Bench / Unplaced (if currently in a tier lane)
  if (!inUnplaced) {
    const nextLanes = cloneLanes(state.lanes);
    nextLanes[sourceLaneIdx] = nextLanes[sourceLaneIdx].filter((s) => s !== slot);
    candidates.push({
      unplaced: [...state.unplaced, slot],
      lanes: nextLanes,
    });
  }

  // Option B: Drop into each of the 4 Tier lanes
  for (let targetLaneIdx = 0; targetLaneIdx < 4; targetLaneIdx++) {
    if (revealFoeSpeeds) {
      // Exact speeds revealed -> strict 1 Pokemon per tier (swap if occupied)
      const targetLane = state.lanes[targetLaneIdx];
      if (targetLane.length === 0) {
        const nextLanes = cloneLanes(state.lanes);
        const nextUnplaced = state.unplaced.filter((s) => s !== slot);
        if (!inUnplaced) {
          nextLanes[sourceLaneIdx] = nextLanes[sourceLaneIdx].filter((s) => s !== slot);
        }
        nextLanes[targetLaneIdx] = [slot];
        candidates.push({ unplaced: nextUnplaced, lanes: nextLanes });
      } else if (targetLane[0] !== slot) {
        const displaced = targetLane[0];
        const nextLanes = cloneLanes(state.lanes);
        let nextUnplaced = state.unplaced.filter((s) => s !== slot);
        if (!inUnplaced) {
          nextLanes[sourceLaneIdx] = nextLanes[sourceLaneIdx].map((s) =>
            s === slot ? displaced : s
          );
        } else {
          nextUnplaced = state.unplaced.map((s) => (s === slot ? displaced : s));
        }
        nextLanes[targetLaneIdx] = [slot];
        candidates.push({ unplaced: nextUnplaced, lanes: nextLanes });
      }
    } else {
      // Opponent speeds hidden -> multiple Pokemon allowed in same tier (Tie)
      const baseUnplaced = state.unplaced.filter((s) => s !== slot);
      const baseLanes = cloneLanes(state.lanes);
      if (!inUnplaced) {
        baseLanes[sourceLaneIdx] = baseLanes[sourceLaneIdx].filter((s) => s !== slot);
      }

      const targetLen = baseLanes[targetLaneIdx].length;
      for (let insertIdx = 0; insertIdx <= targetLen; insertIdx++) {
        const lanesCopy = cloneLanes(baseLanes);
        lanesCopy[targetLaneIdx].splice(insertIdx, 0, slot);
        candidates.push({
          unplaced: baseUnplaced,
          lanes: lanesCopy,
        });
      }
    }
  }

  return candidates;
}

const LANE_TITLES = [
  'Tier #1 · Moves First',
  'Tier #2',
  'Tier #3',
  'Tier #4 · Moves Last',
];

function computeBoardMetrics(boardWidth: number, state: TierBoardState) {
  const padX = 12;
  const innerPadX = 12;
  const gapX = 10;
  const gapY = 8;
  const cols = boardWidth >= 640 ? 4 : 2;
  const laneWidth = boardWidth - padX * 2;
  const cardW = Math.floor((laneWidth - innerPadX * 2 - gapX * (cols - 1)) / cols);
  const cardH = 54;

  const benchRows = cols === 2 ? 2 : 1;
  const benchY = 8;
  const benchH = 28 + benchRows * (cardH + gapY);

  let cursorY = benchY + benchH + 10;
  const laneLayouts = state.lanes.map((lane) => {
    const rows = cols === 2 ? Math.max(1, Math.ceil(Math.max(1, lane.length) / 2)) : 1;
    const laneH = 26 + rows * (cardH + 6);
    const y = cursorY;
    cursorY += laneH + 8;
    return { y, h: laneH };
  });

  const totalH = cursorY + 4;

  return {
    padX,
    innerPadX,
    gapX,
    gapY,
    cols,
    laneWidth,
    cardW,
    cardH,
    benchY,
    benchH,
    laneLayouts,
    totalH,
  };
}

function TurnOrderDragBoardInner({
  cards,
  pickedTiers,
  revealFoeSpeeds,
  onChangeTiers,
}: TurnOrderDragBoardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [boardWidth, setBoardWidth] = useState<number>(700);

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const measure = () => {
      const next = Math.min(720, Math.max(320, Math.floor(el.clientWidth || 700)));
      setBoardWidth(next);
    };
    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, []);

  const boardState = useMemo(
    () => buildBoardState(cards, pickedTiers),
    [cards, pickedTiers]
  );

  const cardBySlot = useMemo(() => {
    const map = new Map<PokemonSlotId, TurnOrderCardInfo>();
    for (const card of cards) {
      map.set(card.slot, card);
    }
    return map;
  }, [cards]);

  const metrics = useMemo(
    () => computeBoardMetrics(boardWidth, boardState),
    [boardWidth, boardState]
  );

  const draggableBoard: Draggable<TierBoardState> = ({ state, d, draggedId }) => {
    const m = computeBoardMetrics(boardWidth, state);
    const cardTextMax = m.cardW >= 155 ? 14 : 11;
    const moveTextMax = m.cardW >= 155 ? 12 : 9;

    const renderPokemonCard = (
      slot: PokemonSlotId,
      cardX: number,
      cardY: number
    ) => {
      const info = cardBySlot.get(slot);
      if (!info) return null;
      const cardId = `card-${slot}`;
      const isDragging = draggedId === cardId;
      const isAlly = info.side === 'ally';

      return (
        <g
          id={cardId}
          transform={translate(cardX, cardY)}
          dragologyZIndex={isDragging ? '/1' : false}
          dragologyOnDrag={() =>
            d
              .closest(buildCandidateStates(state, slot, revealFoeSpeeds))
              .withFloating({ ghost: { opacity: 0.3 } })
          }
        >
          <rect
            width={m.cardW}
            height={m.cardH}
            rx={10}
            fill={isDragging ? '#ffffff' : isAlly ? '#f0fdf4' : '#fff7f7'}
            stroke={isDragging ? '#1d4ed8' : isAlly ? '#86efac' : '#fecaca'}
            strokeWidth={isDragging ? 2 : 1.4}
          />
          <rect
            width={5}
            height={m.cardH}
            rx={3}
            fill={info.typeColor}
          />
          <image
            href={info.spriteUrl}
            width={38}
            height={38}
            transform={translate(8, 8)}
            style={{ imageRendering: 'pixelated', pointerEvents: 'none' }}
          />
          <text
            transform={translate(50, 18)}
            fontSize={12}
            fontWeight={800}
            fill="#111827"
            style={{ pointerEvents: 'none', userSelect: 'none' }}
          >
            {truncateText(info.species, cardTextMax)}
          </text>
          <text
            transform={translate(50, 33)}
            fontSize={10.5}
            fontWeight={600}
            fill="#374151"
            style={{ pointerEvents: 'none', userSelect: 'none' }}
          >
            {`${truncateText(info.moveName, moveTextMax)} (${formatPriorityShort(
              info.basePriority,
              info.isPriorityMod
            )})`}
          </text>
          <text
            transform={translate(50, 46)}
            fontSize={9.5}
            fontWeight={700}
            fill={isAlly ? '#15803d' : '#b91c1c'}
            style={{ pointerEvents: 'none', userSelect: 'none' }}
          >
            {`${isAlly ? 'ALLY' : 'FOE'} · ${info.speedLabel}`}
          </text>
        </g>
      );
    };

    return (
      <g id="turn-order-board-root">
        {/* Staging / Unplaced Bench */}
        <g id="bench-lane" transform={translate(m.padX, m.benchY)}>
          <rect
            width={m.laneWidth}
            height={m.benchH}
            rx={12}
            fill="#f8fafc"
            stroke="#cbd5e1"
            strokeWidth={1.5}
            strokeDasharray="6 4"
          />
          <text
            transform={translate(14, 18)}
            fontSize={10.5}
            fontWeight={800}
            fill="#64748b"
            style={{ pointerEvents: 'none', userSelect: 'none', letterSpacing: '0.04em' }}
          >
            {state.unplaced.length > 0
              ? 'UNPLACED — DRAG POKÉMON INTO TIER #1–#4 BELOW'
              : 'ALL 4 POKÉMON ASSIGNED — DRAG BETWEEN TIERS TO ADJUST'}
          </text>
        </g>

        {/* Tier #1 to Tier #4 Drop Lanes */}
        {state.lanes.map((lane, laneIdx) => {
          const lay = m.laneLayouts[laneIdx];
          const isTie = lane.length > 1;
          const isPopulated = lane.length > 0;
          return (
            <g
              id={`tier-lane-${laneIdx}`}
              transform={translate(m.padX, lay.y)}
            >
              <rect
                width={m.laneWidth}
                height={lay.h}
                rx={12}
                fill={isTie ? '#f5f3ff' : isPopulated ? '#ffffff' : '#f9fafb'}
                stroke={isTie ? '#7c3aed' : isPopulated ? '#94a3b8' : '#e2e8f0'}
                strokeWidth={isTie ? 2 : 1.3}
              />
              <text
                transform={translate(14, 17)}
                fontSize={11}
                fontWeight={800}
                fill={isTie ? '#6d28d9' : '#334155'}
                style={{ pointerEvents: 'none', userSelect: 'none' }}
              >
                {LANE_TITLES[laneIdx]}
              </text>
              {isTie && (
                <text
                  id={`tier-tie-label-${laneIdx}`}
                  transform={translate(m.laneWidth - 14, 17)}
                  textAnchor="end"
                  fontSize={10.5}
                  fontWeight={800}
                  fill="#6d28d9"
                  style={{ pointerEvents: 'none', userSelect: 'none' }}
                >
                  ⇔ Training-Dependent Tie
                </text>
              )}
              {!isPopulated && (
                <text
                  id={`tier-empty-hint-${laneIdx}`}
                  transform={translate(m.laneWidth / 2, lay.h / 2 + 9)}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill="#94a3b8"
                  style={{ pointerEvents: 'none', userSelect: 'none' }}
                >
                  {laneIdx === 0
                    ? 'Drop fastest / highest-priority Pokémon here'
                    : revealFoeSpeeds
                      ? 'Drop 1 Pokémon here'
                      : 'Drop Pokémon here (drop 2+ for a Tie)'}
                </text>
              )}
            </g>
          );
        })}

        {/* Render Unplaced Cards */}
        {state.unplaced.map((slot, idx) => {
          const col = idx % m.cols;
          const row = Math.floor(idx / m.cols);
          const x = m.padX + m.innerPadX + col * (m.cardW + m.gapX);
          const y = m.benchY + 26 + row * (m.cardH + m.gapY);
          return renderPokemonCard(slot, x, y);
        })}

        {/* Render Tier Cards */}
        {state.lanes.map((lane, laneIdx) =>
          lane.map((slot, idx) => {
            const col = idx % m.cols;
            const row = Math.floor(idx / m.cols);
            const lay = m.laneLayouts[laneIdx];
            const x = m.padX + m.innerPadX + col * (m.cardW + m.gapX);
            const y = lay.y + 24 + row * (m.cardH + 6);
            return renderPokemonCard(slot, x, y);
          })
        )}
      </g>
    );
  };

  return (
    <div ref={hostRef} className="drag-board-host">
      <DraggableRenderer
        draggable={draggableBoard}
        state={boardState}
        width={boardWidth}
        height={metrics.totalH}
        onDropState={(nextState) => {
          const compacted = nextState.lanes.filter((lane) => lane.length > 0);
          onChangeTiers(compacted);
        }}
      />
    </div>
  );
}

export function mountTurnOrderDragBoard(
  container: HTMLElement,
  props: TurnOrderDragBoardProps
): Root {
  const root = createRoot(container);
  root.render(<TurnOrderDragBoardInner {...props} />);
  return root;
}
