import * as THREE from "three";
import { OBSTACLES } from "../config/gameConfig";
import type { GameEvent, Simulation } from "../sim/Simulation";
import type { Point } from "../sim/geometry";
import { createCity, createObstacles, LAMP_BULBS } from "./city";
import { addReflections } from "./cars";
import { DamageNumbers } from "./DamageNumbers";
import { EffectsView } from "./EffectsView";
import { GroundView } from "./GroundView";
import { HordeView } from "./HordeView";
import type { Models } from "./models";
import { PickupsView } from "./PickupsView";
import { PlayerView } from "./PlayerView";
import { ShotsView } from "./ShotsView";
import { ThreatsView } from "./ThreatsView";
import { fromX, fromZ, GUN_HEIGHT, toX, toZ } from "./space";

const CAMERA_OFFSET = new THREE.Vector3(0, 17, 10.5);
const SUN_OFFSET = new THREE.Vector3(-9, 20, 7);
const NIGHT = 0x16211c;

/** Owns everything drawn in 3D. Reads the simulation but never changes it. */
export class GameView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 1, 140);
  private readonly sun = new THREE.DirectionalLight(0xcfdcff, 2.5);
  private readonly ground: GroundView;
  private readonly player: PlayerView;
  private readonly horde: HordeView;
  private readonly numbers: DamageNumbers;
  private readonly effects = new EffectsView();
  private readonly shots = new ShotsView();
  private readonly pickups = new PickupsView();
  private readonly threats = new ThreatsView();

  private readonly focus = new THREE.Vector3();
  private readonly aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -GUN_HEIGHT);
  private readonly raycaster = new THREE.Raycaster();
  private readonly scratch = new THREE.Vector3();
  private readonly calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  private cameraDistance = 1;
  private shake = 0;
  private menuTime = 0;

  constructor(private readonly canvas: HTMLCanvasElement, numbersCanvas: HTMLCanvasElement, models: Models) {
    this.horde = new HordeView(models);
    this.numbers = new DamageNumbers(numbersCanvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = true;
    addReflections(this.renderer, [models.cars, models.guns]);
    this.player = new PlayerView(models);

    this.scene.background = new THREE.Color(NIGHT);
    this.scene.fog = new THREE.Fog(NIGHT, 24, 62);
    this.scene.add(new THREE.HemisphereLight(0xb4c8d4, 0x4a5a42, 2.3));

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.normalBias = 0.05;
    Object.assign(this.sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 70 });
    this.scene.add(this.sun, this.sun.target);

    this.ground = new GroundView(this.renderer, OBSTACLES, LAMP_BULBS);
    this.scene.add(this.ground.group);
    this.scene.add(createCity(models), this.player.group, this.horde.group, this.effects.group, this.pickups.group);
    this.scene.add(this.shots.group);
    this.scene.add(this.threats.group, createObstacles(OBSTACLES, models));
    this.resize();
    this.player.showAllGuns();
    this.renderer.render(this.scene, this.camera);
    window.addEventListener("resize", () => this.resize());
  }

  /** Clears leftovers of the previous run and jumps the camera to the player. */
  reset(sim: Simulation): void {
    this.horde.clear();
    this.player.reset();
    this.effects.clear();
    this.shots.clear();
    this.numbers.clear();
    this.pickups.clear();
    this.threats.clear();
    this.shake = 0;
    this.focus.set(toX(sim.player.x), 0, toZ(sim.player.y));
    this.placeCamera();
  }

  handle(event: GameEvent): void {
    switch (event.type) {
      case "shoot":
        this.player.setWeapon(event.weapon);
        this.shots.fire(event.weapon, this.player.shoot(), this.player.angle);
        break;
      case "hit":
        this.effects.bleed(event.x, event.y, 4);
        if (event.weapon) this.shots.impact(event.weapon, event.x, event.y);
        this.numbers.add(event.zombie.id, event.zombie, event.damage, false);
        break;
      case "kill":
        this.horde.addCorpse(event.zombie);
        if (event.damage > 0) this.numbers.add(event.zombie.id, event.zombie, event.damage, true);
        this.effects.bleed(event.zombie.x, event.zombie.y, 16);
        this.effects.stain(event.zombie.x, event.zombie.y);
        if (event.weapon) this.shots.impact(event.weapon, event.zombie.x, event.zombie.y);
        break;
      case "hurt":
        this.player.hurt(event.angle);
        this.effects.bleed(event.x, event.y, 10);
        if (!this.calm.matches) this.shake = 1;
        break;
      case "land":
        this.effects.kickUpDust(event.x, event.y, 9);
        break;
      case "impact":
        if (event.weapon) this.shots.impact(event.weapon, event.x, event.y);
        else this.effects.spark(event.x, event.y);
        break;
      case "explosion":
        this.threats.explode(event.x, event.y);
        this.effects.explode(event.x, event.y);
        if (!this.calm.matches) this.shake = Math.max(this.shake, 0.8);
        break;
      case "pickup":
        if (event.kind === "nuke" && !this.calm.matches) this.shake = 2.5;
        break;
    }
  }

  render(sim: Simulation, deltaMs: number, inMenu: boolean): void {
    const { player } = sim;
    this.player.setWeapon(sim.weapon);
    this.player.update(player, sim.isOver, deltaMs);
    if (player.dashMs > 0 && deltaMs > 0) this.effects.kickUpDust(player.x, player.y);
    this.pickups.update(sim.pickups, deltaMs);
    this.threats.update(sim.spits, sim.zombies, deltaMs);
    this.horde.update(sim.zombies, deltaMs);
    this.effects.update(deltaMs);

    // Smoothing based on elapsed time feels the same at any frame rate.
    const follow = 1 - Math.exp(-deltaMs / 130);
    this.focus.x += (toX(player.x) - this.focus.x) * follow;
    this.focus.z += (toZ(player.y) - this.focus.z) * follow;
    this.shake = Math.max(0, this.shake - deltaMs / 220);
    if (inMenu) this.orbitCamera(deltaMs);
    else this.placeCamera();

    this.shots.update(sim.bullets, this.camera, deltaMs);
    this.ground.update(deltaMs, this.focus, this.calm.matches);
    this.sun.position.copy(this.focus).add(SUN_OFFSET);
    this.sun.target.position.copy(this.focus);
    this.renderer.render(this.scene, this.camera);
    this.numbers.update(deltaMs, this.toScreen, this.calm.matches);
  }

  /** The simulation point under a screen position, measured at gun height. */
  aimPoint(screenX: number, screenY: number): Point | null {
    const { width, height } = this.canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2((screenX / width) * 2 - 1, 1 - (screenY / height) * 2);
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.aimPlane, this.scratch);
    return hit && { x: fromX(hit.x), y: fromZ(hit.z) };
  }

  /** Where a simulation point appears on screen, in pixels. */
  readonly toScreen = (x: number, y: number, height = GUN_HEIGHT): Point => {
    const rect = this.canvas.getBoundingClientRect();
    const p = this.scratch.set(toX(x), height, toZ(y)).project(this.camera);
    return { x: ((p.x + 1) / 2) * rect.width, y: ((1 - p.y) / 2) * rect.height };
  };

  /** Whether any part of a zombie standing here could be on screen. */
  readonly isVisible = (x: number, y: number): boolean => {
    const inView = (height: number) => {
      const p = this.scratch.set(toX(x), height, toZ(y)).project(this.camera);
      return Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1;
    };
    return inView(0) || inView(2.8);
  };

  private placeCamera(): void {
    this.camera.position.copy(CAMERA_OFFSET).multiplyScalar(this.cameraDistance).add(this.focus);
    this.camera.lookAt(this.focus);
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.5;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.5;
    }
    this.camera.updateMatrixWorld();
  }

  private orbitCamera(deltaMs: number): void {
    if (!this.calm.matches) this.menuTime += deltaMs / 1000;
    const angle = Math.sin(this.menuTime * 0.12) * 0.6 + 0.4;
    this.camera.position.set(Math.sin(angle) * 11, 5, Math.cos(angle) * 11).add(this.focus);
    this.camera.lookAt(this.focus.x, 2.2, this.focus.z);
  }

  private resize(): void {
    const { innerWidth: width, innerHeight: height } = window;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.numbers.resize(width, height, this.renderer.getPixelRatio());
    this.camera.aspect = width / Math.max(1, height);
    // Narrow windows see less to the sides, so move the camera back a little.
    this.cameraDistance = THREE.MathUtils.clamp(1.4 / this.camera.aspect, 1, 1.45);
    this.camera.updateProjectionMatrix();
  }
}
