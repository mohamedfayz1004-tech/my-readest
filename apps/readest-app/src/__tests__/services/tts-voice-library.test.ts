// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AppService } from '@/types/system';

const nativeClient = vi.hoisted(() => ({
  initialized: false,
  setLocalOnly: vi.fn(),
  init: vi.fn(async () => {
    nativeClient.initialized = true;
    return true;
  }),
  getAllVoices: vi.fn(async () => [{ id: 'espeak-de', name: 'German', lang: 'de' }]),
  getVoices: vi.fn(async () => [
    {
      id: 'native-tts',
      name: 'System TTS',
      engine: 'native-tts',
      voices: [{ id: 'espeak-de', name: 'German', lang: 'de' }],
    },
  ]),
}));

const webClient = vi.hoisted(() => ({
  voices: [] as Array<{ id: string; name: string; lang: string; local?: boolean }>,
  init: vi.fn(async () => true),
  setLocalOnly: vi.fn(),
  getAllVoices: vi.fn(async () => webClient.voices),
  getVoices: vi.fn(async (lang: string) => [
    {
      id: 'web-speech-api',
      name: 'Web TTS',
      engine: 'web-speech',
      voices: webClient.voices.filter((voice) => voice.lang.split('-')[0] === lang.split('-')[0]),
    },
  ]),
}));

vi.mock('@/services/tts/voicePreview', () => ({
  READEST_TTS_ENGINE: 'readest-tts',
  getNativeClient: () => nativeClient,
}));
vi.mock('@/services/tts/providers/edge', () => ({
  EdgeSpeechProvider: class {
    id = 'edge-tts';
    label = 'Edge TTS';
    getAllVoices = async () => [];
  },
}));
vi.mock('@/services/tts/providers/readest', () => ({
  ReadestVoiceProvider: class {
    label = 'Readest Voice';
    getAllVoices = async () => [];
  },
}));
vi.mock('@/services/tts/providers/openaiCompatible', () => ({
  CUSTOM_TTS_PROVIDER_ID: 'custom-tts',
  OpenAICompatibleSpeechProvider: class {
    label = 'Custom TTS';
    getAllVoices = async () => [];
  },
}));
vi.mock('@/services/tts/WebSpeechClient', () => ({
  WebSpeechClient: class {
    init = webClient.init;
    setLocalOnly = webClient.setLocalOnly;
    getAllVoices = webClient.getAllVoices;
    getVoices = webClient.getVoices;
  },
}));

import { loadVoiceLibrary } from '@/services/tts/voiceLibrary';

const load = (platform: Partial<AppService>, localOnly = false) =>
  loadVoiceLibrary({
    appService: platform as AppService,
    customServices: () => [],
    customAllowed: false,
    localOnly,
  });

describe('loadVoiceLibrary', () => {
  beforeEach(() => {
    nativeClient.initialized = false;
    webClient.voices = [];
    vi.clearAllMocks();
  });

  test.each([
    ['Android', { isAndroidApp: true }],
    ['iOS', { isIOSApp: true }],
    ['Linux', { isLinuxApp: true }],
  ])('offers the system voices on %s', async (_platform, appService) => {
    const library = await load(appService);
    expect(library.languages).toEqual(['de']);
    expect((await library.getVoices('de')).map((group) => group.id)).toEqual(['native-tts']);
  });

  test('leaves the native engine alone where reading has none', async () => {
    const library = await load({ isMacOSApp: true });
    expect(nativeClient.init).not.toHaveBeenCalled();
    expect(library.languages).toEqual([]);
    expect(await library.getVoices('de')).toEqual([]);
  });

  test('normal mode keeps network voices and leaves local-only off', async () => {
    webClient.voices = [
      { id: 'local-en', name: 'Local', lang: 'en-US', local: true },
      { id: 'cloud-en', name: 'Cloud', lang: 'en-US', local: false },
    ];
    const library = await load({ isLinuxApp: true });

    expect(webClient.setLocalOnly).toHaveBeenCalledWith(false);
    const webGroup = (await library.getVoices('en')).find(
      (group) => group.id === 'web-speech-api',
    )!;
    expect(webGroup.voices.map((voice) => voice.id)).toEqual(['local-en', 'cloud-en']);
  });

  test('local-only asks system engines for offline voices and hides the rest', async () => {
    webClient.voices = [
      { id: 'local-en', name: 'Local', lang: 'en-US', local: true },
      { id: 'cloud-en', name: 'Cloud', lang: 'en-US', local: false },
    ];
    const library = await load({ isLinuxApp: true }, true);

    expect(webClient.setLocalOnly).toHaveBeenCalledWith(true);
    expect(nativeClient.setLocalOnly).toHaveBeenCalledWith(true);
    const webGroup = (await library.getVoices('en')).find(
      (group) => group.id === 'web-speech-api',
    )!;
    expect(webGroup.voices.map((voice) => voice.id)).toEqual(['local-en']);
    expect(library.languages).toContain('en');
  });
});
