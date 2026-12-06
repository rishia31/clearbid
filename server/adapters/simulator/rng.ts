/** Small seeded PRNG (mulberry32) so simulations and tests are repeatable. */
export class Rng {
  private state: number;
  constructor(seed = 1) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  between(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
  int(min: number, max: number): number {
    return Math.floor(this.between(min, max + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.next() * xs.length)]!;
  }
}

const FIRST = ['thrift', 'vintage', 'denim', 'retro', 'closet', 'style', 'cozy', 'urban', 'golden', 'indie'];
const SECOND = ['finds', 'queen', 'hunter', 'lover', 'kid', 'fox', 'bee', 'wave', 'drop', 'nerd'];

export function buyerName(rng: Rng): string {
  return `${rng.pick(FIRST)}_${rng.pick(SECOND)}${rng.int(1, 99)}`;
}
