const GAME_KEYS = new Set([
  "KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"
]);

/** Tracks held movement keys and the mouse. Uses key positions, so WASD works on any layout. */
export class Input {
  pointerX = window.innerWidth / 2;
  pointerY = window.innerHeight / 2;
  firing = false;
  private readonly held = new Set<string>();

  /** `onWheel` gets 1 for scrolling down and -1 for up. */
  constructor(canvas: HTMLCanvasElement, onWheel: (step: 1 | -1) => void) {
    let lastWheel = -Infinity;
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      // Holding Shift turns vertical scrolling into horizontal in some browsers.
      const delta = event.deltaY || event.deltaX;
      // Trackpads send many small events, so limit how often they count.
      if (delta === 0 || event.timeStamp - lastWheel < 120) return;
      lastWheel = event.timeStamp;
      onWheel(delta > 0 ? 1 : -1);
    }, { passive: false });
    window.addEventListener("keydown", (event) => {
      if (!GAME_KEYS.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
      this.held.add(event.code);
    });
    window.addEventListener("keyup", (event) => this.held.delete(event.code));
    window.addEventListener("pointermove", (event) => {
      this.pointerX = event.clientX;
      this.pointerY = event.clientY;
    });
    // Listening on the canvas means clicks on menu buttons never fire the gun.
    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      this.firing = true;
      canvas.setPointerCapture(event.pointerId);
    });
    const release = (event: PointerEvent) => {
      if ((event.buttons & 1) === 0) this.firing = false;
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", () => (this.firing = false));
    canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    window.addEventListener("blur", () => this.clear());
  }

  get moveX(): number {
    return this.axis("KeyA", "ArrowLeft", "KeyD", "ArrowRight");
  }

  get moveY(): number {
    return this.axis("KeyW", "ArrowUp", "KeyS", "ArrowDown");
  }

  clear(): void {
    this.held.clear();
    this.firing = false;
  }

  private axis(minus: string, minusAlt: string, plus: string, plusAlt: string): number {
    const { held } = this;
    return Number(held.has(plus) || held.has(plusAlt)) - Number(held.has(minus) || held.has(minusAlt));
  }
}
