// 카메라 브릿지 앱(bridge-android) 클라이언트.
// 휴대폰에서 실행 중인 브릿지 앱이 127.0.0.1:8765로 최신 카메라 프레임을 JPEG로 준다.
// 크기 프리셋은 브릿지가 처리하므로 WebView에서 다시 줄일 필요가 없다.
import type { PreparedImage } from './capture'
import type { SizePreset } from './modes'

export interface BridgeHealth {
  ok: boolean
  version: string
  camera: string // running | starting | stopped | error
  width: number
  height: number
  frameAgeMs: number
}

const FRAME_TIMEOUT_MS = 6000
const HEALTH_TIMEOUT_MS = 2500

function base(url: string) {
  return url.replace(/\/+$/, '')
}

async function get(url: string, init: RequestInit, ms: number, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), ms)
  const onAbort = () => ctrl.abort(signal?.reason)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await fetch(url, { ...init, cache: 'no-store', signal: ctrl.signal })
  } catch (e) {
    if (signal?.aborted) throw e
    if ((e as Error)?.name === 'TimeoutError') throw new Error('브릿지 앱 응답 시간 초과')
    throw new Error('브릿지 앱에 연결할 수 없습니다. 브릿지 앱에서 [시작]을 눌렀는지 확인하세요')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export async function bridgeHealth(url: string): Promise<BridgeHealth> {
  const res = await get(`${base(url)}/health`, {}, HEALTH_TIMEOUT_MS)
  if (!res.ok) throw new Error(`브릿지 상태 확인 실패 (${res.status})`)
  return (await res.json()) as BridgeHealth
}

/** 브릿지에서 지금 프레임을 프리셋 크기의 JPEG로 받아온다 */
export async function captureFromBridge(
  url: string,
  token: string,
  preset: SizePreset,
  signal?: AbortSignal,
): Promise<PreparedImage> {
  if (!token) throw new Error('브릿지 토큰이 없습니다. [설정]에 브릿지 앱의 토큰을 입력하세요')
  const q = new URLSearchParams({
    maxEdge: String(preset.maxEdge),
    q: String(Math.round(preset.quality * 100)),
    maxBytes: String(preset.maxBytes),
  })
  const res = await get(`${base(url)}/frame?${q}`, { headers: { 'x-bridge-token': token } }, FRAME_TIMEOUT_MS, signal)
  if (!res.ok) {
    const msg = ((await res.json().catch(() => ({}))) as { error?: string }).error
    if (res.status === 401) throw new Error('브릿지 토큰이 맞지 않습니다. 브릿지 앱의 토큰을 [설정]에 다시 입력하세요')
    throw new Error(`브릿지 오류 ${res.status}: ${msg ?? ''}`)
  }
  const blob = await res.blob()
  const n = (h: string) => Number(res.headers.get(h) ?? 0)
  return {
    blob: blob.type ? blob : new Blob([blob], { type: 'image/jpeg' }),
    width: n('X-Frame-Width'),
    height: n('X-Frame-Height'),
    originalBytes: null,
    originalWidth: n('X-Source-Width'),
    originalHeight: n('X-Source-Height'),
    quality: n('X-Frame-Quality') / 100,
  }
}
