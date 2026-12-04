'use client';

import React from 'react';
import clsx from 'clsx';
import { useTranslation } from '@/hooks/useTranslation';

type OcrEngine = 'Cached' | 'Gemini' | 'OpenRouter' | 'PaddleOCR' | 'Tesseract';

interface PreparingPagesProps {
  start: number;
  end: number;
  readyCount: number;
  windowSize: number;
  engine?: OcrEngine | null;
  onStartNow: () => void;
  onCancel: () => void;
  startNowEnabled: boolean;
}

/**
 * Sliding-window pre-playback loading gate for scanned PDFs.
 * Shows while pages start..end are being OCR'd in the background.
 * Blocks TTS auto-start until the user taps Start Now or the window completes.
 */
export const PreparingPages: React.FC<PreparingPagesProps> = ({
  start,
  end,
  readyCount,
  windowSize,
  engine,
  onStartNow,
  onCancel,
  startNowEnabled,
}) => {
  const _ = useTranslation();
  const pct = windowSize > 0 ? Math.round((readyCount / windowSize) * 100) : 0;

  const engineLabel = engine ? {
    Cached: _('Cached'),
    Gemini: _('Gemini'),
    OpenRouter: _('OpenRouter'),
    PaddleOCR: _('PaddleOCR'),
    Tesseract: _('Tesseract'),
  }[engine] : _('OCR');

  return (
    <div className='fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm'>
      <div className='modal-box settings-content w-full max-w-md p-6'>
        <div className='mb-4'>
          <h2 className='text-lg font-semibold text-base-content'>{_('Preparing Pages')}</h2>
          <p className='text-sm text-base-content/70'>{_('Preparing pages {start}–{end}', { start, end })}</p>
        </div>

        <div className='mb-4'>
          <div className='flex justify-between mb-1 text-xs text-base-content/60 tabular-nums'>
            <span>{readyCount} / {windowSize} {_('pages')}</span>
            <span>{pct}%</span>
          </div>
          <progress
            className='progress progress-primary w-full h-3 rounded-full'
            value={readyCount}
            max={windowSize}
          />
        </div>

        <div className='mb-4 flex items-center gap-2 text-xs text-base-content/60 tabular-nums'>
          <span className='inline-block h-3 w-3 shrink-0 rounded-full border-2 border-base-content/30 border-t-base-content animate-spin' />
          <span>{_('Engine: {engine}', { engine: engineLabel })}</span>
        </div>

        <div className='flex gap-2'>
          <button
            type='button'
            disabled={!startNowEnabled}
            onClick={onStartNow}
            className={clsx(
              'btn btn-contrast flex-1',
              !startNowEnabled && 'opacity-50 pointer-events-none',
            )}
          >
            {_('Start Now')}
          </button>
          <button
            type='button'
            onClick={onCancel}
            className='btn btn-ghost btn-contrast flex-1'
          >
            {_('Cancel')}
          </button>
        </div>
      </div>
    </div>
  );
};
