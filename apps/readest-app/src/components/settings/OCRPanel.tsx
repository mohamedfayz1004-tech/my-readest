'use client';

import React, { useCallback, useState } from 'react';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';

type OcrMode = 'auto' | 'offline-paddle' | 'offline-tesseract';

const MODE_LABELS: Record<OcrMode, string> = {
  auto: 'Auto (Gemini → OpenRouter → PaddleOCR)',
  'offline-paddle': 'Offline Only (PaddleOCR)',
  'offline-tesseract': 'Offline Legacy (Tesseract)',
};

interface OCRPanelProps {
  bookKey: string;
  onRegisterReset: (resetFn: () => void) => void;
}

export const OCRPanel: React.FC<OCRPanelProps> = ({ bookKey: _bookKey, onRegisterReset: _onRegisterReset }) => {
  const _ = useTranslation();
  const { settings, setSettings } = useSettingsStore();

  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showOpenRouterKey, setShowOpenRouterKey] = useState(false);

  const ocrMode = settings.ocrMode ?? 'auto';
  const geminiKey = settings.ocrGeminiApiKey ?? '';
  const openRouterKey = settings.ocrOpenRouterApiKey ?? '';
  const openRouterModel = settings.ocrOpenRouterModel ?? 'google/gemma-3-27b-it:free';
  const readTablesDiagrams = settings.ocrReadTablesDiagrams ?? true;

  const handleModeChange = useCallback(
    (value: string) => {
      setSettings({
        ...settings,
        ocrMode: value as OcrMode,
      });
    },
    [settings, setSettings],
  );

  const handleReadTablesDiagramsChange = useCallback(
    (checked: boolean) => {
      setSettings({ ...settings, ocrReadTablesDiagrams: checked });
    },
    [settings, setSettings],
  );

  const handleGeminiKeyChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSettings({ ...settings, ocrGeminiApiKey: e.target.value });
    },
    [settings, setSettings],
  );

  const handleOpenRouterKeyChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSettings({ ...settings, ocrOpenRouterApiKey: e.target.value });
    },
    [settings, setSettings],
  );

  const handleOpenRouterModelChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSettings({ ...settings, ocrOpenRouterModel: e.target.value });
    },
    [settings, setSettings],
  );

  return (
    <div className='space-y-4'>
      <h2 className='text-lg font-semibold text-base-content'>{_('OCR Engine')}</h2>

      {/* OCR Mode Select */}
      <div className='flex items-start gap-3 p-4 border border-base-300 rounded-lg bg-base-200/50'>
        <div className='shrink-0'>
          <span className='text-base-content/70'>{_('OCR Mode')}</span>
        </div>
        <select
          value={ocrMode}
          onChange={(e) => handleModeChange(e.target.value)}
          className='select select-bordered w-full bg-base-100 text-base-content'
        >
          {Object.entries(MODE_LABELS).map(([key, label]) => (
            <option key={key} value={key as OcrMode}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {ocrMode === 'auto' && (
        <>
          {/* Gemini API Key */}
          <div className='flex flex-col gap-2 p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <div className='flex items-center justify-between'>
              <span className='text-base-content/70'>{_('Google AI Studio API Key')}</span>
              <button
                type='button'
                onClick={() => setShowGeminiKey((s) => !s)}
                className='btn btn-ghost btn-sm text-base-content/50 hover:text-base-content'
                aria-label={showGeminiKey ? _('Hide API key') : _('Show API key')}
              >
                {showGeminiKey ? '🙈' : '👁️'}
              </button>
            </div>
            <input
              type={showGeminiKey ? 'text' : 'password'}
              value={geminiKey}
              onChange={handleGeminiKeyChange}
              placeholder={_('sk-or-...')}
              className='input input-bordered w-full bg-base-100 text-base-content'
              autoComplete='off'
            />
            <span className='text-xs text-base-content/50'>
              {_('Stored locally only. Never hardcoded.')}
            </span>
          </div>

          {/* OpenRouter API Key */}
          <div className='flex flex-col gap-2 p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <div className='flex items-center justify-between'>
              <span className='text-base-content/70'>{_('OpenRouter API Key')}</span>
              <button
                type='button'
                onClick={() => setShowOpenRouterKey((s) => !s)}
                className='btn btn-ghost btn-sm text-base-content/50 hover:text-base-content'
                aria-label={showOpenRouterKey ? _('Hide API key') : _('Show API key')}
              >
                {showOpenRouterKey ? '🙈' : '👁️'}
              </button>
            </div>
            <input
              type={showOpenRouterKey ? 'text' : 'password'}
              value={openRouterKey}
              onChange={handleOpenRouterKeyChange}
              placeholder={_('sk-or-...')}
              className='input input-bordered w-full bg-base-100 text-base-content'
              autoComplete='off'
            />
            <span className='text-xs text-base-content/50'>
              {_('Stored locally only. Never hardcoded.')}
            </span>
          </div>

          {/* OpenRouter Vision Model */}
          <div className='flex flex-col gap-2 p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <span className='text-base-content/70'>{_('OpenRouter Vision Model')}</span>
            <input
              type='text'
              value={openRouterModel}
              onChange={handleOpenRouterModelChange}
              placeholder='google/gemma-3-27b-it:free'
              className='input input-bordered w-full bg-base-100 text-base-content'
            />
            <span className='text-xs text-base-content/50'>
              {_('Default: google/gemma-3-27b-it:free — change anytime without rebuilding')}
            </span>
          </div>

          {/* Read tables & mind maps aloud toggle */}
          <div className='flex items-center justify-between p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <div>
              <span className='text-base-content/70 block'>{_('Read tables & mind maps aloud (Online)')}</span>
              <span className='text-xs text-base-content/50'>
                {_('When ON, online OCR narrates tables and diagrams as spoken prose.')}
              </span>
            </div>
            <button
              type='button'
              onClick={() => handleReadTablesDiagramsChange(!readTablesDiagrams)}
              className={`toggle toggle-${readTablesDiagrams ? 'primary' : 'ghost'} text-base-content`}
              role='switch'
              aria-checked={readTablesDiagrams}
              aria-label={_('Read tables and mind maps aloud')}
            >
              <span className='toggle-hand' />
            </button>
          </div>
        </>
      )}

      {/* Engine badge info */}
      <div className='p-4 border border-base-300 rounded-lg bg-base-200/50 text-sm text-base-content/70'>
        <p>{_('Engine badge shown on OCR pill: Cached / Gemini / OpenRouter / PaddleOCR / Tesseract')}</p>
        <p className='mt-2'>{_('Auto mode: tries IndexedDB cache → Gemini → OpenRouter → PaddleOCR → Tesseract safety net')}</p>
      </div>
    </div>
  );
};
