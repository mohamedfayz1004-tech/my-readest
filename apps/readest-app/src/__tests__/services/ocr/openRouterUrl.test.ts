import { describe, expect, it } from 'vitest';
import { resolveChatCompletionsUrl } from '@/services/ocr/OpenRouterOcrProvider';

describe('resolveChatCompletionsUrl', () => {
  it('returns /chat/completions URL as-is (no doubling)', () => {
    expect(resolveChatCompletionsUrl('https://openrouter.ai/api/v1/chat/completions')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
    // Trailing slash is trimmed by the function
    expect(resolveChatCompletionsUrl('https://openrouter.ai/api/v1/chat/completions/')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
  });

  it('Groq /chat/completions URL returned as-is', () => {
    expect(resolveChatCompletionsUrl('https://api.groq.com/openai/v1/chat/completions')).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );
  });

  it('Mistral /chat/completions URL returned as-is', () => {
    expect(resolveChatCompletionsUrl('https://api.mistral.ai/v1/chat/completions')).toBe(
      'https://api.mistral.ai/v1/chat/completions',
    );
  });

  it('appends /chat/completions to /api/v1 base', () => {
    expect(resolveChatCompletionsUrl('https://openrouter.ai/api/v1')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
  });

  it('trims whitespace and trailing slash before appending', () => {
    expect(resolveChatCompletionsUrl('  https://openrouter.ai/api/v1/  ')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
  });

  it('appends /chat/completions to /v1 base', () => {
    expect(resolveChatCompletionsUrl('https://api.groq.com/openai/v1')).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );
  });

  it('empty string returns default OpenRouter /chat/completions URL', () => {
    expect(resolveChatCompletionsUrl('')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
  });

  it('whitespace-only returns default OpenRouter /chat/completions URL', () => {
    expect(resolveChatCompletionsUrl('   ')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
  });

  it('undefined baseUrl falls back to default via nullish coalescing in provider', () => {
    // resolveChatCompletionsUrl itself receives '' from ?? '':
    expect(resolveChatCompletionsUrl('')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
  });
});
