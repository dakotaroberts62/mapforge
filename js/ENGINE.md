# MapForge engine API (for rendering/UI)

Plain browser JS, no modules. Load in this order (all attach to `window.DM`):
`rng.js, map-model.js, gen-dungeon.js, gen-cave.js, gen-outdoor.js, gen-town.js, generate.js, tokens.js`
Test: `node tools/test-engine.js [seedsPerCombo] [--quiet]` (prints ASCII samples).

## Generating
```js
const map = DM.generateMap({ type: 'dungeon', seed: 'ABC123', size: 'medium', density: 'normal' });
```
- `type`: `'dungeon' | 'cave' | 'outdoor' | 'town'` (`DM.MAP_TYPES`). `size`: `small 24x16 | medium 36x24 | large 48x32` (`DM.MAP_SIZES`).
- `density`: `'sparse' | 'normal' | 'dense'` (rooms/loops/clutter/trees/buildings). Town only: `layout: 'grid' | 'organic' | 'auto'`.
- `seed`: any string (normalised with `DM.normSeed`); omitted -> `DM.randomSeed()`. Same type+seed+size+density(+layout) => identical map. The resolved seed is in `map.seed`; `map.options` has size/density.
- `DM.normalizeMapOptions(o)` returns the normalised options (use as saved "recipe").

## Map object
```js
{ version, type, seed, width, height, cellSize /*ft, 5*/, options,
  tiles: Uint8Array(width*height),   // row-major: tiles[y*width+x]
  rooms: [{id,kind,x,y,w,h,cx,cy,...}], features: [{id,kind,x,y,...}], startPos: {x,y} }
```
**Tiles** (`DM.TILE.*`, metadata in `DM.TILE_META[code] = {name,label,walkable,blocksSight,difficult}`):

| code | name | walk | sight | notes |
|---|---|---|---|---|
| 0 VOID | | no | blocks | outside the map art (dungeon background) |
| 1 FLOOR | | yes | | dungeon/cave floor |
| 2 WALL | | no | blocks | dungeon walls |
| 3 DOOR | | yes | blocks while closed | always has a `door` feature on the same cell |
| 4 WATER | deep | no | | |
| 5 SHALLOW | | yes | | difficult terrain |
| 6 GRASS, 8 ROAD | | yes | | |
| 7 TREE, 10 ROCK | | no | blocks | cave walls are ROCK |
| 9 BUILDING | | no | blocks | town building footprint (no interiors) |
| 11 STALL, 12 WELL | | no | | town plaza props |

**Rooms**: `kind` = dungeon `entrance|exit|chamber|hall|treasure|shrine|trap|storage` (+ `doors:[{x,y}]`); cave `cavern`; outdoor `clearing|wild`; town `plaza|street|building` (`variant` house/shop/smithy/tavern/temple, `label` for tavern; building `cx,cy` = its door). (x,y,w,h) is a bounding box; (cx,cy) an anchor cell.

**Features** (overlay on tiles; they do **not** block movement, only tiles do). Common: `{id, kind, x, y}`:
- `door` `{orient:'h'|'v', open, locked, secret, facing?}` — `orient:'h'` = door sits in a horizontal wall (passage runs N-S). `secret` doors should be drawn as wall to players (tile is still DOOR/walkable for the DM). Town doors have `facing:'n|s|e|w'` (side facing the street).
- `stairs` `{variant:'up'|'down'}` (dungeon: up = entrance, down = exit; cave likewise)
- `exit` `{variant:'west'|'east'}` (outdoor/town map-edge exits), `bridge` (ROAD tile over water)
- `chest {locked,trapped}`, `trap {variant,hidden,dc}`, `statue`, `altar`, `barrel`, `crate`, `bones`, `rubble`, `mushrooms`, `campfire {lit}`, `ruins`, `stump`, `standing stone`, `well`, `stall {variant,w:2,h:1}` (covers its cell and the one to the right)

`map.startPos` is always a walkable cell where the party appears.

## Helpers
`DM.getTile/setTile/inBounds/isWalkable/blocksSight(map,x,y)`, `DM.neighbors(map,x,y,diag)`, `DM.floodFill`, `DM.regions`, `DM.isConnected(map)`, `DM.distanceMap(map,x,y)` (Int16Array steps, -1 unreachable), `DM.findPath(map,sx,sy,tx,ty,{cost,turn})`, `DM.featureAt/featuresAt/featuresOfKind`, `DM.rectCells`.
Serialize: `DM.serializeMap(map)` -> compact JSON string (tiles RLE `[code,count,...]`), `DM.deserializeMap(str|obj)`, `DM.packMap/unpackMap` (JSON-safe object), `DM.cloneMap`.

## Tokens
```js
{ id, name, kind:'pc'|'npc'|'monster', size:'tiny|small|medium|large|huge|gargantuan',
  x, y /* top-left cell of footprint; null = not placed */, color, initials, icon, hp, maxHp, ac,
  conditions:[], hidden, notes }
```
Footprint (NxN cells): tiny/small/medium 1, large 2, huge 3, gargantuan 4 (`DM.TOKEN_SIZES`). `DM.CONDITIONS` lists the 5e conditions.
- `DM.createToken(props, existingTokens)` (defaults + auto id `t1,t2..`), `DM.validateToken(t)` -> `{ok,errors}`
- `DM.tokenCells(t)`, `DM.tokenAt(tokens,x,y)`
- `DM.placementError(map,tokens,t,x,y)` -> `null | 'out-of-bounds' | 'blocked' | 'occupied'`; `DM.canPlace(...)` boolean
- `DM.moveToken(map,tokens,tokenOrId,x,y)` -> `{ok, reason?}` (mutates only on success; checks whole footprint vs walkable tiles and other tokens)
- `DM.defaultParty()` -> 4 PCs; `DM.placeParty(map, tokens, partyTokens)` clusters them near `startPos`
- `DM.spawnMonsters(map, tokens, {count, salt, minDist=8, hidden})` -> NEW monster tokens placed in rooms away from start (deterministic by `map.seed`+`salt`). Caller appends them.

## Sessions (localStorage keys `mapforge:session:<id>`, schema `DM.SCHEMA_VERSION = 1`)
`session = {id?, name?, map, options?, tokens}`.
- `DM.saveSession(session)` -> `{ok, id, updatedAt}` or `{ok:false, error:'no-storage'|'write-failed…'}`
- `DM.loadSession(id)` -> `{id,name,updatedAt,options,map,tokens}` or `null`; `DM.listSessions()` -> `[{id,name,updatedAt,type,seed,tokenCount}]` newest first; `DM.deleteSession(id)`
- `DM.exportSession(session)` -> JSON string; `DM.importSession(str)` -> session (throws on invalid/newer schema; does not save)
- A session with `options` but no `map` regenerates from the seed. `DM.migrateSession(obj)` runs schema migrations.
