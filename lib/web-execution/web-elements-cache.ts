/**
 * LRU cache of web element ids. `set` never evicts: call `trim` once a whole response is
 * cached, so that none of its ids is dropped before the client gets it.
 */
export class WebElementsCache {
  private readonly items = new Map<string, string>();

  constructor(private readonly max: number) {}

  get size(): number {
    return this.items.size;
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  get(id: string): string | undefined {
    const elId = this.items.get(id);
    if (elId !== undefined) {
      this.set(id, elId);
    }
    return elId;
  }

  set(id: string, elId: string): void {
    // Re-insertion keeps the Map ordered from least to most recently used
    this.items.delete(id);
    this.items.set(id, elId);
  }

  /** Evicts the oldest ids above the limit, except those in `keep`. */
  trim(keep: ReadonlySet<string>): void {
    for (const id of this.items.keys()) {
      if (this.items.size <= this.max) {
        break;
      }
      if (!keep.has(id)) {
        this.items.delete(id);
      }
    }
  }
}
