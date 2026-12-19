// What the ASR benchmark measured (tools/asr-bench/bench.py, results.json, 40 FLEURS test clips per language (read
// speech, not film dialogue), raw model on this Mac's CPU, model load not counted. [error %, seconds to hear one
// minute]. Chinese error is per character, English per word. Not the same as a full pipeline run: timed a real film
// clip through pyVideoTrans and found FunASR slower than Whisper turbo, so the hint states these numbers, never
// "faster" or "slower". Only Chinese (zh-cn) and English were measured; any other language gets no line. Engines not
// listed (qwen, online ones) neither.
const BENCH: Record<string, { zh: [number, number]; en: [number, number] }> = {
  'faster-whisper/tiny': { zh: [38.9, 2], en: [13.8, 2] },
  'faster-whisper/base': { zh: [36.4, 3], en: [10.9, 3] },
  'faster-whisper/small': { zh: [22.5, 6], en: [6.5, 7] },
  'faster-whisper/medium': { zh: [14.8, 21], en: [4.0, 22] },
  'faster-whisper/large-v2': { zh: [17.5, 36], en: [4.3, 36] },
  'faster-whisper/large-v3': { zh: [8.5, 33], en: [4.8, 35] },
  'faster-whisper/large-v3-turbo': { zh: [9.7, 24], en: [4.6, 27] },
  'funasr/Fun-ASR-Nano-2512': { zh: [7.9, 12], en: [5.6, 14] },
  'funasr/Fun-ASR-MLT-Nano-2512': { zh: [9.3, 13], en: [5.4, 15] },
  'funasr/SenseVoiceSmall': { zh: [8.9, 3], en: [7.3, 3] },
};

export function benchLine(engine: string, model: string, language: string): string | null {
  const row = BENCH[`${engine}/${model}`];
  const lang = language === 'zh-cn' ? 'zh' : language === 'en' ? 'en' : null;
  if (!row || !lang) return null;
  const [err, secs] = row[lang];
  return `Test on ${lang === 'zh' ? 'Chinese' : 'English'} speech: ${err}% of ${lang === 'zh' ? 'characters' : 'words'} wrong, ${secs} s to hear 1 min of audio (40 short clips, this Mac).`;
}
