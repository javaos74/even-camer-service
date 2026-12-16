// 모드 프리셋과 이미지 크기 프리셋 정의

export type ModeId = 'describe' | 'read' | 'translate' | 'auto' | 'voice'
export type SizePresetId = 'fast' | 'balanced' | 'high'
export type SizeSetting = SizePresetId | 'auto'

export interface Mode {
  id: ModeId
  /** 안경 목록에 표시되는 이름 (최대 64자) */
  label: string
  /** 크기 설정이 'auto'일 때 이 모드에 쓸 프리셋 */
  autoPreset: SizePresetId
  /** 촬영 후 안경 마이크로 질문을 받는지 */
  voice: boolean
}

export const MODES: Mode[] = [
  { id: 'describe', label: '이게 뭐야? (설명)', autoPreset: 'fast', voice: false },
  { id: 'read', label: '글자 읽기', autoPreset: 'high', voice: false },
  { id: 'translate', label: '번역하기', autoPreset: 'high', voice: false },
  { id: 'auto', label: '알아서 판단', autoPreset: 'balanced', voice: false },
  { id: 'voice', label: '음성으로 질문', autoPreset: 'balanced', voice: true },
]

export interface SizePreset {
  id: SizePresetId
  label: string
  /** 긴 변 최대 픽셀 */
  maxEdge: number
  /** 시작 JPEG 품질 */
  quality: number
  /** 업로드 목표 상한 (bytes). 넘으면 품질을 낮춰 다시 압축 */
  maxBytes: number
  /** OpenAI input_image detail 힌트 */
  detail: 'low' | 'auto' | 'high'
}

export const SIZE_PRESETS: Record<SizePresetId, SizePreset> = {
  // OpenAI 계열 비전 모델 기준: low detail = 512px, high detail = 짧은 변 768px로 축소해서 처리.
  // 그보다 크게 보내면 품질은 같고 업로드만 느려진다.
  fast: { id: 'fast', label: '빠름 (512px, ~50KB)', maxEdge: 512, quality: 0.7, maxBytes: 50_000, detail: 'low' },
  balanced: { id: 'balanced', label: '균형 (768px, ~100KB)', maxEdge: 768, quality: 0.75, maxBytes: 100_000, detail: 'auto' },
  high: { id: 'high', label: '고화질 (1024px, ~180KB)', maxEdge: 1024, quality: 0.8, maxBytes: 180_000, detail: 'high' },
}

export function resolvePreset(setting: SizeSetting, mode: Mode): SizePreset {
  return SIZE_PRESETS[setting === 'auto' ? mode.autoPreset : setting]
}
