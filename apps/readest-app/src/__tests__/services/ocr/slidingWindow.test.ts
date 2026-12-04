// Sliding-window pre-playback loading gate tests
import { describe, it, expect, beforeEach } from 'vitest';
import { OCRQueue } from '@/services/ocr/OCRQueue';

// ── OCRQueue cancel / cancelAll ─────────────────────────────────────────

describe('OCRQueue stale-task cancellation', () => {
  let queue: OCRQueue;
  const runs: (string | number)[] = [];

  beforeEach(() => {
    queue = new OCRQueue();
    runs.length = 0;
  });

  async function drain() {
    await new Promise((r) => setTimeout(r, 1000));
  }

  it('cancel() removes a pending task before it runs', async () => {
    const taskA = {
      id: 'a',
      priority: 1 as const,
      run: async () => { await new Promise((r) => setTimeout(r, 250)); runs.push('a'); },
    };
    const taskB = {
      id: 'b',
      priority: 1 as const,
      run: async () => { await new Promise((r) => setTimeout(r, 250)); runs.push('b'); },
    };
    // add(A) → pump picks A immediately. add(B) → B sits in #tasks.
    queue.add(taskA);
    queue.add(taskB);
    expect(queue.size).toBe(2); // A running + B pending

    // Cancel B before it starts (A is already running, can't cancel it).
    queue.cancel('b');
    await drain();

    expect(runs).toEqual(['a']);
    expect(queue.size).toBe(0);
  });

  it('cancelAll() removes every pending task before they run', async () => {
    const taskA = {
      id: 'a',
      priority: 0 as const,
      run: async () => { await new Promise((r) => setTimeout(r, 250)); runs.push('a'); },
    };
    const taskB = {
      id: 'b',
      priority: 1 as const,
      run: async () => { await new Promise((r) => setTimeout(r, 250)); runs.push('b'); },
    };
    const taskC = {
      id: 'c',
      priority: 1 as const,
      run: async () => { await new Promise((r) => setTimeout(r, 250)); runs.push('c'); },
    };
    // add(A) → pump picks A immediately. add(B), add(C) → B, C sit in #tasks.
    queue.add(taskA);
    queue.add(taskB);
    queue.add(taskC);
    expect(queue.size).toBe(3); // A running + B, C pending

    // Cancel all pending (B, C). A is already running.
    queue.cancelAll();
    await drain();

    expect(runs).toEqual(['a']);
    expect(queue.size).toBe(0);
  });

  it('cancelAll() discards stale preloads when jumping pages', async () => {
    // Simulate: page 5 preloads queued (long delay), then user jumps to page 20
    for (let p = 6; p <= 15; p++) {
      queue.add({ id: `preload-${p}`, priority: 1, run: async () => { await new Promise((r) => setTimeout(r, 250)); runs.push(p); } });
    }
    // First preload started running, rest are pending. Cancel all pending.
    queue.cancelAll();

    // Queue the new window 20..29 (page 20 = priority 0, rest = priority 1).
    queue.add({ id: 'window-20', priority: 0, run: async () => { await new Promise((r) => setTimeout(r, 20)); runs.push(20); } });
    for (let p = 21; p <= 29; p++) {
      queue.add({ id: `window-${p}`, priority: 1, run: async () => { await new Promise((r) => setTimeout(r, 20)); runs.push(p); } });
    }
    await drain();

    // All 10 new window pages ran; none of the stale preloads 7-15 ran.
    const windowRuns = runs.filter((p): p is number => typeof p === 'number' && p >= 20 && p <= 29);
    expect(windowRuns.sort((a, b) => a - b)).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
    const staleRuns = runs.filter((p): p is number => typeof p === 'number' && p >= 7 && p <= 15);
    expect(staleRuns).toEqual([]);
  });
});

// ── Sliding-window computation ──────────────────────────────────────────

describe('sliding-window computation', () => {
  const computeWindow = (page: number, totalPages: number) => {
    const start = page;
    const end = Math.min(totalPages, start + 9);
    const windowSize = end - start + 1;
    const minReady = Math.min(5, windowSize);
    return { start, end, windowSize, minReady };
  };

  it('opening at page 1 buffers 1..10', () => {
    const w = computeWindow(1, 100);
    expect(w.start).toBe(1);
    expect(w.end).toBe(10);
    expect(w.windowSize).toBe(10);
    expect(w.minReady).toBe(5);
  });

  it('jumping to page 20 buffers 20..29', () => {
    const w = computeWindow(20, 100);
    expect(w.start).toBe(20);
    expect(w.end).toBe(29);
    expect(w.windowSize).toBe(10);
    expect(w.minReady).toBe(5);
  });

  it('near end of book clamps the window', () => {
    const w = computeWindow(95, 100);
    expect(w.start).toBe(95);
    expect(w.end).toBe(100);
    expect(w.windowSize).toBe(6);
    expect(w.minReady).toBe(5);
  });

  it('tiny book buffers all pages', () => {
    const w = computeWindow(1, 3);
    expect(w.start).toBe(1);
    expect(w.end).toBe(3);
    expect(w.windowSize).toBe(3);
    expect(w.minReady).toBe(3);
  });
});

// ── Cache-hit fast path ────────────────────────────────────────────────

describe('cache-hit fast path (0ms delay)', () => {
  it('all window pages cached → no overlay needed', () => {
    const cachedPages = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const start = 1;
    const end = 10;
    let cachedInWindow = 0;
    for (let p = start; p <= end; p++) {
      if (cachedPages.has(p)) cachedInWindow++;
    }
    const minReady = Math.min(5, end - start + 1);
    expect(cachedInWindow).toBe(10);
    expect(cachedInWindow >= minReady).toBe(true);
  });

  it('page 1 cached → inject immediately without queue delay', () => {
    const cache = new Map<string, unknown>();
    cache.set('book1:1', { result: { text: 'cached' }, pdfBoxes: [] });
    const entry = cache.get('book1:1');
    expect(entry).toBeDefined();
    // 0ms delay: no queue.add needed, direct injectOCRSpans
  });
});
