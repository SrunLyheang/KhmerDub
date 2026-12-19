// What the page offers for each option, with the words people see. The values equal the server's lists
// (src/render/options.ts, src/core/keys.ts); catalog.test.ts checks that.
import type { Engine, KeyName, Language, Options, Translator } from '../api/types.js';

export type EngineGroup = 'local' | 'online';
export const ENGINES: readonly { value: Engine; label: string; group: EngineGroup }[] = [
  { value: 'faster-whisper', label: 'faster-whisper', group: 'local' },
  { value: 'funasr', label: 'FunASR', group: 'local' },
  { value: 'openai-whisper', label: 'OpenAI Whisper', group: 'local' },
  { value: 'qwen-asr', label: 'Qwen-ASR', group: 'local' },
  { value: 'firered', label: 'FireRed (Chinese)', group: 'local' },
  { value: 'gemini-asr', label: 'Gemini', group: 'online' },
  { value: 'openai-asr', label: 'OpenAI speech-to-text', group: 'online' },
  { value: 'bailian-asr', label: 'Alibaba Bailian (Qwen3-ASR)', group: 'online' },
  { value: 'elevenlabs-asr', label: 'ElevenLabs', group: 'online' },
  { value: 'siliconflow-asr', label: 'SiliconFlow', group: 'online' },
];

export type TranslatorGroup = 'free' | 'ai' | 'local';
export const TRANSLATORS: readonly { value: Translator; label: string; group: TranslatorGroup }[] = [
  { value: 'google', label: 'Google Translate (Free)', group: 'free' },
  { value: 'microsoft', label: 'Microsoft (Free)', group: 'free' },
  { value: 'm2m100', label: 'M2M100 (on this Mac, slower)', group: 'free' },
  { value: 'deepseek', label: 'DeepSeek (AI, paid)', group: 'ai' },
  { value: 'chatgpt', label: 'OpenAI ChatGPT', group: 'ai' },
  { value: 'gemini', label: 'Gemini', group: 'ai' },
  { value: 'openrouter', label: 'OpenRouter', group: 'ai' },
  { value: 'siliconflow', label: 'SiliconFlow', group: 'ai' },
  { value: 'zhipuai', label: 'Zhipu GLM', group: 'ai' },
  { value: 'local-llm', label: 'Local model on this Mac (Ollama, free)', group: 'local' },
];

export const LANGUAGES: readonly { value: Language; label: string }[] = [
  { value: 'auto', label: 'Auto-detect' },
  { value: 'zh-cn', label: 'Chinese' },
  { value: 'yue', label: 'Cantonese' },
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'Arabic' },
  { value: 'bn', label: 'Bengali' },
  { value: 'bg', label: 'Bulgarian' },
  { value: 'my', label: 'Burmese' },
  { value: 'cs', label: 'Czech' },
  { value: 'nl', label: 'Dutch' },
  { value: 'fil', label: 'Filipino' },
  { value: 'fi', label: 'Finnish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'el', label: 'Greek' },
  { value: 'he', label: 'Hebrew' },
  { value: 'hi', label: 'Hindi' },
  { value: 'hu', label: 'Hungarian' },
  { value: 'id', label: 'Indonesian' },
  { value: 'it', label: 'Italian' },
  { value: 'ja', label: 'Japanese' },
  { value: 'kk', label: 'Kazakh' },
  { value: 'km', label: 'Khmer' },
  { value: 'ko', label: 'Korean' },
  { value: 'lo', label: 'Lao' },
  { value: 'ms', label: 'Malay' },
  { value: 'nb', label: 'Norwegian' },
  { value: 'fa', label: 'Persian' },
  { value: 'pl', label: 'Polish' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'pt-br', label: 'Portuguese (Brazil)' },
  { value: 'ro', label: 'Romanian' },
  { value: 'ru', label: 'Russian' },
  { value: 'es', label: 'Spanish' },
  { value: 'sv', label: 'Swedish' },
  { value: 'th', label: 'Thai' },
  { value: 'tr', label: 'Turkish' },
  { value: 'uk', label: 'Ukrainian' },
  { value: 'ur', label: 'Urdu' },
  { value: 'uz', label: 'Uzbek' },
  { value: 'vi', label: 'Vietnamese' },
];

export const ENGINE_LANGUAGES: Partial<Record<Engine, readonly Language[]>> = {
  funasr: ['auto', 'zh-cn', 'zh-tw', 'en', 'ja', 'yue'],
  firered: ['auto', 'zh-cn', 'zh-tw', 'en', 'yue'],
};

const WHISPER = ['large-v3-turbo', 'tiny', 'base', 'small', 'medium', 'large-v2', 'large-v3'];
export const ENGINE_MODELS: Record<Engine, readonly string[]> = {
  funasr: ['Fun-ASR-Nano-2512', 'Fun-ASR-MLT-Nano-2512', 'paraformer-zh', 'SenseVoiceSmall'],
  'faster-whisper': WHISPER,
  'openai-whisper': WHISPER,
  'qwen-asr': ['1.7B', '0.6B'],
  firered: [''],
  'gemini-asr': ['gemini-3.5-transcribe'],
  'openai-asr': ['gpt-4o-transcribe'],
  'bailian-asr': ['qwen3-asr-flash'],
  'elevenlabs-asr': ['scribe_v2'],
  'siliconflow-asr': ['Qwen/Qwen3-ASR-1.7B'],
};

export const KEY_NAMES: readonly KeyName[] = ['deepseek', 'chatgpt', 'gemini', 'openrouter', 'siliconflow', 'zhipuai', 'openai-asr', 'bailian', 'elevenlabs', 'zernio', 'zernio2'];
export const KEY_LABELS: Record<KeyName, string> = {
  deepseek: 'DeepSeek',
  chatgpt: 'OpenAI ChatGPT (translation)',
  gemini: 'Gemini (recognition and translation)',
  openrouter: 'OpenRouter',
  siliconflow: 'SiliconFlow (recognition and translation)',
  zhipuai: 'Zhipu GLM',
  'openai-asr': 'OpenAI speech-to-text',
  bailian: 'Alibaba Bailian',
  elevenlabs: 'ElevenLabs',
  zernio: 'Zernio (posting to Facebook and TikTok)',
  zernio2: 'Zernio, second login (YouTube)',
};
// Where to get each key (opened in a new tab).
export const KEY_SITES: Record<KeyName, string> = {
  deepseek: 'https://platform.deepseek.com/api_keys',
  chatgpt: 'https://platform.openai.com/api-keys',
  'openai-asr': 'https://platform.openai.com/api-keys',
  gemini: 'https://aistudio.google.com/apikey',
  openrouter: 'https://openrouter.ai/keys',
  siliconflow: 'https://cloud.siliconflow.cn/account/ak',
  zhipuai: 'https://open.bigmodel.cn/usercenter/apikeys',
  bailian: 'https://bailian.console.aliyun.com/',
  elevenlabs: 'https://elevenlabs.io/app/settings/api-keys',
  zernio: 'https://zernio.com/dashboard/api-keys',
  zernio2: 'https://zernio.com/dashboard/api-keys',
};
const TRANSLATOR_KEY: Partial<Record<Translator, KeyName>> = { deepseek: 'deepseek', chatgpt: 'chatgpt', gemini: 'gemini', openrouter: 'openrouter', siliconflow: 'siliconflow', zhipuai: 'zhipuai' };
const ENGINE_KEY: Partial<Record<Engine, KeyName>> = { 'gemini-asr': 'gemini', 'openai-asr': 'openai-asr', 'bailian-asr': 'bailian', 'elevenlabs-asr': 'elevenlabs', 'siliconflow-asr': 'siliconflow' };

// The keys these options need: the translator's, the speech engine's, and DeepSeek when an AI fixes the lines.
export function keyFor(o: Options): KeyName[] {
  const out: KeyName[] = [];
  for (const k of [TRANSLATOR_KEY[o.translation.engine], ENGINE_KEY[o.recognition.engine], o.recognition.llmCorrection ? ('deepseek' as const) : undefined]) {
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

export const engineLabel = (e: Engine): string => ENGINES.find((x) => x.value === e)?.label ?? e;
export const translatorLabel = (t: Translator): string => TRANSLATORS.find((x) => x.value === t)?.label ?? t;
export const languageLabel = (l: Language): string => LANGUAGES.find((x) => x.value === l)?.label ?? l;
export const shortLabel = (label: string): string => label.split(' (')[0] ?? label;
