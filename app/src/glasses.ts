// 안경 화면 렌더링. 모든 bridge 호출은 큐로 직렬화하고 타임아웃을 건다.
import {
  CreateStartUpPageContainer,
  ListContainerProperty,
  ListItemContainerProperty,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { MODES } from './modes'

const W = 576
const H = 288

let chain: Promise<unknown> = Promise.resolve()

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error('glasses call timeout')), ms)),
  ])
}

/** BLE 링크를 공유하는 호출은 동시에 보내지 않는다 */
export function enqueue<T>(fn: () => Promise<T>, timeoutMs = 6000): Promise<T> {
  const run = () => withTimeout(fn(), timeoutMs)
  const p = chain.then(run, run)
  chain = p.catch(() => undefined)
  return p
}

type PageKind = 'home' | 'text'

export class Glasses {
  private page: PageKind | null = null
  private created = false

  constructor(private bridge: EvenAppBridge) {}

  private homeLayout() {
    const title = new TextContainerProperty({
      xPosition: 0, yPosition: 0, width: W, height: 44,
      borderWidth: 0, borderColor: 0, paddingLength: 6,
      containerID: 1, containerName: 'title',
      content: 'Camera AI · 모드 선택',
      textColor: 2,
      isEventCapture: 0,
    })
    const list = new ListContainerProperty({
      xPosition: 0, yPosition: 44, width: W, height: H - 44,
      borderWidth: 0, borderColor: 0, paddingLength: 4,
      containerID: 2, containerName: 'modes',
      isEventCapture: 1,
      itemContainer: new ListItemContainerProperty({
        itemCount: MODES.length,
        itemWidth: 0,
        isItemSelectBorderEn: 1,
        itemName: MODES.map(m => m.label),
      }),
    })
    return { containerTotalNum: 2, textObject: [title], listObject: [list] }
  }

  private textLayout(content: string) {
    const body = new TextContainerProperty({
      xPosition: 0, yPosition: 0, width: W, height: H,
      borderWidth: 0, borderColor: 0, paddingLength: 8,
      containerID: 3, containerName: 'body',
      content: content.slice(0, 1000) || ' ',
      isEventCapture: 1,
    })
    return { containerTotalNum: 1, textObject: [body] }
  }

  /** 앱 시작 시 한 번만 호출 */
  async init(): Promise<boolean> {
    const res = await enqueue(() =>
      this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(this.homeLayout())),
    )
    this.created = res === 0
    if (!this.created) {
      // WebView가 다시 로드되면 시작 페이지가 이미 있어서 create가 실패할 수 있다 → rebuild로 복구
      console.warn('createStartUpPageContainer failed:', res, '→ trying rebuild')
      this.created = await enqueue(() =>
        this.bridge.rebuildPageContainer(new RebuildPageContainer(this.homeLayout())),
      ).catch(() => false)
    }
    if (this.created) this.page = 'home'
    return this.created
  }

  async showHome(): Promise<void> {
    if (!this.created) return
    await enqueue(() => this.bridge.rebuildPageContainer(new RebuildPageContainer(this.homeLayout())))
    this.page = 'home'
  }

  /** 전체 화면 텍스트. 이미 텍스트 화면이면 깜빡임 없는 업데이트를 쓴다 */
  async showText(content: string): Promise<void> {
    if (!this.created) return
    if (this.page === 'text') {
      const ok = await enqueue(() =>
        this.bridge.textContainerUpgrade(
          new TextContainerUpgrade({
            containerID: 3, containerName: 'body',
            content: content || ' ', contentOffset: 0, contentLength: 0,
          }),
        ),
      )
      if (ok) return
    }
    await enqueue(() => this.bridge.rebuildPageContainer(new RebuildPageContainer(this.textLayout(content))))
    this.page = 'text'
  }
}
