import { useTranslation } from '@/hooks/useTranslation';
import TickRuler from './TickRuler';

export const PITCH_MIN = 0.5;
export const PITCH_MAX = 2.0;
export const PITCH_STEP = 0.05;

const PITCH_MARKS = [0.5, 1.0, 1.5, 2.0];

export const formatPitch = (pitch: number) => `${parseFloat(pitch.toFixed(2))}`;

const formatPitchMark = (mark: number) => mark.toFixed(1);

type PitchRulerProps = {
  pitch: number;
  onSelect: (pitch: number) => void;
};

// Pitch configuration of the tick ruler (the sheet's Speed sub-view): the
// range both system engines accept. Unlike speed it applies from the next
// utterance, so the player restarts reading on release.
const PitchRuler = ({ pitch, onSelect }: PitchRulerProps) => {
  const _ = useTranslation();
  return (
    <TickRuler
      min={PITCH_MIN}
      max={PITCH_MAX}
      step={PITCH_STEP}
      marks={PITCH_MARKS}
      value={pitch}
      ariaLabel={_('Pitch')}
      formatValue={formatPitch}
      formatMark={formatPitchMark}
      onSelect={onSelect}
    />
  );
};

export default PitchRuler;
