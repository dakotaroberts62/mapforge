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

## Organic towns (js/gen.js `genTown`)
Towns grow from a central market square (cobble plaza with a well and market stalls). Main roads meander out from the square to 3–4 map edges (sine + noise guided walks, staircase bends); secondary streets branch off and either loop back to another street or end as dead ends; short dirt alleys branch off streets. Streets are 2 cells wide (1 on small maps and for some side streets).
- **Buildings** stand along street frontages, set back 0–2 cells and staggered along the frontage. Footprints are rectangles of varied size or **L-shapes** (`shape:'L'`, `notch`). Building density falls off with distance from the centre. Every building has a door on its street-facing side, joined to the street by a short dirt path when set back.
- **Edge:** fields (`FIELD`) on the outskirts, gardens (`GARDEN`) beside/behind buildings, fences/hedges (`FENCE`) along gardens and field edges, trees scattered and clumped toward the edges.
- **Stream:** a 2-wide winding stream (`WATER`) crosses the town, chosen from 4 candidates (vertical/horizontal × side) to cross streets rather than run along them. Street/lane cells over the stream become `BRIDGE`. If no street crosses it, a short cobble lane is run straight across with a bridge. A lane (`PATH`) crossing the stream also becomes a bridge.
- New tile codes (appended): `FIELD 8` (walkable), `GARDEN 9` (walkable), `BRIDGE 10` (walkable), `FENCE 11` (blocking). `DM.TILE_META[t] = {name,label,walkable}`.
- Deterministic per seed. Connectivity of walkable areas is repaired by opening blocking trees/fences.
- Test: `node tools/test-town.mjs` (100 seeds × 3 sizes: determinism, connectivity, start, street network, doors, stream, bridges, render data, plus dungeon/cave/forest unchanged vs `tools/nontown-hashes.json`).

### Town render data (for the painted renderer)
Computed after the tiles are final, from a forked rng `${seed}|town-data` (never changes tiles):
- `building.cells`: footprint cells `[[x,y]…]` (grid truth). `building.outline`: closed outline polygon in **corner coordinates** (cell (x,y) spans x..x+1, y..y+1), clockwise on screen; rect = 4 corners, L = 6. Still axis-aligned.
- `building.roof = { material:'clay'|'slate'|'thatch', color:'#rrggbb', ridge:'h'|'v', ridges:[{x1,y1,x2,y2}], chimney:{x,y} }`. Ridge segments are in cell coordinates (cell-centre units). L-shapes have two ridges, one per arm, crossing at the inner corner.
- `streets[i] = { kind:'road'|'street'|'loop'|'alley'|'lane', width, center:[[x,y]…] (cells), points:[[x+0.5,y+0.5]…] (cell centres), smooth: points after 2 Chaikin iterations }`.
- Extra bushes `objs` `{t:'bush', x, y, seed, edge:'corner'|'fence-end'|'junction'}` biased to building corners, fence ends and street junctions.
- Doors: `door = {x, y, dx, dy, kind:'door'|'locked'}`. `(x,y)` is the footprint cell on the building's edge; `(dx,dy)` is a unit step pointing **outward**; the door sits on the edge between cell (x,y) and cell (x+dx, y+dy). Renderers draw it at `(x+0.5+dx*0.5, y+0.5+dy*0.5)`.
