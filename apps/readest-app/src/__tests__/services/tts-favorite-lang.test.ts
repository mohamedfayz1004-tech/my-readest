import { beforeEach, describe, expect, it } from 'vitest';
import { TTSUtils } from '@/services/tts/TTSUtils';
import type { TTSVoice } from '@/services/tts/types';

const voice = (id: string, lang: string, local = true): TTSVoice =>
  ({ id, lang, name: id, local }) as TTSVoice;

describe('per-language favorite voice', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('persists Arabic and English favorites separately', () => {
    TTSUtils.setFavoriteVoiceForLang('ar', 'native', 'ar-voice');
    TTSUtils.setFavoriteVoiceForLang('en-US', 'edge', 'en-voice');
    expect(TTSUtils.getFavoriteVoiceForLang('ar')).toEqual({
      engine: 'native',
      voiceId: 'ar-voice',
    });
    expect(TTSUtils.getFavoriteVoiceForLang('en')).toEqual({
      engine: 'edge',
      voiceId: 'en-voice',
    });
  });

  it('returns null when no favorite is set', () => {
    expect(TTSUtils.getFavoriteVoiceForLang('ar')).toBeNull();
  });

  it('auto-selects the favorite, falling back to the first local match', () => {
    const voices = [voice('en-a', 'en-US'), voice('en-b', 'en-GB'), voice('ar-a', 'ar-SA')];
    expect(TTSUtils.selectVoiceForLang(voices, 'en', { voiceId: 'en-b' })?.id).toBe('en-b');
    expect(TTSUtils.selectVoiceForLang(voices, 'en', null)?.id).toBe('en-a');
    expect(TTSUtils.selectVoiceForLang(voices, 'ar', { voiceId: 'ar-a' })?.id).toBe('ar-a');
  });
});
