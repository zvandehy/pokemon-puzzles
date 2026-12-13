# PokéGrid — Competitive Pokémon Crossword & Puzzle Craft Studio

PokéGrid is an interactive crossword puzzle web app built around competitive Pokémon mechanics (priority brackets, speed control, abilities, immunities, and field hazards), paired with a **Study Deck** and an interactive **Puzzle Studio** for learning how crosswords are constructed.

## Quick Start

```bash
npm install
npm run validate
npm run dev
```

Open the local URL printed by Vite to play, study, and build custom puzzles.

## Scripts

- `npm run dev` — Start the Vite development server.
- `npm run build` — Run TypeScript type checking (`tsc --noEmit`) and build for production.
- `npm run validate` — Validate `src/data/conceptBank.json` and smoke-test 7 consecutive date-seeded daily grids.

## Date-Seeded Daily Generator

PokéGrid generates a fresh 11×11 **Daily Challenge** every day with zero backend or API key required:
- `src/data/conceptBank.json` holds curated competitive Pokémon concepts (priority brackets, abilities, type immunities, hazards, and items).
- `src/engine/dailyGenerator.ts` seeds a deterministic PRNG (`FNV-1a` + `Mulberry32`) with the local `YYYY-MM-DD` date key so every player gets the exact same interlocking grid for a given day, and can browse previous days using the date switcher.

## Puzzle JSON Format (Exported / Imported via Puzzle Studio)

Custom puzzles exported from or imported into **Puzzle Studio** use this declarative JSON format:

```json
{
  "id": "speed-priority",
  "title": "Speed & Priority",
  "subtitle": "Master turn order, priority brackets, and speed control.",
  "difficulty": "Beginner",
  "size": 9,
  "designLesson": "Compact 9×9 mini-grid...",
  "entries": [
    {
      "answer": "PROTECT",
      "row": 0,
      "col": 7,
      "direction": "D",
      "category": "priority",
      "badge": "Priority +4",
      "clue": "Standard +4 priority shield that blocks almost all incoming moves for one turn",
      "hint": "Fails consecutively more often unless paired with a status reset",
      "studyNote": "Protect sits at +4 priority (faster than Fake Out's +3 and Extreme Speed's +2)..."
    }
  ]
}
```

- `direction`: `"A"` (Across) or `"D"` (Down), 0-indexed `row` and `col`.
- `category`: `"priority" | "ability" | "immunity" | "mechanic"`.
- Run `npm run validate` after editing `src/data/conceptBank.json` to confirm all concept entries and daily seeds remain valid.
