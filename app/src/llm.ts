// LLM 호출. 음성인식(STT)과 이미지 분석(비전)을 서로 다른 서비스로 나눠 쓴다.
// - STT:  OpenRouter Speech-to-Text  (POST /api/v1/audio/transcriptions, Bearer)
// - 비전: Azure OpenAI Responses API (POST /openai/v1/responses, api-key 헤더, model = 배포 이름)
import type { ModeId } from './modes'
import { buildInstructions, buildUserText, toPlainText } from './prompts'

export interface SttSettings {
  url: string
  model: string
  apiKey: string
}

export interface VisionSettings {
  url: string
  model: string
  apiKey: string
}

const STT_TIMEOUT_MS = 20_000
const VISION_TIMEOUT_MS = 45_000

/** 사용자 취소(signal)와 타임아웃을 합친 signal */
// (AbortSignal.any는 구형 iOS WebView에 없어서 직접 합친다)
function timeoutSignal(ms: number, signal?: AbortSignal): AbortSignal {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), ms)
  const onAbort = () => ctrl.abort(signal?.reason)
  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  ctrl.signal.addEventListener('abort', () => {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  })
  return ctrl.signal
}

async function errorMessage(res: Response, label: string): Promise<string> {
  const text = await res.text().catch(() => '')
  let msg = text
  try {
    msg = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text
  } catch {
    /* JSON 아님 */
  }
  return `${label} 오류 ${res.status}: ${msg.slice(0, 120)}`
}

async function request(url: string, init: RequestInit, ms: number, label: string, signal?: AbortSignal) {
  try {
    const res = await fetch(url, { ...init, signal: timeoutSignal(ms, signal) })
    if (!res.ok) throw new Error(await errorMessage(res, label))
    return res
  } catch (err) {
    if ((err as Error)?.name === 'TimeoutError') throw new Error(`${label} 응답 시간 초과`)
    throw err
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < buf.length; i += CHUNK) bin += String.fromCharCode(...buf.subarray(i, i + CHUNK))
  return btoa(bin)
}

// ---------------------------------------------------------------------------
// STT (OpenRouter)
// 요청: { model, input_audio: { data: base64, format: 'wav' }, language }
// 응답: { text, usage }
// ---------------------------------------------------------------------------
export async function transcribe(
  wav: Blob,
  lang: string,
  s: SttSettings,
  signal?: AbortSignal,
): Promise<string> {
  if (!s.apiKey) throw new Error('OpenRouter API 키가 없습니다. [설정]에서 입력하세요')
  const body = {
    model: s.model,
    input_audio: { data: await blobToBase64(wav), format: 'wav' },
    language: lang,
    temperature: 0,
  }
  const res = await request(
    s.url,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    STT_TIMEOUT_MS,
    'STT',
    signal,
  )
  const data = (await res.json()) as { text?: string }
  return (data.text ?? '').trim()
}

// ---------------------------------------------------------------------------
// 비전 (Azure OpenAI Responses API)
// ---------------------------------------------------------------------------

/**
 * 설정 URL → Responses API 호출 URL.
 * - …/responses 가 들어간 전체 URL은 그대로 사용
 * - https://<리소스>.openai.azure.com 또는 …/openai/v1 처럼 기본 주소만 주면 v1 경로를 붙인다
 */
export function responsesUrl(url: string): string {
  const u = url.trim().replace(/\/+$/, '')
  if (/\/responses(\?|$)/.test(u)) return u
  if (/\/openai\/v1$/.test(u) || /\/v1$/.test(u)) return `${u}/responses`
  return `${u}/openai/v1/responses`
}

interface ResponsesOutput {
  status?: string
  incomplete_details?: { reason?: string } | null
  error?: { message?: string } | null
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[]
}

export interface VisionRequest {
  mode: ModeId
  lang: string
  detail: 'low' | 'auto' | 'high'
  image: Blob
  question?: string
}

export async function analyzeImage(req: VisionRequest, s: VisionSettings, signal?: AbortSignal): Promise<string> {
  if (!s.url) throw new Error('Azure OpenAI URL이 빌드에 없습니다 (.env.local의 VITE_VISION_URL)')
  if (!s.apiKey) throw new Error('Azure OpenAI API 키가 없습니다. [설정]에서 입력하세요')

  const url = responsesUrl(s.url)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  // Azure OpenAI는 api-key 헤더, 그 밖의 OpenAI 호환 서버는 Bearer 토큰
  if (/azure|cognitiveservices/i.test(new URL(url).hostname)) headers['api-key'] = s.apiKey
  else headers.Authorization = `Bearer ${s.apiKey}`

  const body: Record<string, unknown> = {
    instructions: buildInstructions(req.mode, req.lang),
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: buildUserText(req.mode, req.question) },
          {
            type: 'input_image',
            image_url: `data:${req.image.type || 'image/jpeg'};base64,${await blobToBase64(req.image)}`,
            detail: req.detail,
          },
        ],
      },
    ],
    max_output_tokens: 2000,
    // 사진이 서버에 저장되지 않도록
    store: false,
  }
  // v1 엔드포인트는 model(=배포 이름)이 필요하다
  if (s.model) body.model = s.model

  const res = await request(
    url,
    { method: 'POST', headers, body: JSON.stringify(body) },
    VISION_TIMEOUT_MS,
    'LLM',
    signal,
  )
  const data = (await res.json()) as ResponsesOutput
  if (data.error?.message) throw new Error(`LLM 오류: ${data.error.message.slice(0, 120)}`)

  // reasoning 등 다른 항목은 건너뛰고 message의 텍스트만 모은다
  let text = ''
  for (const item of data.output ?? []) {
    if (item.type !== 'message') continue
    for (const c of item.content ?? []) {
      if (c.type === 'refusal') throw new Error(`LLM 거부: ${(c.refusal ?? '').slice(0, 80)}`)
      if (c.type === 'output_text' && c.text) text += c.text
    }
  }
  text = toPlainText(text)
  if (!text) {
    const reason = data.status === 'incomplete' ? data.incomplete_details?.reason ?? '알 수 없음' : data.status
    throw new Error(`LLM이 빈 응답을 반환했습니다 (${reason ?? '?'})`)
  }
  // 토큰 한도로 잘린 경우에도 받은 부분은 보여준다
  if (data.status === 'incomplete') text += '\n(응답이 잘렸습니다)'
  return text
}
