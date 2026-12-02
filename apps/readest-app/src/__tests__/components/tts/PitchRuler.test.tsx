// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (value: string) => value,
}));

import PitchRuler, {
  formatPitch,
  PITCH_MAX,
  PITCH_MIN,
} from '@/app/reader/components/tts/PitchRuler';

describe('PitchRuler', () => {
  afterEach(cleanup);

  test('commits a new pitch only when the drag is released', () => {
    const onSelect = vi.fn();
    render(<PitchRuler pitch={1} onSelect={onSelect} />);
    const slider = screen.getByRole('slider', { name: 'Pitch' }) as HTMLInputElement;

    expect(slider.min).toBe(String(PITCH_MIN));
    expect(slider.max).toBe(String(PITCH_MAX));

    fireEvent.change(slider, { target: { value: '1.4' } });
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider);
    expect(onSelect).toHaveBeenCalledWith(1.4);
  });

  test('formats the value without trailing zeros', () => {
    expect(formatPitch(1)).toBe('1');
    expect(formatPitch(1.25)).toBe('1.25');
  });
});
