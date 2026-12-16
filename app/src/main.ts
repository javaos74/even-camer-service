import {
  AudioInputSource,
  OsEventTypeList,
  waitForEvenAppBridge,
  type AppImageAsset,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk'
import { MAX_RECORD_SEC, PcmRecorder } from './audio'
import { formatBytes, prepareImage, type PreparedImage } from './capture'
import { LiveCamera } from './livecam'
import { bridgeHealth, captureFromBridge } from './bridgecam'
import { analyzeImage, transcribe } from './llm'
import { enqueue, Glasses } from './glasses'
import { MODES, resolvePreset, SIZE_PRESETS, type Mode, type SizePreset, type SizeSetting } from './modes'
import { paginate } from './paginate'
import { LANGS, loadSettings, saveSettings, type CaptureSource, type Settings } from './settings'
import './style.css'

const bridge = await waitForEvenAppBridge()
const glasses = new Glasses(bridge)
let settings: Settings = await loadSettings(bridge)

// 개발용: 시뮬레이터는 카메라/앨범을 지원하지 않으므로 ?demo=1 이면 테스트 이미지를 쓴다 (vite dev 서버에서만)
const DEMO = import.meta.env.DEV && new URLSearchParams(location.search).has('demo')
// 개발용: ?bridgeToken=XXXX 로 브릿지 토큰 지정 (vite dev 서버에서만)
if (import.meta.env.DEV) {
  const t = new URLSearchParams(location.search).get('bridgeToken')
  if (t) settings.bridgeToken = t
}

// ---------------------------------------------------------------------------
// 상태
// ---------------------------------------------------------------------------
type State = 'home' | 'busy' | 'recording' | 'result' | 'error'
let state: State = 'home'
let abort: AbortController | null = null
const recorder = new PcmRecorder()
let recordDone: ((audio: Blob | null) => void) | null = null
let recordTimer: ReturnType<typeof setInterval> | null = null
let pages: string[] = []
let pageIdx = 0
/** 앱이 백그라운드로 간 횟수 (카메라 앱 촬영 실패 진단용) */
let backgroundCount = 0
let live: LiveCamera

// ---------------------------------------------------------------------------
// 휴대폰 화면 (설정 + 디버그 정보)
// ---------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

/** 설정 화면에서 입력하는 항목은 API 키뿐이다 (URL·모델은 빌드 값 고정) */
const TEXT_FIELDS = ['bridgeToken', 'visionApiKey', 'sttApiKey'] as const

function renderPhoneUi() {
  const app = $('app')
  app.innerHTML = `
    <h1>Camera AI</h1>
    <section id="bridgeSection">
      <h2>카메라 브릿지</h2>
      <p id="bridgeStatus" class="info">확인 중…</p>
      <button id="bridgeBtn">연결 확인</button>
    </section>
    <section id="camSection">
      <h2>실시간 카메라</h2>
      <video id="cam" playsinline muted autoplay></video>
      <p id="camStatus" class="info"></p>
      <button id="camBtn">카메라 켜기</button>
    </section>
    <section>
      <h2>촬영</h2>
      <div class="modes">
        ${MODES.map(m => `<button data-mode="${m.id}">${m.label}</button>`).join('')}
      </div>
      <label class="inline"><input type="checkbox" id="useAlbum" /> 카메라 대신 앨범에서 선택 (테스트용)</label>
      <p id="status" class="status">대기 중</p>
      <img id="preview" alt="" hidden />
      <p id="imgInfo" class="info"></p>
      <pre id="answer" class="answer"></pre>
    </section>
    <section>
      <h2>설정</h2>
      <label>촬영 방식
        <select id="source">
          <option value="bridge">카메라 브릿지 앱 (안경 탭 즉시 캡처)</option>
          <option value="camera">카메라 앱으로 촬영</option>
          <option value="live">실시간 카메라 (WebView, Even 앱 허용 필요)</option>
        </select>
      </label>
      <label>이미지 크기
        <select id="size">
          <option value="auto">자동 (모드별 추천)</option>
          ${Object.values(SIZE_PRESETS).map(p => `<option value="${p.id}">${p.label}</option>`).join('')}
        </select>
      </label>
      <label>답변 언어
        <select id="lang">
          ${Object.entries(LANGS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
        </select>
      </label>
      <h3>카메라 브릿지</h3>
      <p class="info">${settings.bridgeUrl}</p>
      <label>브릿지 토큰 (브릿지 앱 화면에 표시됨)
        <input id="bridgeToken" type="text" autocomplete="off" autocapitalize="characters" placeholder="ABCD..." />
      </label>
      <h3>이미지 분석 · Azure OpenAI</h3>
      <p class="info">${settings.visionUrl || '(URL 없음: .env.local의 VITE_VISION_URL)'}<br/>배포: ${settings.visionModel || '-'}</p>
      <label>Azure OpenAI API 키
        <input id="visionApiKey" type="password" autocomplete="off" placeholder="api-key" />
      </label>
      <h3>음성인식 · OpenRouter</h3>
      <p class="info">${settings.sttUrl}<br/>모델: ${settings.sttModel}</p>
      <label>OpenRouter API 키
        <input id="sttApiKey" type="password" autocomplete="off" placeholder="sk-or-v1-..." />
      </label>
      <button id="save" class="primary">저장</button>
    </section>
    <p class="help">안경: 목록에서 모드 선택 → 휴대폰으로 촬영 → 결과 확인<br/>
    결과 화면: 위/아래 스와이프로 페이지 이동, 탭하면 처음으로</p>
  `
  $<HTMLSelectElement>('source').value = settings.source
  $<HTMLSelectElement>('size').value = settings.size
  $<HTMLSelectElement>('lang').value = settings.lang
  for (const k of TEXT_FIELDS) $<HTMLInputElement>(k).value = settings[k]

  $('save').addEventListener('click', async () => {
    settings.source = $<HTMLSelectElement>('source').value as CaptureSource
    settings.size = $<HTMLSelectElement>('size').value as SizeSetting
    settings.lang = $<HTMLSelectElement>('lang').value
    for (const k of TEXT_FIELDS) settings[k] = $<HTMLInputElement>(k).value.trim()
    const ok = await enqueue(() => saveSettings(bridge, settings)).catch(() => false)
    setStatus(ok ? '설정을 저장했습니다' : '설정 저장에 실패했습니다')
    if (settings.source === 'live') fire(startLive())
    else live.stop()
    renderCamStatus()
    fire(checkBridge())
  })

  $('camBtn').addEventListener('click', () => fire(startLive(true)))
  $('bridgeBtn').addEventListener('click', () => fire(checkBridge()))

  app.querySelectorAll<HTMLButtonElement>('button[data-mode]').forEach(btn =>
    btn.addEventListener('click', () => {
      const mode = MODES.find(m => m.id === btn.dataset.mode)
      if (mode) fire(runMode(mode, $<HTMLInputElement>('useAlbum').checked))
    }),
  )
}

/** 결과를 기다리지 않는 비동기 호출: 실패는 로그만 남긴다 */
function fire(p: Promise<unknown>) {
  p.catch(e => console.warn('async action failed:', e instanceof Error ? e.message : e))
}

function setStatus(msg: string) {
  $('status').textContent = msg
}

// ---------------------------------------------------------------------------
// 메인 흐름: 촬영 → 리사이즈 → (음성 질문) → 업로드 → 결과 표시
// ---------------------------------------------------------------------------
async function runMode(mode: Mode, fromAlbum = false) {
  if (state === 'busy' || state === 'recording') return
  state = 'busy'
  abort = new AbortController()
  const signal = abort.signal

  try {
    // 1~2. 이미지 확보 (실시간 프레임 캡처 또는 카메라 앱/앨범) + 프리셋 크기로 압축
    const preset = resolvePreset(settings.size, mode)
    const img = await acquireImage(mode, preset, fromAlbum, signal)
    if (!img || signal.aborted) return
    showPreview(img.blob)
    const origin =
      img.originalBytes === null
        ? `실시간 프레임 ${img.originalWidth}×${img.originalHeight}`
        : `원본 ${img.originalWidth}×${img.originalHeight} ${formatBytes(img.originalBytes)}`
    $('imgInfo').textContent =
      `${origin} → 전송 ${img.width}×${img.height} ${formatBytes(img.blob.size)} (${preset.id}, q=${img.quality.toFixed(2)})`

    const stt = { url: settings.sttUrl, model: settings.sttModel, apiKey: settings.sttApiKey }
    const vision = { url: settings.visionUrl, model: settings.visionModel, apiKey: settings.visionApiKey }

    // 3. 음성 질문 (voice 모드): 녹음 → OpenRouter STT
    let question: string | undefined
    const t0 = performance.now()
    if (mode.voice) {
      if (!stt.apiKey) throw new Error('OpenRouter API 키가 없습니다. [설정]에서 입력하세요')
      const audio = await recordQuestion()
      if (signal.aborted) return
      if (!audio) throw new Error('질문이 녹음되지 않았습니다')
      await glasses.showText(`[${mode.label}]\n\n음성 인식 중…`)
      setStatus(`음성 인식 중… (${formatBytes(audio.size)})`)
      question = await transcribe(audio, settings.lang, stt, signal)
      if (signal.aborted) return
      if (!question) throw new Error('질문을 알아듣지 못했습니다')
    }

    // 4. Azure OpenAI 이미지 분석
    await glasses.showText(
      `[${mode.label}]\n` + (question ? `Q. ${question}\n` : '') + `\n분석 중… (사진 ${formatBytes(img.blob.size)})`,
    )
    setStatus(`분석 중… ${formatBytes(img.blob.size)}`)
    const answer = await analyzeImage(
      { mode: mode.id, lang: settings.lang, detail: preset.detail, image: img.blob, question },
      vision,
      signal,
    )
    if (signal.aborted) return
    const elapsed = ((performance.now() - t0) / 1000).toFixed(1)

    // 5. 결과 표시
    const body = question ? `Q. ${question}\n\n${answer}` : answer
    $('answer').textContent = body
    setStatus(`완료 (${elapsed}s)`)
    await showResult(body)
  } catch (e) {
    if (signal.aborted) return
    const msg = e instanceof Error ? e.message : String(e)
    console.error('runMode failed:', msg)
    setStatus(`오류: ${msg}`)
    state = 'error'
    await glasses.showText(`오류\n\n${msg}\n\n탭하면 처음으로`).catch(() => undefined)
  } finally {
    if (abort?.signal === signal) abort = null
  }
}

/**
 * 이미지 확보.
 * 1) 촬영 방식이 '실시간 카메라'이고 사용 가능하면 지금 프레임을 바로 캡처
 * 2) 아니면 휴대폰 카메라 앱(또는 앨범)으로 대체
 */
async function acquireImage(
  mode: Mode,
  preset: SizePreset,
  fromAlbum: boolean,
  signal: AbortSignal,
): Promise<PreparedImage | null> {
  if (!fromAlbum && settings.source === 'bridge') {
    const img = await captureFromBridge(settings.bridgeUrl, settings.bridgeToken, preset, signal)
    setStatus('브릿지에서 캡처했습니다')
    return img
  }

  if (!fromAlbum && settings.source === 'live') {
    if (!live.ready) await startLive()
    if (live.ready) {
      setStatus('캡처했습니다')
      return live.capture(preset)
    }
    setStatus(`실시간 카메라를 쓸 수 없어 카메라 앱으로 촬영합니다 (${live.error || '이전 시도에서 막힘'})`)
  }

  await glasses.showText(`[${mode.label}]\n\n휴대폰으로 사진을 찍어 주세요.`)
  if (!fromAlbum) setStatus('촬영 대기 중…')
  const t = performance.now()
  const bg = backgroundCount
  const asset: AppImageAsset | null = DEMO
    ? await demoImage()
    : fromAlbum
      ? await bridge.pickImageFromAlbum()
      : await bridge.captureImageFromCamera()
  if (signal.aborted) return null
  if (!asset) {
    // null은 취소, 권한 거부, 결과 유실(예: 폴더블 커버 화면) 모두에서 온다. 걸린 시간으로 구분해 보여준다
    const sec = ((performance.now() - t) / 1000).toFixed(1)
    const what = fromAlbum ? '앨범' : '카메라'
    const diag = `${sec}초, 앱 전환 ${backgroundCount - bg}회`
    throw new Error(
      performance.now() - t < 1500
        ? `${what}을(를) 열지 못했습니다 (${diag})`
        : `사진을 받지 못했습니다: 취소했거나 결과가 전달되지 않음 (${diag})`,
    )
  }
  return prepareImage(asset, preset)
}

// ---------------------------------------------------------------------------
// 실시간 카메라
// ---------------------------------------------------------------------------
function startLive(force = false): Promise<boolean> {
  return live.start(DEMO ? demoStream() : undefined, force)
}

function renderCamStatus() {
  // 카메라 앱 모드에서는 실시간 카메라 영역 자체를 숨긴다 (예전 오류 문구가 남지 않도록)
  $('camSection').hidden = settings.source !== 'live'
  const el = $('camStatus')
  const btn = $<HTMLButtonElement>('camBtn')
  const video = $<HTMLVideoElement>('cam')
  const text: Record<string, string> = {
    off: live.blocked ? '사용 불가 (이전 시도에서 막힘) · 다시 시도를 누르세요' : '꺼짐',
    starting: '카메라 켜는 중…',
    live: `켜짐 · ${live.info} · 휴대폰을 대상에 겨누고 안경에서 모드를 고르세요`,
    error: `사용 불가: ${live.error}`,
  }
  el.textContent = text[live.status]
  el.classList.toggle('error', live.status === 'error')
  video.hidden = live.status !== 'live'
  btn.hidden = live.status === 'live' || live.status === 'starting'
  btn.textContent = live.status === 'error' || live.blocked ? '다시 시도' : '카메라 켜기'
}

// ---------------------------------------------------------------------------
// 카메라 브릿지 앱
// ---------------------------------------------------------------------------
async function checkBridge() {
  const el = $('bridgeStatus')
  $('bridgeSection').hidden = settings.source !== 'bridge'
  if (settings.source !== 'bridge') return
  el.classList.remove('error')
  el.textContent = '확인 중…'
  try {
    const h = await bridgeHealth(settings.bridgeUrl)
    const cam = h.camera === 'running' ? `카메라 ${h.width}×${h.height}` : `카메라 ${h.camera}`
    el.textContent = `연결됨 · v${h.version} · ${cam}` + (settings.bridgeToken ? '' : ' · [설정]에 토큰을 입력하세요')
    el.classList.toggle('error', h.camera !== 'running' || !settings.bridgeToken)
  } catch (e) {
    el.textContent = `연결 안 됨: ${e instanceof Error ? e.message : e}`
    el.classList.add('error')
  }
}

/** 개발용 가짜 카메라 영상 (시뮬레이터에는 카메라가 없으므로) */
let demoCanvas: HTMLCanvasElement | null = null
function demoStream(): MediaStream {
  if (!demoCanvas) {
    demoCanvas = document.createElement('canvas')
    demoCanvas.width = 1920
    demoCanvas.height = 1080
    const g = demoCanvas.getContext('2d')!
    const draw = () => {
      const grad = g.createLinearGradient(0, 0, 1920, 1080)
      grad.addColorStop(0, '#264653')
      grad.addColorStop(1, '#e76f51')
      g.fillStyle = grad
      g.fillRect(0, 0, 1920, 1080)
      g.fillStyle = '#fff'
      g.font = 'bold 160px sans-serif'
      g.fillText('LIVE 김치찌개', 120, 520)
      g.font = '64px sans-serif'
      g.fillText(new Date().toLocaleTimeString(), 120, 680)
    }
    draw()
    setInterval(draw, 200)
  }
  return demoCanvas.captureStream(10)
}

/** 개발용 4032x3024 테스트 이미지 (휴대폰 원본 사진 크기 흉내) */
async function demoImage(): Promise<AppImageAsset> {
  const c = document.createElement('canvas')
  c.width = 4032
  c.height = 3024
  const g = c.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, c.width, c.height)
  grad.addColorStop(0, '#f4a261')
  grad.addColorStop(1, '#2a9d8f')
  g.fillStyle = grad
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#fff'
  g.font = 'bold 400px sans-serif'
  g.fillText('MENU 김치찌개', 200, 1600)
  const dataUrl = c.toDataURL('image/jpeg', 0.95)
  const base64 = dataUrl.split(',')[1]
  return { path: '', name: 'demo.jpg', mimeType: 'image/jpeg', size: Math.round(base64.length * 0.75), base64 }
}

function showPreview(blob: Blob) {
  const el = $<HTMLImageElement>('preview')
  if (el.src) URL.revokeObjectURL(el.src)
  el.src = URL.createObjectURL(blob)
  el.hidden = false
}

/** 안경 마이크로 질문 녹음. 탭하면 종료, 최대 MAX_RECORD_SEC초 */
async function recordQuestion(): Promise<Blob | null> {
  state = 'recording'
  recorder.start()
  // 첫 사용 시 권한 확인 창이 뜰 수 있어서 타임아웃을 넉넉히 준다
  const ok = await enqueue(() => bridge.audioControl(true, AudioInputSource.Glasses), 15_000).catch(() => false)
  if (!ok) {
    recorder.stop()
    state = 'busy'
    void enqueue(() => bridge.audioControl(false)).catch(() => undefined)
    throw new Error('안경 마이크를 켤 수 없습니다 (권한/연결 확인)')
  }
  const draw = () =>
    glasses.showText(
      `질문을 말해 주세요\n\n● 녹음 중 ${Math.floor(recorder.seconds)}초 / ${MAX_RECORD_SEC}초\n\n탭: 완료   더블탭: 취소`,
    )
  await draw().catch(() => undefined)
  setStatus('녹음 중…')

  return new Promise<Blob | null>(resolve => {
    recordDone = resolve
    recordTimer = setInterval(() => {
      if (recorder.full) fire(finishRecording(false))
      else void draw().catch(() => undefined)
    }, 1000)
  })
}

async function finishRecording(cancel: boolean) {
  if (!recordDone) return
  const done = recordDone
  recordDone = null
  if (recordTimer) clearInterval(recordTimer)
  recordTimer = null
  const wav = recorder.stop()
  await enqueue(() => bridge.audioControl(false)).catch(() => undefined)
  state = 'busy'
  done(cancel ? null : wav)
}

async function showResult(text: string) {
  pages = paginate(text)
  pageIdx = 0
  state = 'result'
  await renderPage()
}

async function renderPage() {
  const footer = pages.length > 1 ? `\n— ${pageIdx + 1}/${pages.length}  ▲▼ 스와이프 · 탭: 처음` : '\n— 탭: 처음'
  await glasses.showText(pages[pageIdx] + footer)
}

async function goHome() {
  abort?.abort()
  abort = null
  if (state === 'recording') await finishRecording(true)
  state = 'home'
  await glasses.showHome()
}

// ---------------------------------------------------------------------------
// 안경 입력 이벤트
// ---------------------------------------------------------------------------
function handleEvent(event: EvenHubEvent) {
  if (event.audioEvent) {
    recorder.push(event.audioEvent.audioPcm)
    return
  }

  if (event.listEvent) {
    if (state !== 'home') return
    const idx = event.listEvent.currentSelectItemIndex ?? 0 // protobuf: 0은 undefined로 옴
    const mode = MODES[idx]
    if (mode) fire(runMode(mode))
    return
  }

  if (event.textEvent) {
    if (state !== 'result') return
    const type = event.textEvent.eventType ?? 0
    if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT && pageIdx < pages.length - 1) {
      pageIdx++
      fire(renderPage())
    } else if (type === OsEventTypeList.SCROLL_TOP_EVENT && pageIdx > 0) {
      pageIdx--
      fire(renderPage())
    }
    return
  }

  if (event.sysEvent) {
    if (event.sysEvent.imuData) return
    const type = event.sysEvent.eventType ?? 0
    switch (type) {
      case OsEventTypeList.CLICK_EVENT:
        if (state === 'recording') fire(finishRecording(false))
        else if (state === 'result' || state === 'error') fire(goHome())
        break
      case OsEventTypeList.DOUBLE_CLICK_EVENT:
        if (state === 'home') fire(bridge.shutDownPageContainer(1)) // 시스템 종료 확인창
        else fire(goHome()) // 진행 중 작업 취소 / 결과 닫기
        break
      case OsEventTypeList.FOREGROUND_EXIT_EVENT:
        backgroundCount++
        if (state === 'recording') fire(finishRecording(true))
        live.stop() // 백그라운드에서는 카메라를 놓아준다
        break
      case OsEventTypeList.FOREGROUND_ENTER_EVENT:
        if (settings.source === 'live' && state !== 'busy') fire(startLive())
        break
      case OsEventTypeList.ABNORMAL_EXIT_EVENT:
      case OsEventTypeList.SYSTEM_EXIT_EVENT:
        cleanup()
        break
    }
  }
}

let unsubscribe: (() => void) | null = null

function cleanup() {
  abort?.abort()
  live?.stop()
  if (recordTimer) clearInterval(recordTimer)
  if (recorder.active) {
    recorder.stop()
    fire(bridge.audioControl(false))
  }
  unsubscribe?.()
  unsubscribe = null
}

// ---------------------------------------------------------------------------
// 시작
// ---------------------------------------------------------------------------
renderPhoneUi()
live = new LiveCamera($<HTMLVideoElement>('cam'), renderCamStatus)
renderCamStatus()
document.addEventListener('visibilitychange', () => {
  if (document.hidden) live.stop()
  else if (settings.source === 'live' && state !== 'busy') fire(startLive())
})
unsubscribe = bridge.onEvenHubEvent(handleEvent)
window.addEventListener('beforeunload', cleanup)
if (!(await glasses.init())) setStatus('안경 화면을 만들지 못했습니다. 안경 연결을 확인하세요.')
if (!settings.visionUrl) setStatus('Azure OpenAI URL이 빌드에 없습니다 (.env.local의 VITE_VISION_URL).')
else if (!settings.visionApiKey) setStatus('먼저 아래 [설정]에서 Azure OpenAI API 키를 입력하세요.')
else if (!settings.sttApiKey) setStatus('음성 질문을 쓰려면 [설정]에서 OpenRouter API 키를 입력하세요.')
if (settings.source === 'live') fire(startLive())
fire(checkBridge())
