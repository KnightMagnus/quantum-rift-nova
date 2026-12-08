// Keyboard + mouse with pointer lock. Modes read state each frame; edge events via pressed().

export class Input {
  readonly keys = new Set<string>();
  private justPressed = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  wheel = 0;
  buttons = 0;
  private justClicked = 0;
  locked = false;
  /** When false, game keys are ignored (e.g. typing in a UI field). */
  enabled = true;

  constructor(readonly canvas: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (!this.keys.has(e.code)) this.justPressed.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'Tab', 'F1', 'F2', 'F3', 'F4'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    canvas.addEventListener('mousedown', (e) => {
      this.buttons |= 1 << e.button;
      this.justClicked |= 1 << e.button;
    });
    addEventListener('mouseup', (e) => (this.buttons &= ~(1 << e.button)));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('wheel', (e) => (this.wheel += Math.sign(e.deltaY)), { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) this.buttons = 0;
    });
  }

  lock() {
    if (!this.locked) this.canvas.requestPointerLock?.();
  }
  unlock() {
    if (this.locked) document.exitPointerLock?.();
  }
  down(code: string) {
    return this.enabled && this.keys.has(code);
  }
  pressed(code: string) {
    return this.enabled && this.justPressed.has(code);
  }
  clicked(button: number) {
    return (this.justClicked & (1 << button)) !== 0;
  }
  held(button: number) {
    return (this.buttons & (1 << button)) !== 0;
  }
  /** Drop this frame's edge events so a key press can't leak into the next mode. */
  consume() {
    this.justPressed.clear();
    this.justClicked = 0;
  }
  /** Call at end of frame */
  endFrame() {
    this.justPressed.clear();
    this.justClicked = 0;
    this.mouseDX = this.mouseDY = 0;
    this.wheel = 0;
  }
}
