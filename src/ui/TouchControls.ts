/** How far the thumb must move, as a share of the stick's radius, before it counts. */
const DEAD_ZONE = 0.25;

/** A thumb stick that jumps to where the thumb lands in its zone, and returns when it is lifted. */
class Stick {
  /** Direction with length 1, or 0 and 0 while the stick is not pushed. */
  x = 0;
  y = 0;
  private pointer: number | null = null;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private startX = 0;
  private startY = 0;

  constructor(private readonly zone: HTMLElement) {
    this.base = zone.querySelector<HTMLElement>(".stick")!;
    this.knob = zone.querySelector<HTMLElement>(".knob")!;
    zone.addEventListener("pointerdown", (event) => this.press(event));
    zone.addEventListener("pointermove", (event) => {
      if (event.pointerId === this.pointer) this.push(event.clientX, event.clientY);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      zone.addEventListener(type, (event) => {
        if (event.pointerId === this.pointer) this.release();
      });
    }
  }

  get isPushed(): boolean {
    return this.x !== 0 || this.y !== 0;
  }

  release(): void {
    this.pointer = null;
    this.x = this.y = 0;
    this.base.style.translate = this.knob.style.translate = "";
    this.zone.classList.remove("held");
  }

  private press(event: PointerEvent): void {
    if (this.pointer !== null) return;
    this.pointer = event.pointerId;
    // Keeps the stick working when the thumb slides out of its zone.
    this.zone.setPointerCapture(event.pointerId);
    this.zone.classList.add("held");
    this.startX = event.clientX;
    this.startY = event.clientY;
    const { left, top, width, height } = this.base.getBoundingClientRect();
    this.base.style.translate = `${this.startX - left - width / 2}px ${this.startY - top - height / 2}px`;
  }

  private push(x: number, y: number): void {
    const radius = this.base.offsetWidth / 2;
    const dx = x - this.startX;
    const dy = y - this.startY;
    const length = Math.hypot(dx, dy);
    const isPushed = length > radius * DEAD_ZONE;
    this.x = isPushed ? dx / length : 0;
    this.y = isPushed ? dy / length : 0;
    const reach = Math.min(1, radius / Math.max(1, length));
    this.knob.style.translate = `${dx * reach}px ${dy * reach}px`;
  }
}

/** Two thumb sticks for phones and tablets. The page has the class "touch" while they are in use. */
export class TouchControls {
  readonly move: Stick;
  readonly aim: Stick;
  // True when a finger is the main way to point, so not on a laptop that also has a touch screen.
  private readonly coarse = window.matchMedia("(pointer: coarse)");

  constructor(hud: HTMLElement) {
    this.move = new Stick(hud.querySelector<HTMLElement>("#move-zone")!);
    this.aim = new Stick(hud.querySelector<HTMLElement>("#aim-zone")!);
    // Stops zooming, text selection and the late "click" after a touch. Buttons in the HUD act on the touch itself.
    hud.addEventListener("touchstart", (event) => event.preventDefault(), { passive: false });
    const apply = () => {
      document.documentElement.classList.toggle("touch", this.isActive);
      this.clear();
    };
    this.coarse.addEventListener("change", apply);
    apply();
  }

  get isActive(): boolean {
    return this.coarse.matches;
  }

  clear(): void {
    this.move.release();
    this.aim.release();
  }
}
