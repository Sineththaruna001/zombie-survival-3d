/** Ammunition, reload and fire-rate rules, independent of rendering. */
export class Magazine {
  ammo: number;
  private reloadLeftMs = 0;
  private cooldownMs = 0;

  constructor(
    public size: number,
    private reloadMs: number,
    private readonly fireIntervalMs: number
  ) {
    this.ammo = size;
  }

  get reloading(): boolean {
    return this.reloadLeftMs > 0;
  }

  /** Advances timers. Returns true on the tick a reload completes. */
  tick(deltaMs: number, fireRate = 1): boolean {
    this.cooldownMs = Math.max(0, this.cooldownMs - deltaMs * fireRate);
    if (!this.reloading) return false;
    this.reloadLeftMs = Math.max(0, this.reloadLeftMs - deltaMs);
    if (this.reloading) return false;
    this.ammo = this.size;
    return true;
  }

  get canFire(): boolean {
    return !this.reloading && this.cooldownMs === 0 && this.ammo > 0;
  }

  consume(): void {
    this.ammo -= 1;
    this.cooldownMs = this.fireIntervalMs;
  }

  /** Applies perks. Rounds gained from a bigger magazine are loaded right away. */
  upgrade(size: number, reloadMs: number): void {
    if (!this.reloading) this.ammo += Math.max(0, size - this.size);
    this.size = size;
    this.reloadMs = reloadMs;
  }

  /** Shows what an online server says. */
  sync(ammo: number, size: number, reloading: boolean): void {
    this.ammo = ammo;
    this.size = size;
    this.reloadLeftMs = reloading ? 1 : 0;
  }

  cancelReload(): void {
    this.reloadLeftMs = 0;
  }

  /** Returns true if a reload started. */
  startReload(): boolean {
    if (this.reloading || this.ammo === this.size) return false;
    this.reloadLeftMs = this.reloadMs;
    return true;
  }
}
