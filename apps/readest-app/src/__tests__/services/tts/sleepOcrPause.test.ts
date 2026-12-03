import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventDispatcher } from '@/utils/event';

process.env['NEXT_PUBLIC_DEFAULT_SUPABASE_URL_BASE64'] = Buffer.from(
  'https://example.supabase.co',
).toString('base64');
process.env['NEXT_PUBLIC_DEFAULT_SUPABASE_KEY_BASE64'] = Buffer.from('test-key').toString(
  'base64',
);

describe('sleep timer pauses background OCR', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('emits tts-sleep-timeout when the timer fires', async () => {
    vi.useFakeTimers();
    const { ttsSessionManager } = await import('@/services/tts/TTSSessionManager');
    const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
    ttsSessionManager.setSleepTimer(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(dispatch).toHaveBeenCalledWith('tts-sleep-timeout', expect.anything());
  });
});