<p align="center"><img src="game/public/icons/icon-512.png" alt="Sorcerer’s Xiangqi icon: the red general shattering his rival" width="200"></p>

<h1 align="center">Sorcerer’s Xiangqi</h1>

<p align="center"><b>English</b> · <a href="README.zh.md">中文</a></p>

Chinese chess (xiangqi) played with towering stone statues on a giant board inside a dark, vaulted gothic hall lit by fire and moonlight. Pieces grind across the flagstones, captured statues shatter, and a checkmate ends with the beaten general exploding while the hall's fires roar. It runs in the browser on desktop, tablet and phone, against the computer, two players on one device, or online in shareable rooms.

**Play:** https://chess.ericccmx.com

| The board | Watching a piece | Checkmate |
|---|---|---|
| ![The whole board](docs/board.jpg) | ![A statue on the showcase stage](docs/showcase.jpg) | ![The beaten general shatters](docs/finale.jpg) |

Built with three.js (rendering, GPU fluid‑sim fire, post effects), a hand‑written xiangqi rules engine and alpha‑beta AI in a Web Worker, a Blender pipeline for the models, and a Cloudflare Worker + Durable Objects for online rooms. The source is public and free for non-commercial use (see [Licence](#licence)).

## Run

```bash
cd game && npm install
npx wrangler dev --port 8787     # rooms server (needs a build in dist/: npx vite build)
npm run dev                      # client on http://127.0.0.1:5181, /api proxied to :8787
```

Modes (Setup button): vs computer with five levels (Novice … Master) and either colour · two players on one device (camera turns to whoever moves) · online rooms: Create room makes a 5‑letter code and a link (`/?room=CODE`); the first two people in a room play, anyone else spectates, rematches swap colours, reloading rejoins.

English by default; Chinese via the button row, the loading screen or Setup (remembered per device). Brightness and sound are remembered too; `?mute` forces silence.

Controls: click a piece, then a glowing point · the default view shows the whole board, swaying gently until you move the camera — drag to turn and tilt it, scroll / pinch / trackpad‑pinch to zoom, two‑finger sideways swipe or arrow keys to turn · `V` cycles the low cinematic views · `R` returns to the whole board · Watch, then tap any piece (red or black; or hover a piece + `F`, or long‑press on touch) shows that statue alone on a dark stage with its move rules: drag to turn it (it keeps spinning a little and drifts when idle), scroll/pinch to zoom, arrows work, ‹ › or `[` `]` step to the next kind of piece, `Esc` / Back returns. On desktop the stage loads the full‑detail model.

Statue meshes on the board are simplified to ~20–29k triangles each (full‑detail copies in `game/public/models/hi/` for the showcase, originals in `game/assets-src/models/`), and shadow maps are only redrawn when something moves. Phones and tablets load `public/models/m/` (same meshes; colour textures up to 1024 px, detail maps 512 px: ~240 MB of GPU textures instead of ~1.1 GB, which iOS would kill the tab over), render at 1.5–2× and get pinch to zoom and long‑press to watch a piece. Regenerate after changing any model: `npm run assets:mobile`. Force either mode with `?q=low` / `?q=high`.

## Deploy

```bash
cd game && npx vite build && npx wrangler deploy
```

`wrangler.jsonc` deploys one Worker (`xiangqi-grand`) that serves `dist/` as static assets, routes `/api/room/:code` to a `Room` Durable Object (authoritative move list, validated with the same rules engine, WebSocket hibernation, rooms forget themselves after 14 idle days), and binds the custom domain chess.ericccmx.com.

Security: `public/_headers` sends a strict CSP (same‑origin only plus Cloudflare Web Analytics, no inline script, `wasm-unsafe-eval` for the Draco decoder), HSTS, `X-Frame-Options: DENY`, nosniff, `Referrer-Policy: no-referrer`, COOP/CORP and a locked‑down Permissions‑Policy. The Worker only accepts `GET`, requires the socket's `Origin` to be this site, validates room codes and client ids, and limits each address to 30 room connections a minute (`CONNECT_LIMIT` rate‑limit binding). Each room caps at 40 sockets, 512‑byte messages and 30 messages per 10 s per socket (oversize/flooding sockets are closed), checks every move field's type and range before the rules engine sees it, and calls games over 600 moves a draw. The client escapes anything from the network before it reaches the page.

## Host your own copy

1. Fork, then `cd game && npm install`.
2. In `game/wrangler.jsonc` change `name` and replace the `routes` entry with your own domain (or delete it to use a `*.workers.dev` address).
3. In `game/public/_headers` replace `wss://chess.ericccmx.com` in `connect-src` with your domain.
4. `npx vite build && npx wrangler deploy` (needs a Cloudflare account; Durable Objects and the rate‑limit binding are on the free plan).

## Original models (Git LFS)

The raw high‑poly source models (`assets/source/`, ~670 MB) and the pre‑simplification piece models (`game/assets-src/models/`) are stored with [Git LFS](https://git-lfs.com). You don't need them to run or deploy the game — the optimised models in `game/public/models/` are ordinary files. To fetch them: `git lfs install` before cloning, or `git lfs pull` afterwards. Blender work files (`blender/work/`) are caches rebuilt by the scripts and aren't in the repo.

## Layout

```
assets/source/        original GLBs (untouched)
blender/scripts/      Blender pipeline (run with: blender -b --python <script> -- <args>)
  process.py          per piece: decimate → surgery → cut old plinth → team colour grade → Draco/WebP GLB
  surgery.py          piece-specific fixes (black advisor: pillar removed; red soldier: face plate + red tassel;
                      red advisor: red tassel; black chariot: smaller orb, bigger dragon)
  texgrade.py         team colour grading of baked PBR textures (red: blackened steel/crimson/gold; black: obsidian/gunmetal);
                      `metalize` turns stone pieces (the red elephant) into cast iron, `cloth` gives a cape its own material when UVs overlap
  pedestal.py         shared team pedestals (red from the red general, black from the black cannon)
  castle.py           castle arena scaled to metres, courtyard floor at y=0
  hall.py             procedural gothic hall (piers, rib vault, lancets, rose window, masonry textures,
                      baked AO + baked torch light in vertex colours) → game/public/models/hall.glb
  preview.py, ortho.py   turntable / measured orthographic preview renders
blender/work/         .blend outputs + decimation cache (dec_*.blend)
blender/previews/     preview renders
game/                 Vite + three.js client
  public/models/      exported GLBs
  src/engine/         rules engine, AI (alpha-beta, worker), tests: `npm test`
  src/                rendering, board, pieces, effects, audio, game controller, online client (net.js)
  src/fire.js         GPU fluid‑sim fire (advection, buoyancy, vorticity, pressure solve, blackbody shading)
  worker/index.js     Cloudflare Worker + Room Durable Object for online matches
```

Rebuild one piece by its source file name in `assets/source/`, e.g. the red soldier: `cd blender/scripts && blender -b --python process.py -- 兵` (delete `blender/work/dec_<id>.blend` to force re-decimation).

## Licence

Free to use, study, change and share for **non-commercial** purposes.

- **Code** (JavaScript, shaders, HTML/CSS, the Worker, Blender scripts, build tools): [PolyForm Noncommercial 1.0.0](LICENSE).
- **Models, textures, icons and images** (`assets/`, `game/assets-src/`, `game/public/models/`, `game/public/icons/`, `blender/previews/`, `docs/`): [CC BY-NC 4.0](LICENSE-ASSETS). Credit: "Sorcerer's Xiangqi by ericccmx".
- **Third-party:** the Draco decoder in `game/public/draco/` is Google's, under the [Apache License 2.0](https://github.com/google/draco/blob/main/LICENSE). npm dependencies (three.js, Vite, Wrangler…) keep their own licences.

**Commercial use** (selling it, running it for profit, using it in a paid product, ads, etc.) needs a separate licence. [Open an issue](https://github.com/ericccmx/sorcerers-xiangqi/issues) to ask.
