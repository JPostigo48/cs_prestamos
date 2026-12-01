export type Deadline = { key: string; at: number; attempts: number };

/** Indexed min heap: one live entry per entity, no stale tombstones. */
export class DeadlineHeap {
  private readonly items: Deadline[] = [];
  private readonly positions = new Map<string, number>();

  get size(): number { return this.items.length; }
  peek(): Deadline | undefined { return this.items[0]; }
  has(key: string): boolean { return this.positions.has(key); }

  replace(entries: Deadline[]): void {
    this.items.length = 0;
    this.positions.clear();
    for (const entry of entries) {
      const index = this.positions.get(entry.key);
      if (index === undefined) {
        this.positions.set(entry.key, this.items.length);
        this.items.push(entry);
      } else if (this.less(entry, this.items[index]!)) this.items[index] = entry;
    }
    for (let i = Math.floor(this.items.length / 2) - 1; i >= 0; i--) this.down(i);
  }

  set(entry: Deadline): void {
    const index = this.positions.get(entry.key);
    if (index === undefined) {
      this.items.push(entry);
      this.positions.set(entry.key, this.items.length - 1);
      this.up(this.items.length - 1);
    } else {
      this.items[index] = entry;
      this.up(index);
      this.down(this.positions.get(entry.key)!);
    }
  }

  delete(key: string): void {
    const index = this.positions.get(key);
    if (index === undefined) return;
    const last = this.items.pop()!;
    this.positions.delete(key);
    if (index < this.items.length) {
      this.items[index] = last;
      this.positions.set(last.key, index);
      this.up(index);
      this.down(this.positions.get(last.key)!);
    }
  }

  pop(): Deadline | undefined {
    const first = this.peek();
    if (first) this.delete(first.key);
    return first;
  }

  private less(a: Deadline, b: Deadline): boolean {
    return a.at < b.at || (a.at === b.at && a.key < b.key);
  }
  private swap(a: number, b: number): void {
    [this.items[a], this.items[b]] = [this.items[b]!, this.items[a]!];
    this.positions.set(this.items[a]!.key, a);
    this.positions.set(this.items[b]!.key, b);
  }
  private up(start: number): void {
    let i = start;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (!this.less(this.items[i]!, this.items[parent]!)) break;
      this.swap(i, parent);
      i = parent;
    }
  }
  private down(start: number): void {
    let i = start;
    for (;;) {
      const left = i * 2 + 1, right = left + 1;
      let smallest = i;
      if (left < this.items.length && this.less(this.items[left]!, this.items[smallest]!)) smallest = left;
      if (right < this.items.length && this.less(this.items[right]!, this.items[smallest]!)) smallest = right;
      if (smallest === i) break;
      this.swap(i, smallest);
      i = smallest;
    }
  }
}
