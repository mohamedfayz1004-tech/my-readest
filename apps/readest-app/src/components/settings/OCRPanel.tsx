'use client';

import React, { useCallback, useState } from 'react';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useEnv } from '@/context/EnvContext';
import type { SystemSettings } from '@/types/settings';
import { PaddleOcrProvider } from '@/services/ocr/PaddleOcrProvider';

type OcrMode = 'auto' | 'offline-paddle';
type OnlineProviderName = 'gemini' | 'openrouter' | 'groq' | 'mistral';

const MODE_LABELS: Record<OcrMode, string> = {
  auto: 'Auto (Online → PaddleOCR)',
  'offline-paddle': 'Offline Only (PaddleOCR)',
};

const PROVIDER_LABELS: Record<OnlineProviderName, string> = {
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  mistral: 'Mistral',
};

const PROVIDER_MODELS: Record<OnlineProviderName, string> = {
  gemini: 'gemini-3.5-flash-lite',
  openrouter: 'openrouter/auto',
  groq: 'meta-llama/llama-4-scout-17b-16e-instruct',
  mistral: 'pixtral-12b-2409',
};

interface OCRPanelProps {
  bookKey: string;
  onRegisterReset: (resetFn: () => void) => void;
}

export const OCRPanel: React.FC<OCRPanelProps> = ({ bookKey: _bookKey, onRegisterReset: _onRegisterReset }) => {
  const _ = useTranslation();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { envConfig } = useEnv();

  const [keyVisibility, setKeyVisibility] = useState<Record<string, boolean>>({});
  const [testStatus, setTestStatus] = useState<Record<string, 'idle' | 'ok' | 'fail' | null>>({});
  const [testMessage, setTestMessage] = useState<Record<string, string>>({});

  const ocrMode = settings.ocrMode ?? 'auto';
  const primaryProvider = settings.ocrPrimaryOnlineProvider ?? 'gemini';
  const geminiKey = settings.ocrGeminiApiKey ?? '';
  const geminiModel = settings.ocrGeminiModel ?? PROVIDER_MODELS.gemini;
  const openRouterKey = settings.ocrOpenRouterApiKey ?? '';
  const openRouterModel = settings.ocrOpenRouterModel ?? PROVIDER_MODELS.openrouter;
  const openRouterBaseUrl = settings.ocrOpenRouterBaseUrl ?? 'https://openrouter.ai/api/v1/chat/completions';
  const groqKey = settings.ocrGroqApiKey ?? '';
  const groqModel = settings.ocrGroqModel ?? PROVIDER_MODELS.groq;
  const mistralKey = settings.ocrMistralApiKey ?? '';
  const mistralModel = settings.ocrMistralModel ?? PROVIDER_MODELS.mistral;
  const readTablesDiagrams = settings.ocrReadTablesDiagrams ?? true;

  // Offline OCR pack download state
  const [offlinePackStatus, setOfflinePackStatus] = useState<'idle' | 'downloading' | 'ready' | 'fail'>('idle');
  const [offlinePackProgress, setOfflinePackProgress] = useState<{ file: string; loaded: number; total: number } | null>(null);
  const paddleProvider = new PaddleOcrProvider();

  const checkOfflinePack = useCallback(async () => {
    const cached = await paddleProvider.areModelsCached();
    setOfflinePackStatus(cached ? 'ready' : 'idle');
  }, []);

  const downloadOfflinePack = useCallback(async () => {
    setOfflinePackStatus('downloading');
    setOfflinePackProgress(null);
    try {
      await paddleProvider.downloadModels((file, loaded, total) => {
        setOfflinePackProgress({ file, loaded, total });
      });
      setOfflinePackStatus('ready');
    } catch (error) {
      setOfflinePackStatus('fail');
      console.error('Offline OCR pack download failed:', error);
    }
  }, []);

  // Check on mount
  React.useEffect(() => {
    void checkOfflinePack();
  }, [checkOfflinePack]);

  const providerKeys: Record<OnlineProviderName, string> = {
    gemini: geminiKey,
    openrouter: openRouterKey,
    groq: groqKey,
    mistral: mistralKey,
  };

  const providerModels: Record<OnlineProviderName, string> = {
    gemini: geminiModel,
    openrouter: openRouterModel,
    groq: groqModel,
    mistral: mistralModel,
  };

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

  const handlePrimaryProviderChange = useCallback(
    async (value: string) => {
      const updated = { ...settings, ocrPrimaryOnlineProvider: value as OnlineProviderName };
      await persist(updated);
    },
    [settings, persist],
  );

  const handleKeyChange = useCallback(
    async (provider: OnlineProviderName, e: React.ChangeEvent<HTMLInputElement>) => {
      const fieldMap: Record<OnlineProviderName, keyof SystemSettings> = {
        gemini: 'ocrGeminiApiKey',
        openrouter: 'ocrOpenRouterApiKey',
        groq: 'ocrGroqApiKey',
        mistral: 'ocrMistralApiKey',
      };
      const updated = { ...settings, [fieldMap[provider]]: e.target.value };
      await persist(updated);
    },
    [settings, persist],
  );

  const handleModelChange = useCallback(
    async (provider: OnlineProviderName, e: React.ChangeEvent<HTMLInputElement>) => {
      const fieldMap: Record<OnlineProviderName, keyof SystemSettings> = {
        gemini: 'ocrGeminiModel',
        openrouter: 'ocrOpenRouterModel',
        groq: 'ocrGroqModel',
        mistral: 'ocrMistralModel',
      };
      const updated = { ...settings, [fieldMap[provider]]: e.target.value };
      await persist(updated);
    },
    [settings, persist],
  );

  const handleOpenRouterBaseUrlChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const updated = { ...settings, ocrOpenRouterBaseUrl: e.target.value };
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

  const testProviderKey = useCallback(async (provider: OnlineProviderName) => {
    setTestStatus((s) => ({ ...s, [provider]: 'idle' }));
    setTestMessage((s) => ({ ...s, [provider]: '' }));
    const key = providerKeys[provider];
    const model = providerModels[provider];

    try {
      if (provider === 'gemini') {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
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
          setTestStatus((s) => ({ ...s, [provider]: 'ok' }));
          setTestMessage((s) => ({ ...s, [provider]: '✓ Connected' }));
        } else {
          setTestStatus((s) => ({ ...s, [provider]: 'fail' }));
          setTestMessage((s) => ({ ...s, [provider]: `✗ ${response.status} ${response.statusText}` }));
        }
      } else {
        // OpenRouter / Groq / Mistral — OpenAI-compatible
        let baseUrl: string;
        if (provider === 'openrouter') baseUrl = openRouterBaseUrl;
        else if (provider === 'groq') baseUrl = 'https://api.groq.com/openai/v1/chat/completions';
        else baseUrl = 'https://api.mistral.ai/v1/chat/completions';

        const response = await fetch(baseUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${encodeURIComponent(key)}`,
            'HTTP-Referer': 'https://winner-reader.app',
            'X-Title': 'Winner Reader',
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply OK' }] }],
            temperature: 0,
            max_tokens: 16,
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (response.ok) {
          setTestStatus((s) => ({ ...s, [provider]: 'ok' }));
          setTestMessage((s) => ({ ...s, [provider]: '✓ Connected' }));
        } else {
          setTestStatus((s) => ({ ...s, [provider]: 'fail' }));
          setTestMessage((s) => ({ ...s, [provider]: `✗ ${response.status} ${response.statusText}` }));
        }
      }
    } catch (error) {
      setTestStatus((s) => ({ ...s, [provider]: 'fail' }));
      setTestMessage((s) => ({ ...s, [provider]: error instanceof Error ? error.message : String(error) }));
    }
  }, [providerKeys, providerModels, openRouterBaseUrl]);

  const maskKey = (key: string): string => {
    if (!key) return '';
    if (key.length <= 8) return '•'.repeat(key.length);
    return key.slice(0, 4) + '•'.repeat(key.length - 8) + key.slice(-4);
  };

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
          {/* Primary Online Engine Selector */}
          <div className='flex flex-col gap-2 p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <span className='text-base-content/70'>{_('Primary Online Engine')}</span>
            <select
              value={primaryProvider}
              onChange={(e) => void handlePrimaryProviderChange(e.target.value)}
              className='select select-bordered w-full bg-base-100 text-base-content'
            >
              {ONLINE_PROVIDER_ORDER.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_LABELS[p]}
                </option>
              ))}
            </select>
            <span className='text-xs text-base-content/50'>
              {_('Tried first when online OCR is needed; failover continues through all configured providers before offline PaddleOCR.')}
            </span>
          </div>

          {/* Provider cards */}
          <div className='space-y-3'>
            {ONLINE_PROVIDER_ORDER.map((provider) => {
              const key = providerKeys[provider];
              const model = providerModels[provider];
              const isPrimary = provider === primaryProvider;
              const showKey = keyVisibility[provider] ?? false;
              const status = testStatus[provider] ?? null;
              const msg = testMessage[provider] ?? '';

              return (
                <div key={provider} className='p-4 border border-base-300 rounded-lg bg-base-200/50'>
                  <div className='flex items-center justify-between gap-2 mb-1'>
                    <span className={`text-base-content font-medium ${isPrimary ? 'text-primary' : ''}`}>
                      {isPrimary ? '★ ' : ''}{PROVIDER_LABELS[provider]}
                    </span>
                    <button
                      type='button'
                      onClick={() => void testProviderKey(provider)}
                      disabled={!key || status === 'idle' && false}
                      className={`btn btn-xs ${status === 'ok' ? 'btn-success' : status === 'fail' ? 'btn-error' : 'btn-ghost'}`}
                      aria-label={_('Test {label} key', { label: PROVIDER_LABELS[provider] })}
                    >
                      {status === 'idle' ? 'Test' : status === 'ok' ? '✓' : '✗'}
                    </button>
                    <button
                      type='button'
                      onClick={() => setKeyVisibility((v) => ({ ...v, [provider]: !showKey }))}
                      className='btn btn-ghost btn-sm text-base-content/50 hover:text-base-content'
                      aria-label={showKey ? _('Hide API key') : _('Show API key')}
                    >
                      {showKey ? '🙈' : '👁️'}
                    </button>
                  </div>
                  {status && msg && (
                    <span className={`text-xs font-medium ${status === 'ok' ? 'text-success' : 'text-error'} mb-2 block`}>
                      {msg}
                    </span>
                  )}
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={key}
                    onChange={(e) => void handleKeyChange(provider, e)}
                    placeholder={_('sk-or-...')}
                    className='input input-bordered w-full bg-base-100 text-base-content'
                    autoComplete='off'
                  />
                  <span className='text-xs text-base-content/50 block mt-1'>
                    {maskKey(key) || _('No key saved')}
                  </span>
                  <input
                    type='text'
                    value={model}
                    onChange={(e) => void handleModelChange(provider, e)}
                    placeholder={PROVIDER_MODELS[provider]}
                    className='input input-bordered w-full bg-base-100 text-base-content mt-2'
                  />
                  <span className='text-xs text-base-content/50 block mt-1'>
                    {_('Model')}
                  </span>
                </div>
              );
            })}
          </div>

          {/* OpenRouter Base URL (only relevant for OpenRouter provider) */}
          <div className='flex flex-col gap-2 p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <span className='text-base-content/70'>{_('OpenRouter Base URL')}</span>
            <input
              type='text'
              value={openRouterBaseUrl}
              onChange={handleOpenRouterBaseUrlChange}
              placeholder='https://openrouter.ai/api/v1/chat/completions'
              className='input input-bordered w-full bg-base-100 text-base-content'
              autoComplete='off'
            />
            <span className='text-xs text-base-content/50'>
              {_('OpenAI-compatible /chat/completions endpoint. Used only by OpenRouter provider.')}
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

          {/* Offline OCR Pack download */}
          <div className='flex flex-col gap-2 p-4 border border-base-300 rounded-lg bg-base-200/50'>
            <div>
              <span className='text-base-content/70 block'>{_('Offline OCR Pack (PaddleOCR)')}</span>
              <span className='text-xs text-base-content/50'>
                {_('Download ONNX models (~35 MB) once on Wi-Fi for fully offline OCR. Cached permanently in browser.')}
              </span>
            </div>
            {offlinePackStatus === 'idle' && (
              <button
                type='button'
                onClick={() => void downloadOfflinePack()}
                className='btn btn-primary btn-sm'
              >
                {_('Download Offline OCR Pack (~35 MB)')}
              </button>
            )}
            {offlinePackStatus === 'downloading' && (
              <div className='flex items-center gap-2'>
                <span className='text-xs text-base-content'>{offlinePackProgress?.file ?? ''}</span>
                <progress
                  value={offlinePackProgress?.loaded ?? 0}
                  max={offlinePackProgress?.total ?? 1}
                  className='progress w-full h-2'
                />
                {offlinePackProgress?.total && offlinePackProgress?.loaded !== undefined && (
                  <span className='text-xs text-base-content/70'>
                    {Math.round(((offlinePackProgress.loaded / offlinePackProgress.total) * 100))}%
                  </span>
                )}
              </div>
            )}
            {offlinePackStatus === 'ready' && (
              <span className='text-xs font-medium text-success'>✓ Offline Pack Ready</span>
            )}
            {offlinePackStatus === 'fail' && (
              <span className='text-xs font-medium text-error'>✗ Download Failed</span>
            )}
          </div>

          {/* Engine badge info */}
          <div className='p-4 border border-base-300 rounded-lg bg-base-200/50 text-sm text-base-content/70'>
            <p>{_('Engine badge shown on OCR pill: Cached / Gemini / OpenRouter / Groq / Mistral / PaddleOCR')}</p>
            <p className='mt-2'>{_('Auto mode: tries IndexedDB cache → primary online provider → remaining online providers → PaddleOCR (offline)')}</p>
          </div>
        </>
      )}
    </div>
  );
};

const ONLINE_PROVIDER_ORDER: OnlineProviderName[] = ['gemini', 'openrouter', 'groq', 'mistral'];
