// Scroll motion (spec §6.3). Mirrors `Spring` in apps/mac/VoxPrompt/Overlay/ScrollAnimator.swift.

/** Follows the voice from word to word: slow enough that single words don't show as steps. */
export const GLIDE = 6.5;
/** Travels to another place in the script. */
export const TRAVEL = 13;

/** Critically damped spring: a new target bends the movement instead of starting it over. */
export class Spring {
  velocity = 0;
  target: number;
  frequency = TRAVEL;

  constructor(public position: number) {
    this.target = position;
  }

  get settled(): boolean {
    return Math.abs(this.position - this.target) < 0.25 && Math.abs(this.velocity) < 1;
  }

  /** Exact solution, stable at any frame rate. */
  advance(seconds: number): void {
    const offset = this.position - this.target;
    const drive = this.velocity + this.frequency * offset;
    const decay = Math.exp(-this.frequency * seconds);
    this.position = this.target + (offset + drive * seconds) * decay;
    this.velocity = (this.velocity - this.frequency * drive * seconds) * decay;
  }
}
