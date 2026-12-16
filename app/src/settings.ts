// 설정은 bridge.setLocalStorage에 저장 (WebView localStorage는 재시작 시 유실될 수 있음).
// URL·모델은 빌드 값(.env.local)을 기본으로 쓰고, API 키는 휴대폰 [설정]에서 입력한다
// (빌드 결과물에 키가 들어가지 않도록).
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { SizeSetting } from './modes'

/**
 * bridge = 카메라 브릿지 앱(127.0.0.1:8765)에서 최신 프레임 받기
 * live   = WebView getUserMedia 실시간 카메라 (Even 앱이 허용해야 동작)
 * camera = 휴대폰 카메라 앱으로 촬영
 */
export type CaptureSource = 'bridge' | 'live' | 'camera'

export interface Settings {
  source: CaptureSource
  size: SizeSetting
  lang: string
  // 음성인식: OpenRouter Speech-to-Text
  sttUrl: string
  sttModel: string
  sttApiKey: string
  // 카메라 브릿지 앱
  bridgeUrl: string
  bridgeToken: string
  // 이미지 분석: Azure OpenAI Responses API
  visionUrl: string
  visionModel: string
  visionApiKey: string
}

const KEY = 'g2cam.settings'

/** 저장된 값을 무시하고 항상 빌드 값을 쓰는 항목 (설정 화면에서 바꾸지 않음) */
export const BUILD_ONLY_KEYS: (keyof Settings)[] = ['sttUrl', 'sttModel', 'visionUrl', 'visionModel', 'bridgeUrl']

export const DEFAULT_SETTINGS: Settings = {
  // 기본은 카메라 브릿지 앱. 브릿지가 없으면 [설정]에서 '카메라 앱'으로 바꿔 쓴다
  source: 'bridge',
  size: 'auto',
  lang: 'ko',
  // 모델 목록: GET https://openrouter.ai/api/v1/audio/transcriptions/models
  sttUrl: import.meta.env.VITE_STT_URL || 'https://openrouter.ai/api/v1/audio/transcriptions',
  sttModel: import.meta.env.VITE_STT_MODEL || 'qwen/qwen-audio-3.1-asr-flash',
  sttApiKey: import.meta.env.VITE_STT_API_KEY || '',
  bridgeUrl: import.meta.env.VITE_BRIDGE_URL || 'http://127.0.0.1:8765',
  bridgeToken: '',
  // 예: https://<리소스>.openai.azure.com/openai/v1 (모델 = 배포 이름)
  visionUrl: import.meta.env.VITE_VISION_URL || '',
  visionModel: import.meta.env.VITE_VISION_MODEL || 'gpt-6.2-astra',
  visionApiKey: import.meta.env.VITE_VISION_API_KEY || '',
}

export const LANGS: Record<string, string> = {
  ko: '한국어',
  en: 'English',
  ja: '日本語',
  zh: '中文',
}

export async function loadSettings(bridge: EvenAppBridge): Promise<Settings> {
  const merged = { ...DEFAULT_SETTINGS }
  try {
    const raw = await bridge.getLocalStorage(KEY)
    if (!raw) return merged
    const saved = JSON.parse(raw) as Partial<Settings>
    for (const key of Object.keys(merged) as (keyof Settings)[]) {
      if (BUILD_ONLY_KEYS.includes(key)) continue
      const v = saved[key]
      if (typeof v === 'string' && v.trim() !== '') (merged as Record<string, string>)[key] = v.trim()
    }
  } catch (e) {
    console.warn('설정 로드 실패', e)
  }
  return merged
}

export async function saveSettings(bridge: EvenAppBridge, s: Settings): Promise<boolean> {
  return bridge.setLocalStorage(KEY, JSON.stringify(s))
}
