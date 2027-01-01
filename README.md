# Zombie Survival 3D: Last Stand

A 3D top-down survival shooter for the browser, built with TypeScript, Three.js and Vite.

## Play locally

Requires Node.js 22.12 or newer.

```bash
npm install
npm run dev
```

Open the URL it prints, usually http://localhost:5173.

To play from other devices on the same trusted network, run `npm run dev:network` and open the
"Network" address that starts with `192.168` (yours may start with `10.` or `172.`).

Choose a mode, then a character: Alan, Nora, Hazmat or Striker. They look different but play the same.

- **Endless:** survive wave after wave.
- **Arena:** a map three times as big, with 8 computer rivals (marked "bot") and zombies that never stop coming.
  Zombies drop glowing orbs that slide to you when you are close, and orbs raise your level (up to 20). Each level
  makes you bigger, stronger and tougher, but also slower and easier to hit, and brings an upgrade to choose with
  Q, E or F while you fight. Dashing costs orbs. Whoever dies leaves most of their orbs for the others, and starts
  again in the same game. The leaderboard counts orbs.
- **Online:** the same Arena with up to 12 people. Bots take the free places. It needs the game server, see below.

| Control | Action |
|---|---|
| WASD / arrow keys | Move |
| Mouse / left button | Aim / shoot (hold to keep firing) |
| 1-4 / mouse wheel | Switch weapon |
| Space | Jump over barricades and spit, and shoot over barricades (zombies and explosions still hurt) |
| Shift | Dash (cannot be hurt while dashing; costs orbs in Arena) |
| R | Reload |
| Q / E / F | Choose an upgrade in Arena |
| P or Esc | Pause (an online game goes on) |
| M / N | All sound on/off / music on/off |

Phones and tablets show their own controls. They work held either way, but sideways shows more of the map.

| Touch | Action |
|---|---|
| Left thumb | Move |
| Right thumb | Aim and shoot |
| Dash / Jump buttons | Dash / jump |
| Tap a gun | Switch to it, or reload the one in use |
| Tap an upgrade | Choose it |
| II | Pause |

## Weapons, pickups and upgrades

- **Weapons:** Space Gun (energy rings), Ice Gun (a spread of ice), Stylized Gun (fast laser bolts)
  and Ray Gun (lightning that goes through up to 4 zombies). Ammo is unlimited, but each weapon has its own magazine. Switching cancels a reload.
- **Pickups:** shot zombies sometimes drop a health pack, rapid fire, double damage or a nuke.
  They disappear after 12 seconds.
- **Upgrades:** every cleared wave offers a choice of 3 perks. Press 1-3 or click.

Kills within 3 seconds of each other build a combo, which multiplies points by up to 3.

## Waves and enemies

A wave ends when every zombie in it is dead. After a 6 second break the next, bigger one starts.
Zombies hurt you only when a swing lands, so step back or dash when one raises its arm. Runners have no
arms and leap at you instead. Special attacks are announced by the zombie blinking orange.

| Enemy | From wave | Behaviour |
|---|---|---|
| Walker | 1 | Slow and steady |
| Runner | 2 | Fast but weak |
| Spitter | 3 | Stops at a distance and spits. Cover blocks it |
| Brute | 4 | Slow, tough and hits hard |
| Boss | Every 5th | Charges along a marked path or spits a fan. Crashing into cover stuns it |
| Exploder | 6 | Lights a fuse next to you. Also explodes when shot, hurting other zombies |

Cars and barricades block movement, bullets, spit and explosions. Their layout is `OBSTACLES` in
`src/config/gameConfig.ts`; leave gaps of at least 100 so the boss fits through.

## Online games

The server in `server/` runs the online games and also serves the built game, so one address is enough:

```bash
npm run build
npm start           # http://localhost:8080
```

While developing, run `npm run dev:server` next to `npm run dev`.

The server decides everything: browsers only send what the player wants to do. It runs the same rules as a game
alone and sends each player what is near them 20 times a second. Messages are in `src/net/protocol.ts`; raise
`PROTOCOL` when they change.

- **Invites:** every game has a code. Pause an online game and choose "Copy invite link" to send it to friends. An
  old link still works: it starts a new game with the same code.
- **Lost connections:** the page reconnects by itself, and the server keeps the player's place for 30 seconds.
- **Names:** rude names are refused, in the page and on the server. Add words, also in other languages, to
  `MORE_WORDS` in `src/net/names.ts`, and wrongly refused names to `FINE_WORDS`.

To play over the internet, run it on any host for Node.js 22 that allows WebSockets:

- Build command: `npm ci --include=dev && npm run build`
- Start command: `npm start`
- Run a single copy, because each copy has its own games.

| Setting | Meaning |
|---|---|
| `PORT` | Port to listen on. Most hosts set this themselves |
| `TRUST_PROXY=1` | Needed when the host puts a proxy in front, so the limit per address counts real players |
| `MAX_ROOMS`, `MAX_PER_ADDRESS` | Limits: 10 games, and 8 connections from one address |
| `VITE_SERVER_URL` | Only while building, when the game itself is hosted at a different address than the server |

## Checks

```bash
npm test            # unit tests of the game rules
npm run build       # type check and production build
npm run test:e2e    # browser tests; run the build first, needs Google Chrome
```

## Deploy without online games

```bash
docker build -t zombie-survival-3d .
docker run --rm -p 8080:80 zombie-survival-3d
```

Then open http://localhost:8080. The `dist/` folder also works on any static host.

## Where things are

- `src/config/gameConfig.ts`: speeds, weapons, pickups, perks, waves, obstacles, difficulty, and Arena levels and orbs
- `src/config/maps.ts`: the two maps
- `src/sim/`: the game rules on a flat plane, with no 3D code. `bots.ts` controls the computer rivals
- `src/net/`, `server/`: online games
- `src/view/`: everything drawn with Three.js
- `src/ui/`, `index.html`, `src/style.css`: menus and HUD
- `src/App.ts`: the main loop that connects them

## Models

The models are compressed (WebP textures and meshopt), and the build adds `.br` and `.gz` versions of every file for
the server to send. `npm run build:cars` writes an uncompressed `cars.glb`. To shrink its textures again, run
`npx @gltf-transform/cli webp public/assets/models/cars.glb public/assets/models/cars.glb`.

Except for the cars, the `.glb` files in `public/assets/models/` come from the CC0 Zombie Apocalypse Kit by
[Quaternius](https://quaternius.com/packs/zombieapocalypsekit.html). See `CREDITS.md` there.
They face +Z and are measured in metres. `LOOKS` in `src/view/HordeView.ts` sets which model,
size, color and animations each zombie uses.

`src/view/AnimatedCrowd.ts` stores each animation in a texture and draws all copies of a model
at once, which keeps 70 animated zombies fast.

The ground is painted once when the game starts, by the shaders in `src/view/groundShaders.ts`. Plants,
light pools and mist are added in `src/view/GroundView.ts`. The cars are made by `npm run build:cars`.

## Music and sound

There are no audio files. `src/utils/Music.ts` and `src/utils/Sfx.ts` create everything with Web
Audio while the game runs, and the music follows the fight.
