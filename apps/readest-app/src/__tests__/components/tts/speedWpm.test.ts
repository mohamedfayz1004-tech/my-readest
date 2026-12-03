import { describe, expect, it } from 'vitest';
import { baseWpmForLang, formatWpm } from '@/app/reader/components/tts/SpeedRuler';

describe('TTS WPM estimate', () => {
  it('uses 150 WPM for Arabic and 165 for English at 1.0x', () => {
    expect(baseWpmForLang('ar')).toBe(150);
    expect(baseWpmForLang('en')).toBe(165);
    expect(formatWpm(1, 'ar')).toBe('~150 WPM');
    expect(formatWpm(1, 'en')).toBe('~165 WPM');
  });

  it('scales with the active rate', () => {
    expect(formatWpm(2, 'en')).toBe('~330 WPM');
    expect(formatWpm(0.5, 'ar')).toBe('~75 WPM');
    expect(formatWpm(5, 'en')).toBe('~825 WPM');
  });
});
