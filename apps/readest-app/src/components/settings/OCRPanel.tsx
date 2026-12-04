'use client';

import React, { useCallback, useState } from 'react';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useEnv } from '@/context/EnvContext';
import type { SystemSettings } from '@/types/settings';

type OcrMode = 'auto' | 'offline-paddle';

const MODE_LABELS: Record<OcrMode, string> = {
  auto: 'Auto (Gemini → OpenRouter → PaddleOCR)',
  'offline-paddle': 'Offline Only (PaddleOCR)',
};

interface OCRPanelProps {
  bookKey: string;
  onRegisterReset: (resetFn: () => void) => void;
}

export const OCRPanel: React.FC<OCRPanelProps> = ({ bookKey: _bookKey, onRegisterReset: _onRegisterReset }) => {
  const _ = useTranslation();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { envConfig } = useEnv();

  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showOpenRouterKey, setShowOpenRouterKey] = useState(false);
  const [geminiTestStatus, setGeminiTestStatus] = useState<'idle' | 'ok' | 'fail' | null>(null);
  const [geminiTestMessage, setGeminiTestMessage] = useState<string>('');
  const [openRouterTestStatus, setOpenRouterTestStatus] = useState<'idle' | 'ok' | 'fail' | null>(null);
  const [openRouterTestMessage, setOpenRouterTestMessage] = useState<string>('');

  const ocrMode = settings.ocrMode ?? 'auto';
  const geminiKey = settings.ocrGeminiApiKey ?? '';
  const openRouterKey = settings.ocrOpenRouterApiKey ?? '';
  const openRouterModel = settings.ocrOpenRouterModel ?? 'google/gemma-3-27b-it:free';
  const openRouterBaseUrl = settings.ocrOpenRouterBaseUrl ?? 'https://openrouter.ai/api/v1/chat/completions';
  const readTablesDiagrams = settings.ocrReadTablesDiagrams ?? true;

  const presetProviders: { label: string; url: string; model: string }[] = [
    { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1/chat/completions', model: 'openrouter/auto' },
    { label: 'Groq', url: 'https://api.groq.com/openai/v1/chat/completions', model: 'meta-llama/llama-4-scout-17b-16e-instruct' },
    { label: 'Mistral', url: 'https://api.mistral.ai/v1/chat/completions', model: 'pixtral-12b-2409' },
  ];

  const handlePresetSelect = useCallback(
    (url: string, model: string) => {
      const updated = { ...settings, ocrOpenRouterBaseUrl: url, ocrOpenRouterModel: model };
      setSettings(updated);
      void saveSettings(envConfig, updated);
    },
    [settings, envConfig, saveSettings],
  );

  const persist = useCallback(
    async (updated: SystemSettings) => {
      setSettings(updated);
      await saveSettings(envConfig, updated);
    },
    [setSettings, saveSettings, envConfig],
  );

  const handleModeChange = useCallback(
    async (value: string) => {
      const updated = { ...settings, ocrMode: value as OcrMode };
      await persist(updated);
    },
    [settings, persist],
  );

  const handleReadTablesDiagramsChange = useCallback(
    async (checked: boolean) => {
      const updated = { ...settings, ocrReadTablesDiagrams: checked };
      await persist(updated);
    },
    [settings, persist],
  );

  const handleGeminiKeyChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const updated = { ...settings, ocrGeminiApiKey: e.target.value };
      await persist(updated);
    },
    [settings, persist],
  );

  const handleOpenRouterKeyChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const updated = { ...settings, ocrOpenRouterApiKey: e.target.value };
      await persist(updated);
    },
    [settings, persist],
  );

  const handleOpenRouterModelChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const updated = { ...settings, ocrOpenRouterModel: e.target.value };
      await persist(updated);
    },
    [settings, persist],
  );

  const testGeminiKey = useCallback(async () => {
    setGeminiTestStatus('idle');
    setGeminiTestMessage('');
    try {
      const response = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' +
          encodeURIComponent(geminiKey),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Reply OK' }] }],
            generationConfig: { temperature: 0, maxOutputTokens: 16 },
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (response.ok) {
        setGeminiTestStatus('ok');
        setGeminiTestMessage('✓ Connected');
      } else {
        setGeminiTestStatus('fail');
        setGeminiTestMessage(`✗ ${response.status} ${response.statusText}`);
      }
    } catch (error) {
      setGeminiTestStatus('fail');
      setGeminiTestMessage(error instanceof Error ? error.message : String(error));
    }
  }, [geminiKey]);

  const testOpenRouterKey = useCallback(async () => {
    setOpenRouterTestStatus('idle');
    setOpenRouterTestMessage('');
    try {
      const response = await fetch(openRouterBaseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${encodeURIComponent(openRouterKey)}`,
        },
        body: JSON.stringify({
          model: openRouterModel,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK' }] }],
          temperature: 0,
          max_tokens: 16,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        setOpenRouterTestStatus('ok');
        setOpenRouterTestMessage('✓ Connected');
      } else {
        setOpenRouterTestStatus('fail');
        setOpenRouterTestMessage(`✗ ${response.status} ${response.statusText}`);
      }
    } catch (error) {
      setOpenRouterTestStatus('fail');
      setOpenRouterTestMessage(error instanceof Error ? error.message : String(error));
    }
  }, [openRouterKey, openRouterModel]);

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
          onChange={(e) => void handleModeChange(e.target.value)}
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
              <button
                type='button'
                onClick={() => void testGeminiKey()}
                disabled={!geminiKey || geminiTestStatus === 'idle' && false}
                className={`btn btn-xs ${geminiTestStatus === 'ok' ? 'btn-success' : geminiTestStatus === 'fail' ? 'btn-error' : 'btn-ghost'}`}
                aria-label={_('Test Gemini key')}
              >
                {geminiTestStatus === 'idle' ? 'Test' : geminiTestStatus === 'ok' ? '✓' : '✗'}
              </button>
            </div>
            {geminiTestMessage && (
              <span className={`text-xs font-medium ${geminiTestStatus === 'ok' ? 'text-success' : 'text-error'}`}>
                {geminiTestMessage}
              </span>
            )}
            <input
              type={showGeminiKey ? 'text' : 'password'}
              value={geminiKey}
              onChange={(e) => void handleGeminiKeyChange(e)}
              placeholder={_('sk-or-...')}
              className='input input-bordered w-full bg-base-100 text-base-content'
              autoComplete='off'
            />
            <span className='text-xs text-base-content/50'>
              {_('Stored locally only. Never hardcoded.')}
            </span>
          </div>

          {/* OpenRouter / Groq / Mistral base URL presets */}
          <div className='flex flex-col gap-2 p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <span className='text-base-content/70'>{_('OpenAI-Compatible Vision Endpoint')}</span>
            <div className='flex flex-wrap gap-2'>
              {presetProviders.map((p) => (
                <button
                  key={p.label}
                  type='button'
                  onClick={() => void handlePresetSelect(p.url, p.model)}
                  className='btn btn-xs btn-ghost text-base-content/80 hover:text-base-content shrink-0'
                  aria-label={_('Use {label}', { label: p.label })}
                >
                  {p.label}
                </button>
              ))}
            </div>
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
              <button
                type='button'
                onClick={() => void testOpenRouterKey()}
                className={`btn btn-xs ${openRouterTestStatus === 'ok' ? 'btn-success' : openRouterTestStatus === 'fail' ? 'btn-error' : 'btn-ghost'}`}
                aria-label={_('Test OpenRouter key')}
              >
                {openRouterTestStatus === 'idle' ? 'Test' : openRouterTestStatus === 'ok' ? '✓' : '✗'}
              </button>
            </div>
            {openRouterTestMessage && (
              <span className={`text-xs font-medium ${openRouterTestStatus === 'ok' ? 'text-success' : 'text-error'}`}>
                {openRouterTestMessage}
              </span>
            )}
            <input
              type={showOpenRouterKey ? 'text' : 'password'}
              value={openRouterKey}
              onChange={(e) => void handleOpenRouterKeyChange(e)}
              placeholder={_('sk-or-...')}
              className='input input-bordered w-full bg-base-100 text-base-content'
              autoComplete='off'
            />
            <span className='text-xs text-base-content/50'>
              {_('Stored locally only. Never hardcoded.')}
            </span>
          </div>

          {/* OpenAI-Compatible Base URL */}
          <div className='flex flex-col gap-2 p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <span className='text-base-content/70'>{_('Base URL')}</span>
            <input
              type='text'
              value={openRouterBaseUrl}
              onChange={(e) => {
                const updated = { ...settings, ocrOpenRouterBaseUrl: e.target.value };
                setSettings(updated);
                void saveSettings(envConfig, updated);
              }}
              placeholder='https://openrouter.ai/api/v1/chat/completions'
              className='input input-bordered w-full bg-base-100 text-base-content'
              autoComplete='off'
            />
            <span className='text-xs text-base-content/50'>
              {_('OpenAI-compatible /chat/completions endpoint. Presets above set URL + model together.')}
            </span>
          </div>

          {/* OpenRouter Vision Model */}
          <div className='flex flex-col gap-2 p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <span className='text-base-content/70'>{_('OpenRouter Vision Model')}</span>
            <input
              type='text'
              value={openRouterModel}
              onChange={(e) => void handleOpenRouterModelChange(e)}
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
              onClick={() => void handleReadTablesDiagramsChange(!readTablesDiagrams)}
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
        <p>{_('Engine badge shown on OCR pill: Cached / Gemini / OpenRouter / PaddleOCR')}</p>
        <p className='mt-2'>{_('Auto mode: tries IndexedDB cache → Gemini → OpenRouter → PaddleOCR (offline)')}</p>
      </div>
    </div>
  );
};
