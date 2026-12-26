import { UNITS_PER_METRE, WORLD } from "../config/gameConfig";

/** The flat simulation (x, y) maps to the 3D ground (x, z) in metres, centered on 0. */
export const toX = (x: number): number => (x - WORLD.width / 2) / UNITS_PER_METRE;
export const toZ = (y: number): number => (y - WORLD.height / 2) / UNITS_PER_METRE;
export const fromX = (x: number): number => x * UNITS_PER_METRE + WORLD.width / 2;
export const fromZ = (z: number): number => z * UNITS_PER_METRE + WORLD.height / 2;

export const WORLD_WIDTH = WORLD.width / UNITS_PER_METRE;
export const WORLD_DEPTH = WORLD.height / UNITS_PER_METRE;

/** Height of the gun and bullets. The mouse aims at this level. */
export const GUN_HEIGHT = 1.15;
