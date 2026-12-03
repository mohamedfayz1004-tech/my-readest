import clsx from 'clsx';
import { useTranslation } from '@/hooks/useTranslation';
import TickRuler from './TickRuler';

export const SPEED_MIN = 0.5;
export const SPEED_MAX = 5.0;
export const SPEED_STEP = 0.05;

const SPEED_MARKS = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0];

export const formatRate = (rate: number) => `${parseFloat(rate.toFixed(2))}×`;

export const baseWpmForLang = (lang?: string): number =>
  String(lang ?? '')
    .toLowerCase()
    .startsWith('ar')
    ? 150
    : 165;

export const formatWpm = (rate: number, lang?: string): string =>
  `~${Math.round(baseWpmForLang(lang) * rate)} WPM`;

const formatSpeedMark = (mark: number) => mark.toFixed(1);

// One-handed presets: the ruler is precise but needs a drag, so the common
// listening speeds sit one tap away. Six equal cells fit a 360dp phone
// without horizontal scrolling; the current rate is marked even when it is
// between presets.
const SPEED_PRESETS = [1.0, 1.5, 2.0, 3.0, 4.0, 5.0];

export const SpeedPresets = ({
  rate,
  onSelect,
}: {
  rate: number;
  onSelect: (rate: number) => void;
}) => {
  const _ = useTranslation();
  return (
    <div className='flex w-full items-stretch gap-1 px-1' role='group' aria-label={_('Speed')}>
      {SPEED_PRESETS.map((preset) => {
        const selected = Math.abs(rate - preset) < 0.001;
        return (
          <button
            key={preset}
            type='button'
            aria-pressed={selected}
            onClick={() => onSelect(preset)}
            className={clsx(
              'min-w-0 flex-1 rounded-lg py-2 text-xs font-semibold tabular-nums',
              selected
                ? 'bg-base-content text-base-100'
                : 'not-eink:bg-base-200 eink-bordered text-base-content/80',
            )}
          >
            {formatRate(preset)}
          </button>
        );
      })}
    </div>
  );
};

type SpeedRulerProps = {
  rate: number;
  onSelect: (rate: number) => void;
};

// Speed configuration of the tick ruler (lives in the sheet's Speed
// sub-view): 0.5× to 5× in 0.05 steps keeps every legacy preset (0.75,
// 1.25, 1.75) reachable, with a labeled mark at every half step.
const SpeedRuler = ({ rate, onSelect }: SpeedRulerProps) => {
  const _ = useTranslation();
  return (
    <TickRuler
      min={SPEED_MIN}
      max={SPEED_MAX}
      step={SPEED_STEP}
      marks={SPEED_MARKS}
      value={rate}
      ariaLabel={_('Speed')}
      formatValue={formatRate}
      formatMark={formatSpeedMark}
      onSelect={onSelect}
    />
  );
};

export default SpeedRuler;
