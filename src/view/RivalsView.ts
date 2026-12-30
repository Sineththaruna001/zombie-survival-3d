import * as THREE from "three";
import type { CharacterId } from "../config/gameConfig";
import type { Survivor } from "../sim/Survivor";
import type { Models } from "./models";
import { PlayerView } from "./PlayerView";
import { toX, toZ } from "./space";

/** Rivals further away than this, in metres, are not drawn. */
const FAR = 46;

/** Every survivor except the one at this screen. */
export class RivalsView {
  readonly group = new THREE.Group();
  private readonly shown = new Map<number, { character: CharacterId; view: PlayerView }>();

  constructor(private readonly models: Models) {}

  get(id: number): PlayerView | undefined {
    return this.shown.get(id)?.view;
  }

  clear(): void {
    for (const id of [...this.shown.keys()]) this.remove(id);
  }

  update(rivals: readonly Survivor[], focus: THREE.Vector3, deltaMs: number): void {
    const present = new Map(rivals.map((rival) => [rival.id, rival]));
    for (const [id, { character }] of this.shown) if (present.get(id)?.character !== character) this.remove(id);
    for (const rival of rivals) {
      let entry = this.shown.get(rival.id);
      if (!entry) {
        entry = { character: rival.character, view: new PlayerView(this.models, [rival.character], false) };
        this.shown.set(rival.id, entry);
        this.group.add(entry.view.group);
      }
      const { view } = entry;
      view.group.visible = Math.hypot(toX(rival.x) - focus.x, toZ(rival.y) - focus.z) < FAR;
      view.setWeapon(rival.weapon);
      view.update(rival, !rival.isAlive, deltaMs);
    }
  }

  private remove(id: number): void {
    const entry = this.shown.get(id);
    if (!entry) return;
    this.group.remove(entry.view.group);
    entry.view.dispose();
    this.shown.delete(id);
  }
}
