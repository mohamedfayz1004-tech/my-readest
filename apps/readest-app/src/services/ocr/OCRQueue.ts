// Strictly one OCR worker. Priority 0 preempts the current page; priority 1 is
// look-ahead preload; priority 2 is the optional whole-book background scan.

export type OCRTask = {
  id: string;
  priority: 0 | 1 | 2;
  run: () => Promise<void>;
};

export class OCRQueue {
  #tasks: OCRTask[] = [];
  #running = false;
  #paused = false;

  get size(): number {
    return this.#tasks.length + (this.#running ? 1 : 0);
  }

  add(task: OCRTask): void {
    if (task.priority === 0) {
      this.#tasks = this.#tasks.filter((t) => t.priority !== 0);
      this.#tasks.unshift(task);
    } else {
      this.#tasks.push(task);
      this.#tasks.sort((a, b) => a.priority - b.priority);
    }
    void this.#pump();
  }

  pause(): void {
    this.#paused = true;
  }

  resume(): void {
    this.#paused = false;
    void this.#pump();
  }

  async #pump(): Promise<void> {
    if (this.#running || this.#paused) return;
    const task = this.#tasks.shift();
    if (!task) return;
    this.#running = true;
    try {
      await task.run();
    } finally {
      this.#running = false;
      if (!this.#paused) void this.#pump();
    }
  }
}
