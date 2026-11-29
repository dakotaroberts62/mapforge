# MapForge – D&D battle maps (v1)

Plain HTML/CSS/JS PWA, no build step. Source: `index.html`, `style.css`, `js/*.js`, `sw.js`, `manifest.webmanifest`, `icons/`.

- `dnd-maps.html` – everything inlined in one file (regenerate with `node tools/make-single.mjs`). Works from file://, no offline cache/install/cast (those need http(s)).
- Run locally: `node tools/serve.mjs 8765` → http://localhost:8765/
- Tests (headless Chrome via playwright-core, `cd tools && npm i`): `node tools/test-v1.mjs` (screenshots → `screenshots-v1/`), `node tools/test-more.mjs`, `node tools/test-decor.mjs` (needs the local server for the player-sync part). Decor screenshots: `node tools/shots-decor.mjs` → `screenshots-decor/`.
- Share a map: URL hash `#t=dungeon&s=medium&seed=ABC123`.
- Views: DM view (phone UI), player view (TV): Presentation API cast, same-device player window (`?view=player`), or Mirror mode with hold-bottom-edge peek.

## Live site

The app is on GitHub Pages at **https://dakotaroberts62.github.io/mapforge/** — open that on your phone (Add to Home Screen to install it). Player-only view: https://dakotaroberts62.github.io/mapforge/?view=player

To republish after editing files: commit and `git push` to `main`. Pages updates from the repo root in a minute or two. No build step.


## Decorations (props)
- Code: `js/decor.js` (engine: catalog, placement rules, seeded auto-scatter, encode/decode, vector drawing → `DM.Decor`), `js/decor-ui.js` (DM palette + decor canvas layer, registers as an app extension), `css/decor.css`.
- Use: panel → **Decorations** → 🪑 Decorate opens the palette (themed props first, then "All props"). Pick a prop, tap the map to place (snaps to the grid); tap it again or ⟳ to rotate 90°; drag a selected prop to move it; ⌫ Erase or 🗑 removes. ✨ Scatter = the seeded auto layout, Clear (tap twice) removes all. "Auto-scatter props on new maps" (on by default, stored in `localStorage['mapforge.decor.v1']`).
- Data: item `{id, kind, x, y, rot 0-3, s}` (x,y = top-left of the rotated footprint, `s` = shape variant). Saved as `rec.decor = {v:1, items:[[kind,x,y,rot,s],…]}` on the map record in `mapforge.v1` only once the DM edits props; untouched maps re-scatter from the seed. Old records without `decor` load as before. Synced to the player view in the state message (`state.decor`), included in Save PNG.
- Rules: never on walls/rock/trees/water/doors/stairs; auto-scatter also keeps doorways, dungeon corridors, roads and streets clear and never cuts off part of the map.
- Extension hooks in `app.js` (for new modules such as an initiative tracker or room notes): push an object onto `DM.ext` before `app.js` loads; hooks `init, onMapLoad, onModeChange, onSaveRecord, keepRecord, onBuildState, onRemoteState, onExport, onPointerDown/Move/Up, onTap, onKey` (see the comment at the top of `app.js`).
