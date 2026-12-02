// @vitest-environment happy-dom
import { afterEach, describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('@/utils/misc', () => ({
  getUserLocale: vi.fn((lang: string) => (lang === 'en' ? 'en-US' : lang)),
}));

import { WebSpeechClient } from '@/services/tts/WebSpeechClient';
import type { TTSMessageEvent } from '@/services/tts/TTSClient';
import type { TTSController } from '@/services/tts/TTSController';

type WordBoundaryHandler = (event: { name: string; charIndex: number; charLength: number }) => void;

// happy-dom has no SpeechSynthesisUtterance; the client only needs the fields
// it writes and the handlers it assigns.
class FakeUtterance {
  text = '';
  rate = 1;
  pitch = 1;
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  onboundary: WordBoundaryHandler | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
}

const installSynth = (
  voiceList: SpeechSynthesisVoice[],
  onSpeak: (utterance: FakeUtterance) => void,
) => {
  const synth = {
    getVoices: () => voiceList,
    cancel: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    speak: vi.fn((utterance: FakeUtterance) => onSpeak(utterance)),
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  return synth;
};

const consume = async (client: WebSpeechClient, ssml: string) => {
  const events: TTSMessageEvent[] = [];
  for await (const event of client.speak(ssml, new AbortController().signal)) events.push(event);
  return events;
};

const ONE_SENTENCE = '<speak xml:lang="en-US"><mark name="s1"/>Hello world.</speak>';

const makeVoice = (name: string, lang: string, localService = true) =>
  ({
    name,
    lang,
    voiceURI: `${lang}.${name}`,
    localService,
    default: false,
  }) as SpeechSynthesisVoice;

const voices = [
  makeVoice('Aria', 'en-US'),
  makeVoice('Ana', 'en-US'),
  makeVoice('Sonia', 'en-GB'),
  makeVoice('Denise', 'fr-FR'),
];

describe('WebSpeechClient getVoices', () => {
  let client: WebSpeechClient;

  beforeEach(async () => {
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => voices,
        cancel: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        speak: vi.fn(),
      },
      configurable: true,
    });
    client = new WebSpeechClient();
    await client.init();
  });

  // #4033: the voice set must not change between parts of a single book that
  // mix region variants of the same language
  test('returns the same English voice set for any region variant', async () => {
    const names = async (lang: string) =>
      (await client.getVoices(lang))[0]!.voices.map((v) => v.name).sort();
    const us = await names('en-US');
    const gb = await names('en-GB');
    const en = await names('en');
    expect(gb).toEqual(us);
    expect(en).toEqual(us);
    expect(us).toEqual(['Ana', 'Aria', 'Sonia']);
  });

  test('lists voices of the requested locale first', async () => {
    const gb = await client.getVoices('en-GB');
    expect(gb[0]!.voices[0]!.name).toBe('Sonia');
  });

  test('does not include voices from other languages', async () => {
    const fr = await client.getVoices('fr-FR');
    expect(fr[0]!.voices.map((v) => v.name)).toEqual(['Denise']);
    const en = await client.getVoices('en-US');
    expect(en[0]!.voices.map((v) => v.name)).not.toContain('Denise');
  });

  test('starts without word boundaries until the voice reports them', () => {
    expect(client.getCapabilities().wordBoundaries).toBe(false);
  });
});

// A platform with no speech voices reports an empty list and never fires
// 'voiceschanged'. init() used to await that event forever, which wedged
// TTSController.init() and so took down every other engine with it —
// including recorded narration, which needs no system voice.
describe('WebSpeechClient init with no voices available', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('resolves instead of hanging when voiceschanged never fires', async () => {
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => [],
        onvoiceschanged: null,
        cancel: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        speak: vi.fn(),
      },
      configurable: true,
    });
    const client = new WebSpeechClient();

    const init = client.init();
    let settled = false;
    void init.then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(2000);
    await expect(init).resolves.toBe(true);
    expect(await client.getAllVoices()).toEqual([]);
  });

  test('a late voiceschanged still populates the list, and only once', async () => {
    const synth: Record<string, unknown> = {
      getVoices: () => [],
      onvoiceschanged: null,
      cancel: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      speak: vi.fn(),
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    const client = new WebSpeechClient();
    const init = client.init();

    await vi.advanceTimersByTimeAsync(100);
    synth['getVoices'] = () => voices;
    (synth['onvoiceschanged'] as () => void)();
    await expect(init).resolves.toBe(true);
    expect((await client.getAllVoices()).length).toBe(voices.length);

    // The timeout must not re-run population after the event already did.
    await vi.advanceTimersByTimeAsync(5000);
    expect((await client.getAllVoices()).length).toBe(voices.length);
  });
});

// Chrome on Android reports voice locales with an underscore (en_US).
describe('WebSpeechClient Android locale voices', () => {
  const androidVoices = [
    makeVoice('Japanese Japan', 'ja_JP'),
    makeVoice('English United Kingdom', 'en_GB'),
    makeVoice('English United States', 'en_US'),
  ];
  let client: WebSpeechClient;

  beforeEach(async () => {
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => androidVoices,
        cancel: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        speak: vi.fn(),
      },
      configurable: true,
    });
    client = new WebSpeechClient();
    await client.init();
  });

  test('offers Android voices for a book in a language without a region', async () => {
    const groups = await client.getVoices('ja');

    expect(groups[0]!.disabled).toBe(false);
    expect(groups[0]!.voices.map((voice) => voice.name)).toEqual(['Japanese Japan']);
    expect(await client.getWebSpeechVoiceFromLang('ja')).toBe(androidVoices[0]);
  });

  test("puts the Android voice of the book's region first", async () => {
    const groups = await client.getVoices('en-US');

    expect(groups[0]!.voices.map((voice) => voice.name)).toEqual([
      'English United States',
      'English United Kingdom',
    ]);
    expect(await client.getWebSpeechVoiceFromLang('en-US')).toBe(androidVoices[2]);
  });
});

const makeController = () =>
  ({
    dispatchSpeakMark: vi.fn(),
    prepareSpeakWords: vi.fn(),
    dispatchSpeakWord: vi.fn(),
  }) as unknown as TTSController;

describe('WebSpeechClient word boundaries', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
      value: FakeUtterance,
      configurable: true,
    });
  });

  test('prepares the sentence words and highlights every spoken word', async () => {
    installSynth([makeVoice('Aria', 'en-US')], (utterance) => {
      utterance.onboundary?.({ name: 'word', charIndex: 0, charLength: 5 });
      utterance.onboundary?.({ name: 'word', charIndex: 6, charLength: 6 });
      utterance.onend?.();
    });
    const controller = makeController();
    const client = new WebSpeechClient(controller);
    await client.init();

    const events = await consume(client, ONE_SENTENCE);

    expect(controller.dispatchSpeakMark).toHaveBeenCalled();
    expect(controller.prepareSpeakWords).toHaveBeenCalledWith(['Hello', 'world.']);
    expect(controller.dispatchSpeakWord).toHaveBeenNthCalledWith(1, 0);
    expect(controller.dispatchSpeakWord).toHaveBeenNthCalledWith(2, 1);
    expect(client.getCapabilities().wordBoundaries).toBe(true);
    expect(events.some((event) => event.code === 'end')).toBe(true);
  });

  test('keeps sentence highlighting when the voice reports no boundaries', async () => {
    installSynth([makeVoice('Aria', 'en-US')], (utterance) => utterance.onend?.());
    const controller = makeController();
    const client = new WebSpeechClient(controller);
    await client.init();

    await consume(client, ONE_SENTENCE);

    expect(controller.prepareSpeakWords).toHaveBeenCalledWith(['Hello', 'world.']);
    expect(controller.dispatchSpeakWord).not.toHaveBeenCalled();
    expect(client.getCapabilities().wordBoundaries).toBe(false);
  });

  test('turns word mode off again when an utterance has no boundaries', async () => {
    let reportsWords = true;
    installSynth([makeVoice('Aria', 'en-US')], (utterance) => {
      if (reportsWords) {
        utterance.onboundary?.({ name: 'word', charIndex: 0, charLength: 5 });
      }
      utterance.onend?.();
    });
    const client = new WebSpeechClient(makeController());
    await client.init();

    await consume(client, ONE_SENTENCE);
    expect(client.getCapabilities().wordBoundaries).toBe(true);

    reportsWords = false;
    await consume(client, ONE_SENTENCE);
    expect(client.getCapabilities().wordBoundaries).toBe(false);
  });

  test('exposes pitch control and applies it to the next utterance', async () => {
    const captured: { utterance?: FakeUtterance } = {};
    installSynth([makeVoice('Aria', 'en-US')], (utterance) => {
      captured.utterance = utterance;
      utterance.onend?.();
    });
    const client = new WebSpeechClient();
    await client.init();

    expect(client.getCapabilities().pitchControl).toBe(true);
    await client.setPitch(1.4);
    await consume(client, ONE_SENTENCE);

    expect(captured.utterance!.pitch).toBe(1.4);
  });
});

describe('WebSpeechClient local-only voices', () => {
  test('marks offline and online voices for the picker', async () => {
    installSynth([makeVoice('Aria', 'en-US'), makeVoice('Natural Aria', 'en-US', false)], () => {});
    const client = new WebSpeechClient();
    await client.init();

    expect((await client.getAllVoices()).map((voice) => [voice.name, voice.local])).toEqual([
      ['Aria', true],
      ['Natural Aria', false],
    ]);
  });

  test('hides voices that need the network when local-only is on', async () => {
    installSynth([makeVoice('Aria', 'en-US'), makeVoice('Natural Aria', 'en-US', false)], () => {});
    const client = new WebSpeechClient();
    await client.init();
    client.setLocalOnly(true);

    expect((await client.getAllVoices()).map((voice) => voice.name)).toEqual(['Aria']);
    const groups = await client.getVoices('en-US');
    expect(groups[0]!.voices.map((voice) => voice.name)).toEqual(['Aria']);
    expect(await client.getVoiceIdFromLang('en-US')).toBe('en-US.Aria');
  });
});
