import type { AppService } from '@/types/system';
import type { CustomTTSService } from '@/types/customTTS';
import { EdgeSpeechProvider } from './providers/edge';
import {
  CUSTOM_TTS_PROVIDER_ID,
  OpenAICompatibleSpeechProvider,
} from './providers/openaiCompatible';
import { ReadestVoiceProvider } from './providers/readest';
import { MULTILINGUAL_LANG, type TTSVoice, type TTSVoicesGroup } from './types';
import { groupProviderVoices as group } from './voiceGroups';
import { getNativeClient, READEST_TTS_ENGINE } from './voicePreview';
import { WebSpeechClient } from './WebSpeechClient';

// Every voice this device can read with, for choosing a language's default
// voice outside a reading session (Settings opened from the library). Groups
// come in the reading picker's order: custom services, Readest Voice, Edge,
// then the system voices.

export interface VoiceLibrary {
  // Primary language codes with at least one voice, multilingual ones aside.
  languages: string[];
  getVoices(lang: string): Promise<TTSVoicesGroup[]>;
}

export const loadVoiceLibrary = async ({
  appService,
  customServices,
  customAllowed,
  localOnly = false,
}: {
  appService: AppService | null;
  customServices: () => CustomTTSService[];
  customAllowed: boolean;
  // Hide every network engine and voice: the picker only offers what the
  // device can speak offline, matching an in-session Local-only start.
  localOnly?: boolean;
}): Promise<VoiceLibrary> => {
  const edge = new EdgeSpeechProvider();
  const readest = new ReadestVoiceProvider();
  const custom = new OpenAICompatibleSpeechProvider(customServices, async () => customAllowed);
  const web = new WebSpeechClient();
  const native =
    appService?.isAndroidApp || appService?.isIOSApp || appService?.isLinuxApp
      ? getNativeClient()
      : null;
  web.setLocalOnly?.(localOnly);
  native?.setLocalOnly?.(localOnly);
  const [edgeVoices, readestVoices, customVoices] = await Promise.all([
    localOnly ? [] : edge.getAllVoices(),
    localOnly ? [] : readest.getAllVoices().catch(() => [] as TTSVoice[]),
    localOnly ? [] : custom.getAllVoices().catch(() => [] as TTSVoice[]),
    web.init(),
    native && !native.initialized ? native.init().catch(() => false) : null,
  ]);
  const systemVoices = [
    ...(await web.getAllVoices()),
    ...(native?.initialized ? await native.getAllVoices() : []),
  ].filter((voice) => !localOnly || voice.local !== false);
  const languages = new Set(
    [...customVoices, ...readestVoices, ...edgeVoices, ...systemVoices]
      .map((voice) => voice.lang.split('-')[0]!.toLowerCase())
      .filter((lang) => lang && lang !== MULTILINGUAL_LANG),
  );
  return {
    languages: [...languages],
    getVoices: async (lang) => {
      const systemGroups = [
        ...(native?.initialized ? await native.getVoices(lang) : []),
        ...(await web.getVoices(lang)),
      ].map((voiceGroup) => ({
        ...voiceGroup,
        voices: voiceGroup.voices.filter((voice) => !localOnly || voice.local !== false),
      }));
      return [
        ...(localOnly ? [] : group(custom, CUSTOM_TTS_PROVIDER_ID, customVoices, lang, false)),
        ...(localOnly ? [] : group(readest, READEST_TTS_ENGINE, readestVoices, lang, false)),
        ...(localOnly ? [] : group(edge, edge.id, edgeVoices, lang, false)),
        ...systemGroups,
      ].filter((voiceGroup) => voiceGroup.voices.length > 0);
    },
  };
};
