# BLASTWIRE — Tactical Demolition Roguelite

Minesweeper inverted into a geometric demolition roguelite. Deduce where the mines are, choose an ignition order, and use the resulting blast paths to complete each sector’s mission.

Play it: https://lallievi-cell.github.io/blastwire/

## Play

- **Build a chain reaction.** Use Fulmine to cross an open line, Specchio to turn a beam, Croce to hit several directions, and Boost to amplify nearby charges that fire after it. The salvo preview assumes your charges are on mines and keeps the outcome of hidden secondary reactions unknown.
- **Master the four drills.** Practice a single salvo at a time on hand-built boards, from reaching two relays with a Croce to bending a beam or routing a chain around a pillar. Successful runs earn separate local records.
- **Choose a contract.** Activate relays, chain marked barrels, or breach plates. Il Bastione exposes its inner gate after the outer gate falls. A single connected reaction can breach both. Tempesta Radio requires the A relay before B, and Omega stays protected until both power relays are active. Clear all six sectors to reach Endless.
- **Choose an arsenal.** Bruto, Volt, and Ombra start with different supplies. Connected reactions earn a chain bonus at extraction. Between sectors, draft relics, upgrade modules, and choose a route with its own objective and resupply.
- **Play with a mouse, touch, or keyboard.** Move on the grid with the arrow keys and use Enter to apply the selected tool. `Z` undoes the last wire and `R` reverses the order. Adjust effect and ambience volumes, reduce motion, and raise board contrast in Impostazioni. The campaign saves locally. A shared link carries the seed and specialist so another player can start the same run.

## Development
```bash
npm install
npm run dev      # Start Vite dev server
npm test         # Run Vitest pure-engine test suite
npm run build    # Type-check and build production bundle into dist/
npm run build:pages # Refresh the root static build used by GitHub Pages
```

The original single-file prototype is preserved in [`_prototype/blastwire.html`](./_prototype/blastwire.html).
