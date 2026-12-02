import { getUserLocale } from '@/utils/misc';
import { isSameLang } from '@/utils/lang';
import { TTSCapabilities, TTSClient, TTSMessageEvent } from './TTSClient';
import { parseSSMLMarks } from '@/utils/ssml';
import { TTSGranularity, TTSMark, TTSVoice, TTSVoicesGroup } from './types';
import { WEB_SPEECH_BLACKLISTED_VOICES } from './TTSData';
import { TTSController } from './TTSController';
import { TTSUtils } from './TTSUtils';
import { extractSpeechWords, findSpeechWordIndexAt } from './wordHighlight';
import { mapSpokenOffsetToSource, normalizeTextForSpeech } from '@/utils/arabicText';

interface TTSBoundaryEvent {
  type: 'boundary' | 'end' | 'error';
  speaking: boolean;
  name?: string;
  mark?: string;
  charIndex?: number;
  charLength?: number;
  wordIndex?: number;
  words?: string[];
  error?: string;
}

// Chrome/WebView2 fires a 'word' boundary for each spoken word across the
// utterance text. Sentence boundaries are ignored: the controller already
// draws the sentence when the mark is dispatched.
async function* speakWithMarks(
  ssml: string,
  primaryLang: string,
  getRate: () => number,
  getPitch: () => number,
  getVoice: (lang: string) => Promise<SpeechSynthesisVoice | null>,
  setCurrentVoice: (voiceId: string) => void,
  setSpeakingLang: (lang: string) => void,
  dispatchSpeakMark: (mark: TTSMark) => void,
) {
  const { marks } = parseSSMLMarks(ssml, primaryLang);
  const synth = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance();
  for (const mark of marks) {
    const { language: voiceLang } = mark;
    dispatchSpeakMark(mark);
    // Hand the engine a normalized (Arabic-safe) copy while keeping the
    // original mark.text as the source of truth for word offsets.
    const { text: spokenText, offsetMap } = normalizeTextForSpeech(mark.text, mark.language);
    utterance.text = spokenText;
    utterance.rate = getRate();
    utterance.pitch = getPitch();
    const voice = await getVoice(voiceLang);
    if (voice) {
      utterance.voice = voice;
      setCurrentVoice(voice.voiceURI);
    }
    if (voiceLang) {
      utterance.lang = voiceLang;
      setSpeakingLang(voiceLang);
    }

    const words = extractSpeechWords(mark.text);
    yield {
      type: 'boundary',
      speaking: true,
      name: 'sentence',
      mark: mark.name,
      words: words.map((word) => word.text),
    } as TTSBoundaryEvent;

    // Boundary events arrive while the utterance plays, but an async generator
    // can only yield from its own loop: queue them and wake the loop.
    const events: TTSBoundaryEvent[] = [];
    let finished = false;
    let wake: (() => void) | null = null;
    const push = (event: TTSBoundaryEvent) => {
      events.push(event);
      wake?.();
      wake = null;
    };
    const waitForEvent = () =>
      new Promise<void>((resolve) => {
        wake = resolve;
      });

    utterance.onboundary = (event) => {
      if (event.name && event.name !== 'word') return;
      // charIndex is an offset into the spoken (normalized) text; map it back
      // to the original mark.text the words were extracted from.
      const sourceIndex = mapSpokenOffsetToSource(event.charIndex, offsetMap);
      push({
        type: 'boundary',
        speaking: true,
        name: 'word',
        charIndex: event.charIndex,
        charLength: event.charLength,
        wordIndex: findSpeechWordIndexAt(words, sourceIndex),
      });
    };
    utterance.onend = () => {
      finished = true;
      push({ type: 'end', speaking: false });
    };
    utterance.onerror = (event) => {
      finished = true;
      push({ type: 'error', speaking: false, error: event.error });
    };

    synth.speak(utterance);

    while (true) {
      if (events.length > 0) {
        const event = events.shift()!;
        yield event;
        if (event.type === 'end' || event.type === 'error') {
          if (event.type === 'error') return;
          break;
        }
      } else if (finished) {
        break;
      } else {
        await waitForEvent();
      }
    }
  }
}

type WebSpeechVoice = SpeechSynthesisVoice & {
  id: string;
};

// How long to wait for 'voiceschanged' before giving up on the voice list.
// Chrome populates it asynchronously on first call, so some wait is required;
// a platform with no voices at all never fires the event.
const WEB_SPEECH_VOICES_TIMEOUT_MS = 2000;

// Chrome on Android reports voice locales with an underscore (en_US) instead
// of the BCP 47 form (en-US) the rest of the app compares against.
const voiceLang = (voice: SpeechSynthesisVoice) => voice.lang.replace(/_/g, '-');

export class WebSpeechClient implements TTSClient {
  name = 'web-speech';
  initialized = false;
  controller?: TTSController;

  #voices: WebSpeechVoice[] = [];
  #primaryLang = 'en';
  #speakingLang = '';
  #currentVoiceId = '';
  #rate = 1.0;
  #pitch = 1.0;
  #localOnly = false;
  // Unknown until a 'word' boundary is observed: the first sentence of a
  // session keeps its sentence highlight, then word mode takes over. Reset on
  // a voice change because support is a property of the voice, not the API.
  #wordBoundariesSupported = false;

  #synth = window.speechSynthesis;

  constructor(controller?: TTSController) {
    this.controller = controller;
  }

  async init() {
    if (!this.#synth) {
      this.initialized = false;
      return this.initialized;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      const populateVoices = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.#voices = this.#synth.getVoices().map((voice) => {
          const webSpeechVoice = voice as WebSpeechVoice;
          webSpeechVoice.id = voice.voiceURI || voice.name;
          return webSpeechVoice;
        });
        // console.log('Voices', this.#voices);
        resolve();
      };

      // A platform with no speech voices installed (a bare Linux desktop with
      // no speech-dispatcher, headless Chromium) reports an empty voice list
      // and never fires 'voiceschanged'. Waiting forever wedges the whole of
      // TTSController.init(), which takes every other engine down with it —
      // including recorded narration, which needs no system voice at all.
      const timer = setTimeout(() => {
        if (settled) return;
        console.warn('[TTS] no Web Speech voices reported; continuing without them');
        populateVoices();
      }, WEB_SPEECH_VOICES_TIMEOUT_MS);

      if (this.#synth.getVoices().length > 0) {
        populateVoices();
      } else if (this.#synth.onvoiceschanged !== undefined) {
        this.#synth.onvoiceschanged = populateVoices;
      } else {
        console.warn('Voiceschanged event not supported.');
        populateVoices();
      }
    });
    this.initialized = true;
    return this.initialized;
  }

  #isVoiceAllowed = (voice: SpeechSynthesisVoice) => {
    // WebView2/Edge list their cloud "online (natural)" voices alongside the
    // installed ones. Local-only mode must never select one: those send the
    // text to Microsoft's service.
    return !this.#localOnly || voice.localService === true;
  };

  getVoiceIdFromLang = async (lang: string) => {
    const preferredVoiceId = TTSUtils.getPreferredVoice(this.name, lang);
    const preferredVoice = this.#voices.find(
      (v) => v.id === preferredVoiceId && this.#isVoiceAllowed(v),
    );
    const defaultVoiceId = (await this.getVoices(lang))[0]?.voices[0]?.id;
    const defaultVoice = this.#voices.find((v) => v.id === defaultVoiceId);
    return preferredVoice?.id || defaultVoice?.id || this.#currentVoiceId || '';
  };

  getWebSpeechVoiceFromLang = async (lang: string) => {
    const voiceId = await this.getVoiceIdFromLang(lang);
    return this.#voices.find((v) => v.id === voiceId) || null;
  };

  async *speak(
    ssml: string,
    signal: AbortSignal,
    preload = false,
  ): AsyncGenerator<TTSMessageEvent> {
    // no need to preload for web speech
    if (preload) return;

    let sawWordBoundary = false;
    for await (const ev of speakWithMarks(
      ssml,
      this.#primaryLang,
      () => this.#rate,
      () => this.#pitch,
      this.getWebSpeechVoiceFromLang,
      (voiceId) => {
        if (this.#currentVoiceId && this.#currentVoiceId !== voiceId) {
          this.#wordBoundariesSupported = false;
        }
        this.#currentVoiceId = voiceId;
      },
      (lang) => (this.#speakingLang = lang),
      (mark) => this.controller?.dispatchSpeakMark(mark),
    )) {
      if (signal.aborted) {
        console.log('TTS aborted');
        yield { code: 'error', message: 'Aborted' } as TTSMessageEvent;
        return;
      }
      if (ev.type === 'boundary') {
        if (ev.name === 'sentence') {
          sawWordBoundary = false;
          this.controller?.prepareSpeakWords?.(ev.words ?? []);
        } else if (ev.wordIndex !== undefined && ev.wordIndex >= 0) {
          sawWordBoundary = true;
          this.#wordBoundariesSupported = true;
          this.controller?.dispatchSpeakWord?.(ev.wordIndex);
        }
        yield {
          code: 'boundary',
          mark: ev.mark ?? '',
          message: `${ev.name ?? 'Unknown'} ${ev.charIndex ?? 0}/${ev.charLength ?? 0}`,
        } as TTSMessageEvent;
      } else if (ev.type === 'error') {
        yield { code: 'error', message: ev.error ?? 'Unknown error' } as TTSMessageEvent;
      } else if (ev.type === 'end') {
        // This voice just showed it has no word boundaries: fall back to the
        // sentence highlight for the next mark instead of leaving it blank.
        if (!sawWordBoundary) this.#wordBoundariesSupported = false;
        yield { code: 'end', message: 'Speech finished' } as TTSMessageEvent;
      }
    }
  }

  async pause() {
    this.#synth.pause();
    return true;
  }

  async resume() {
    this.#synth.resume();
    return true;
  }

  async stop() {
    this.#synth.cancel();
  }

  setPrimaryLang(lang: string) {
    this.#primaryLang = lang;
  }

  async setRate(rate: number) {
    // The Web Speech API uses utterance.rate in [0.1 .. 10],
    this.#rate = rate;
  }

  async setPitch(pitch: number) {
    // The Web Speech API uses pitch in [0 .. 2].
    this.#pitch = pitch;
  }

  async setVoice(voiceId: string) {
    const selectedVoice = this.#voices.find((v) => v.id === voiceId);
    if (selectedVoice && this.#isVoiceAllowed(selectedVoice)) {
      if (this.#currentVoiceId !== selectedVoice.id) {
        this.#wordBoundariesSupported = false;
      }
      this.#currentVoiceId = selectedVoice.id;
    }
  }

  setLocalOnly(localOnly: boolean) {
    this.#localOnly = localOnly;
    if (localOnly) {
      const current = this.#voices.find((voice) => voice.id === this.#currentVoiceId);
      if (current && !this.#isVoiceAllowed(current)) this.#currentVoiceId = '';
    }
  }

  async getAllVoices(): Promise<TTSVoice[]> {
    const voices = this.#voices
      .filter((voice) => this.#isVoiceAllowed(voice))
      .map((voice) => {
        return {
          id: voice.id,
          name: voice.name,
          lang: voiceLang(voice),
          local: voice.localService,
          disabled: !this.initialized,
        } as TTSVoice;
      });
    return voices;
  }

  async getVoices(lang: string) {
    const locale = lang === 'en' ? getUserLocale(lang) || lang : lang;
    const isNotBlacklisted = (voice: SpeechSynthesisVoice) => {
      return (
        !voice.voiceURI.startsWith('com.apple.eloquence.') &&
        !voice.voiceURI.startsWith('com.apple.speech.synthesis.voice.') &&
        !WEB_SPEECH_BLACKLISTED_VOICES.some((name) => voice.name.includes(name))
      );
    };
    // Match by primary language so the voice set stays the same across a book
    // whose sections mix region variants (e.g. en-US front matter and en-GB
    // body text); the requested locale's voices sort first. See #4033.
    const filteredVoices = this.#voices
      .filter((voice) => isSameLang(voiceLang(voice), lang))
      .filter(this.#isVoiceAllowed)
      .filter(isNotBlacklisted);
    const availableVoiceIds = new Set(filteredVoices.map((voice) => voice.voiceURI));
    const seenIds = new Set<string>();
    const voices = filteredVoices
      // Keep compact voices as a fallback when no higher-quality variant is installed.
      .filter((voice) => {
        const compactPrefix = 'com.apple.voice.compact.';
        if (!voice.voiceURI.startsWith(compactPrefix)) return true;
        const voiceSuffix = voice.voiceURI.slice(compactPrefix.length);
        return (
          !availableVoiceIds.has(`com.apple.voice.enhanced.${voiceSuffix}`) &&
          !availableVoiceIds.has(`com.apple.voice.premium.${voiceSuffix}`)
        );
      })
      .map(
        (voice) =>
          ({
            id: voice.voiceURI,
            name: voice.name,
            lang: voiceLang(voice),
            local: voice.localService,
          }) as TTSVoice,
      )
      .filter((voice) => {
        if (seenIds.has(voice.id)) {
          return false;
        }
        seenIds.add(voice.id);
        return true;
      });
    voices.forEach((voice) => {
      voice.disabled = !this.initialized;
    });

    const voicesGroup: TTSVoicesGroup = {
      id: 'web-speech-api',
      name: 'Web TTS',
      engine: this.name,
      voices: voices.sort(TTSUtils.sortVoicesPreferLocaleFunc(locale)),
      disabled: !this.initialized || voices.length === 0,
    };
    return [voicesGroup];
  }

  getCapabilities(): TTSCapabilities {
    // Direct-speak engine: the OS renders the audio, so there is no media
    // clock and no gap or live-rate control. Word boundaries become available
    // once a voice proves it reports them; pitch is an utterance property.
    return {
      wordBoundaries: this.#wordBoundariesSupported,
      mediaClock: false,
      gapControl: false,
      liveRateChange: false,
      pitchControl: true,
    };
  }

  getGranularities(): TTSGranularity[] {
    // currently only support sentence boundary and disable word boundary as changing voice
    // in the middle of speech is not possible for different granularities
    return ['sentence'];
  }

  getVoiceId(): string {
    return this.#currentVoiceId;
  }

  getSpeakingLang(): string {
    return this.#speakingLang;
  }

  async shutdown(): Promise<void> {
    this.initialized = false;
    this.#voices = [];
    await this.stop();
  }
}
