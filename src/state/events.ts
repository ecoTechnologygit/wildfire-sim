/**
 * Minimal event bus decoupling the simulation controller from the map
 * renderer, without React renders:
 * - 'paint'      → incremental fire-front update (per tick)
 * - 'invalidate' → full raster repaint (reset, overlay toggle, live fuels)
 * - 'grid'       → grid geometry changed (new area/seed); re-anchor layers
 */
export type SimEvent = 'paint' | 'invalidate' | 'grid';

class SimEmitter {
  private handlers = new Map<SimEvent, Set<() => void>>();

  on(event: SimEvent, cb: () => void): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(cb);
    return () => set.delete(cb);
  }

  emit(event: SimEvent): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const cb of set) cb();
  }
}

export const simEvents = new SimEmitter();
