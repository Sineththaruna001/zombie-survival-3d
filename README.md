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
- **Arena:** the same waves, but zombies drop glowing orbs. They slide to you when you are close, and orbs raise
  your level (up to 20). Each level makes you bigger, stronger and tougher, but also slower and easier to hit, and
  the camera moves back. Dashing costs orbs instead of time, so it can shrink you again. Arena has its own high score.

| Control | Action |
|---|---|
| WASD / arrow keys | Move |
| Mouse / left button | Aim / shoot (hold to keep firing) |
| 1-4 / mouse wheel | Switch weapon |
| Space | Jump over barricades and spit, and shoot over barricades (zombies and explosions still hurt) |
| Shift | Dash (cannot be hurt while dashing; costs orbs in Arena) |
| R | Reload |
| P or Esc | Pause |
| M / N | All sound on/off / music on/off |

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

## Checks

```bash
npm test            # unit tests of the game rules
npm run build       # type check and production build
npm run test:e2e    # browser tests; run the build first, needs Google Chrome
```

## Deploy

```bash
docker build -t zombie-survival-3d .
docker run --rm -p 8080:80 zombie-survival-3d
```

Then open http://localhost:8080. The `dist/` folder also works on any static host.

## Where things are

- `src/config/gameConfig.ts`: speeds, weapons, pickups, perks, waves, obstacles, difficulty, and Arena levels and orbs
- `src/sim/`: the game rules on a flat plane, with no 3D code
- `src/view/`: everything drawn with Three.js
- `src/ui/`, `index.html`, `src/style.css`: menus and HUD
- `src/App.ts`: the main loop that connects them

## Models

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
