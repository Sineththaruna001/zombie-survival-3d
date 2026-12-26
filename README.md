# Zombie Survival 3D: Last Stand

A 3D top-down survival shooter for the browser, built with TypeScript, Three.js and Vite.

## Play locally

Requires Node.js 22.12 or newer.

```bash
npm install
npm run dev
```

Open the URL it prints, usually http://localhost:5173.

| Control | Action |
|---|---|
| WASD / arrow keys | Move |
| Mouse / left button | Aim / shoot (hold to keep firing) |
| 1-4 / mouse wheel | Switch weapon |
| Space / Shift | Dash (cannot be hurt while dashing) |
| R | Reload |
| P or Esc | Pause |
| M | Sound on/off |

## Weapons, pickups and upgrades

- **Weapons:** pistol, shotgun, SMG, and a rifle that shoots through up to 4 zombies. Ammo is
  unlimited, but each weapon has its own magazine. Switching cancels a reload.
- **Pickups:** shot zombies sometimes drop a health pack, rapid fire, double damage or a nuke.
  They disappear after 12 seconds.
- **Upgrades:** every cleared wave offers a choice of 3 perks. Press 1-3 or click.

## Waves and enemies

A wave ends when every zombie in it is dead. After a 6 second break the next, bigger one starts.
Special attacks are announced by the zombie blinking orange.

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

- `src/config/gameConfig.ts`: speeds, weapons, pickups, perks, waves, obstacles and difficulty
- `src/sim/`: the game rules on a flat plane, with no 3D code
- `src/view/`: everything drawn with Three.js
- `src/ui/`, `index.html`, `src/style.css`: menus and HUD
- `src/App.ts`: the main loop that connects them

## Replacing the simple shapes with models

Put `.glb` files in `public/assets/models/` and load them with Three.js's `GLTFLoader`.
Models should face +X and be about 1.8 metres tall. Start with `src/view/PlayerView.ts`.
The horde in `src/view/HordeView.ts` uses instancing to stay fast, which does not support
skeletal animation, so recheck performance with 70 zombies after changing it.
