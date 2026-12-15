// 모드별 프롬프트. 서버에 두어서 앱 재배포 없이 바꿀 수 있게 한다.

export const MODE_IDS = ['describe', 'read', 'translate', 'auto', 'voice'] as const
export type ModeId = (typeof MODE_IDS)[number]

const LANG_NAMES: Record<string, string> = {
  ko: 'Korean',
  en: 'English',
  ja: 'Japanese',
  zh: 'Simplified Chinese',
}

export function langName(code: string): string {
  return LANG_NAMES[code] ?? 'Korean'
}

export function buildInstructions(mode: ModeId, lang: string): string {
  const L = langName(lang)
  const base =
    `You are a visual assistant. Your reply is shown on Even Realities G2 smart glasses: ` +
    `a tiny monochrome heads-up display that the user reads while walking around.\n` +
    `- Reply in ${L}.\n` +
    `- Plain text only. No markdown (no **, #, tables, code blocks), no emoji.\n` +
    `- Lead with the answer. No preamble like "This image shows".\n`
  const short = `- Keep it short: at most 4 short sentences (about 250 characters in CJK, 60 words otherwise).\n`
  const long = `- You may use up to about 700 characters. Use line breaks to keep items readable.\n`

  switch (mode) {
    case 'describe':
      return base + short +
        `Task: identify the main subject of the photo and tell the user what it is, ` +
        `plus the one or two facts they would most likely want to know.`
    case 'read':
      return base + long +
        `Task: transcribe the important text visible in the photo in its original language, ` +
        `keeping the line structure. Skip irrelevant fine print. Put the most important text first.`
    case 'translate':
      return base + long +
        `Task: find the text in the photo and translate it into ${L}. ` +
        `If it is already in ${L}, translate it into English instead. ` +
        `Output only the translation, keeping the structure (for example one menu item per line).`
    case 'auto':
      return base + short +
        `Task: infer why the user took this photo and give the single most useful response. ` +
        `Examples: a menu -> translate and recommend; a sign -> explain what it means; ` +
        `a product -> identify it and its typical price; a document -> summarize; a problem -> solve it. ` +
        `Start with a 1-3 word label in brackets naming what you inferred, e.g. [Menu].`
    case 'voice':
      return base + short +
        `Task: answer the user's spoken question about the photo. The question was transcribed ` +
        `by speech recognition and may contain errors; interpret it sensibly. ` +
        `If the question is unclear, answer the most likely intent.`
  }
}

export function buildUserText(mode: ModeId, question?: string): string {
  if (mode === 'voice' && question) return `Question: ${question}`
  return 'Here is the photo.'
}

/** 모델이 지시를 어기고 마크다운을 넣은 경우 안경 표시용으로 정리 */
export function toPlainText(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, m => m.replace(/```\w*\n?/g, ''))
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[*•]\s+/gm, '- ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
