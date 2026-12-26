import * as THREE from "three";
import { PICKUP_RULES, UNITS_PER_METRE, type PickupKind } from "../config/gameConfig";
import type { Pickup } from "../sim/Simulation";
import { toX, toZ } from "./space";

const ICON_SIZE = 128;
/** Pickups blink for this long before they disappear. */
const BLINK_MS = 3000;

const COLORS: Record<PickupKind, string> = {
  health: "#e8483a",
  rapidFire: "#f2b632",
  doubleDamage: "#b26bff",
  nuke: "#6fe04a"
};

function drawIcon(context: CanvasRenderingContext2D, kind: PickupKind): void {
  const middle = ICON_SIZE / 2;
  context.fillStyle = COLORS[kind];
  context.beginPath();
  context.arc(middle, middle, 58, 0, Math.PI * 2);
  context.fill();
  context.lineWidth = 6;
  context.strokeStyle = "#fff";
  context.stroke();

  context.fillStyle = "#fff";
  if (kind === "health") {
    context.fillRect(middle - 10, 30, 20, 68);
    context.fillRect(30, middle - 10, 68, 20);
  } else if (kind === "rapidFire") {
    context.beginPath();
    for (const [x, y] of [[74, 22], [36, 70], [60, 70], [52, 106], [92, 54], [68, 54]]) context.lineTo(x, y);
    context.fill();
  } else if (kind === "doubleDamage") {
    context.font = "bold 56px Arial, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText("2X", middle, middle + 4);
  } else {
    context.fillStyle = "#14300c";
    for (let i = 0; i < 3; i++) {
      const start = (i * Math.PI * 2) / 3 - Math.PI / 6 - Math.PI / 3;
      context.beginPath();
      context.arc(middle, middle, 44, start, start + Math.PI / 3);
      context.arc(middle, middle, 15, start + Math.PI / 3, start, true);
      context.fill();
    }
    context.beginPath();
    context.arc(middle, middle, 9, 0, Math.PI * 2);
    context.fill();
  }
}

/** Floating icons with a ring on the ground that shows how close to get. */
export class PickupsView {
  readonly group = new THREE.Group();
  private readonly shown = new Map<number, THREE.Group>();
  private readonly materials = new Map<PickupKind, { icon: THREE.SpriteMaterial; ring: THREE.Material }>();
  private readonly ringGeometry: THREE.BufferGeometry;
  private timeMs = 0;

  constructor() {
    const radius = PICKUP_RULES.radius / UNITS_PER_METRE;
    this.ringGeometry = new THREE.RingGeometry(radius * 0.8, radius, 28).rotateX(-Math.PI / 2);
    for (const kind of Object.keys(COLORS) as PickupKind[]) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = ICON_SIZE;
      const context = canvas.getContext("2d");
      if (context) drawIcon(context, kind);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      this.materials.set(kind, {
        icon: new THREE.SpriteMaterial({ map }),
        ring: new THREE.MeshBasicMaterial({
          color: COLORS[kind], transparent: true, opacity: 0.7, depthWrite: false
        })
      });
    }
  }

  clear(): void {
    this.shown.clear();
    this.group.clear();
  }

  update(pickups: readonly Pickup[], deltaMs: number): void {
    this.timeMs += deltaMs;
    const present = new Set(pickups.map((pickup) => pickup.id));
    for (const [id, object] of this.shown) {
      if (present.has(id)) continue;
      this.group.remove(object);
      this.shown.delete(id);
    }
    for (const pickup of pickups) {
      const object = this.shown.get(pickup.id) ?? this.create(pickup);
      object.children[0].position.y = 0.95 + Math.sin(this.timeMs / 260 + pickup.id) * 0.12;
      object.visible = pickup.lifeMs > BLINK_MS || Math.floor(pickup.lifeMs / 150) % 2 === 0;
    }
  }

  private create({ id, kind, x, y }: Pickup): THREE.Group {
    const object = new THREE.Group();
    const materials = this.materials.get(kind)!;
    const icon = new THREE.Sprite(materials.icon);
    icon.scale.setScalar(1.05);
    const ring = new THREE.Mesh(this.ringGeometry, materials.ring);
    ring.position.y = 0.1;
    object.add(icon, ring);
    object.position.set(toX(x), 0, toZ(y));
    this.shown.set(id, object);
    this.group.add(object);
    return object;
  }
}
