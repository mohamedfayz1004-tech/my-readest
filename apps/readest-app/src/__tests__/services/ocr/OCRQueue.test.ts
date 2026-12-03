import { describe, expect, it } from 'vitest';
import { OCRQueue } from '@/services/ocr/OCRQueue';

describe('OCRQueue', () => {
  it('runs priority 0 before priority 1 and 2', async () => {
    const order: number[] = [];
    const queue = new OCRQueue();
    queue.add({ id: 'p0', priority: 0, run: async () => void order.push(0) });
    queue.add({ id: 'p1', priority: 1, run: async () => void order.push(1) });
    queue.add({ id: 'p2', priority: 2, run: async () => void order.push(2) });
    await new Promise((r) => setTimeout(r, 50));
    expect(order).toEqual([0, 1, 2]);
  });
});
