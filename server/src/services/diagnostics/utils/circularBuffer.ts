// Minimal generic CircularBuffer. The plan calls for `mnemonist/circular-buffer`,
// but mnemonist's `exports` field only declares the `require` condition for
// subpath patterns, which Bun's ESM resolver refuses to satisfy under `import`.
// This local implementation is API-compatible enough for liveTailRing (push +
// in-order traversal + clear) and toolStatsWindow (push + iterate for p95).
//
// To swap to mnemonist later, either (a) wait for an upstream release that
// adds an `import` condition to the subpath exports, or (b) bypass the
// exports field via `createRequire("module").require("mnemonist/circular-buffer")`.

export class CircularBuffer<T> {
  private readonly buf: (T | undefined)[];
  private head = 0;     // index of the oldest element
  private count = 0;
  constructor(capacity: number) {
    if (capacity <= 0) throw new Error("CircularBuffer capacity must be > 0");
    this.buf = new Array<T | undefined>(capacity);
  }

  get size(): number {
    return this.count;
  }

  get capacity(): number {
    return this.buf.length;
  }

  push(value: T): void {
    const cap = this.buf.length;
    if (this.count < cap) {
      this.buf[(this.head + this.count) % cap] = value;
      this.count += 1;
    } else {
      // Overwrite the oldest slot and advance head.
      this.buf[this.head] = value;
      this.head = (this.head + 1) % cap;
    }
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.buf.fill(undefined);
  }

  forEach(fn: (value: T, index: number) => void): void {
    const cap = this.buf.length;
    for (let i = 0; i < this.count; i++) {
      fn(this.buf[(this.head + i) % cap] as T, i);
    }
  }

  toArray(): T[] {
    const out: T[] = [];
    this.forEach((v) => out.push(v));
    return out;
  }
}
