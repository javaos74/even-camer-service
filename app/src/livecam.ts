// 실시간 카메라: WebView의 getUserMedia로 후면 카메라 미리보기를 띄워 두고,
// 안경 탭 순간의 프레임을 바로 캡처한다. (카메라 앱으로 전환하지 않음)
// Even 앱 WebView가 카메라를 허용하지 않으면 status = 'error'가 되고, 호출 쪽에서 카메라 앱 방식으로 대체한다.
import { encodeScaled, type PreparedImage } from './capture'
import type { SizePreset } from './modes'

export type LiveCamStatus = 'off' | 'starting' | 'live' | 'error'

/** WebView가 권한 요청에 응답하지 않으면 getUserMedia가 끝나지 않으므로 시간 제한을 둔다 */
const GUM_TIMEOUT_MS = 8000

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) =>
      setTimeout(
        () => rej(Object.assign(new Error(`카메라 권한 요청에 ${ms / 1000}초 동안 응답이 없음`), { name: 'Timeout' })),
        ms,
      ),
    ),
  ])
}

/** 시작 전에 알 수 있는 실패 원인 (없으면 null) */
export function liveCamUnsupportedReason(): string | null {
  if (!window.isSecureContext) return `보안 컨텍스트가 아님 (HTTPS 필요, 현재 ${location.protocol}//${location.host})`
  if (!navigator.mediaDevices?.getUserMedia) return '이 WebView는 getUserMedia를 지원하지 않음'
  return null
}

function describeError(e: unknown): string {
  const name = (e as { name?: string })?.name ?? ''
  const msg = (e as { message?: string })?.message ?? String(e)
  switch (name) {
    case 'NotAllowedError':
      return `카메라 권한 거부 (WebView가 허용하지 않았거나 사용자가 거부함) [${name}]`
    case 'NotFoundError':
      return `카메라를 찾을 수 없음 [${name}]`
    case 'NotReadableError':
      return `카메라를 사용할 수 없음 (다른 앱이 사용 중일 수 있음) [${name}]`
    case 'OverconstrainedError':
      return `요청한 카메라 조건을 만족하지 못함 [${name}]`
    case 'SecurityError':
      return `보안 정책으로 차단됨 [${name}]`
    default:
      return `${name || 'Error'}: ${msg}`
  }
}

export class LiveCamera {
  status: LiveCamStatus = 'off'
  error = ''
  /** 권한 거부/미지원으로 막힌 상태. 사용자가 '다시 시도'를 누르기 전까지 재시도하지 않는다 */
  blocked = false
  private stream: MediaStream | null = null
  private starting: Promise<boolean> | null = null

  constructor(
    private video: HTMLVideoElement,
    private onChange: () => void,
  ) {}

  get ready(): boolean {
    return this.status === 'live' && this.video.videoWidth > 0
  }

  get info(): string {
    const track = this.stream?.getVideoTracks()[0]
    const label = track?.label ? ` · ${track.label}` : ''
    return `${this.video.videoWidth}×${this.video.videoHeight}${label}`
  }

  private set(status: LiveCamStatus, error = '') {
    this.status = status
    this.error = error
    this.onChange()
  }

  /** 카메라 시작. stream을 주면 그걸 쓴다 (개발용 가짜 영상). force면 막힌 상태여도 다시 시도 */
  start(stream?: MediaStream, force = false): Promise<boolean> {
    if (this.status === 'live') return Promise.resolve(true)
    if (this.blocked && !force) return Promise.resolve(false)
    this.starting ??= this.doStart(stream).finally(() => (this.starting = null))
    return this.starting
  }

  private async doStart(override?: MediaStream): Promise<boolean> {
    this.set('starting')
    try {
      if (!override) {
        const reason = liveCamUnsupportedReason()
        if (reason) throw Object.assign(new Error(reason), { name: 'Unsupported' })
      }
      this.stream =
        override ??
        (await withTimeout(navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            // 고화질 프리셋(1568px)까지 쓸 수 있도록 FHD를 요청. 기기가 안 되면 알아서 낮춘다
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        }), GUM_TIMEOUT_MS))
      this.video.srcObject = this.stream
      this.video.muted = true
      this.video.playsInline = true
      await this.video.play()
      // 첫 프레임이 들어올 때까지 대기 (최대 3초)
      const t0 = performance.now()
      while (this.video.videoWidth === 0 && performance.now() - t0 < 3000) {
        await new Promise(r => setTimeout(r, 50))
      }
      if (this.video.videoWidth === 0) throw new Error('카메라 영상이 들어오지 않습니다')
      this.blocked = false
      this.set('live')
      return true
    } catch (e) {
      this.release()
      const name = (e as { name?: string }).name ?? ''
      const msg = name === 'Unsupported' || name === 'Timeout' ? (e as Error).message : describeError(e)
      // 권한 거부/미지원/무응답은 다시 시도해도 같으므로 막아 둔다
      if (['Unsupported', 'Timeout', 'NotAllowedError', 'SecurityError', 'NotFoundError'].includes(name)) this.blocked = true
      console.warn('live camera failed:', msg)
      this.set('error', msg)
      return false
    }
  }

  private release() {
    this.stream?.getTracks().forEach(t => t.stop())
    this.stream = null
    this.video.srcObject = null
  }

  /** 카메라를 끈다. 오류 표시도 지운다 (막힌 상태 blocked는 유지) */
  stop() {
    this.release()
    this.set('off')
  }

  /** 지금 화면의 프레임을 프리셋 크기의 JPEG로 캡처 */
  async capture(preset: SizePreset): Promise<PreparedImage> {
    if (!this.ready) throw new Error('실시간 카메라가 준비되지 않았습니다')
    const out = await encodeScaled(this.video, this.video.videoWidth, this.video.videoHeight, preset)
    return { ...out, originalBytes: null }
  }
}
