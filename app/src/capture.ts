// 이미지를 프리셋 크기로 줄이고 JPEG로 압축한다.
// - prepareImage(): 카메라 앱/앨범에서 받은 원본 사진(base64)
// - encodeScaled(): 실시간 카메라 프레임(<video>) 등 그릴 수 있는 모든 소스
import type { AppImageAsset } from '@evenrealities/even_hub_sdk'
import type { SizePreset } from './modes'

export interface PreparedImage {
  blob: Blob
  width: number
  height: number
  /** 원본 바이트 수 (실시간 프레임은 원본 파일이 없으므로 null) */
  originalBytes: number | null
  originalWidth: number
  originalHeight: number
  quality: number
}

const MIN_QUALITY = 0.45

function base64ToBlob(base64: string, mime: string): Blob {
  // "data:...;base64," 접두사가 붙어 오는 경우도 처리
  const clean = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64
  const bin = atob(clean)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime || 'image/jpeg' })
}

async function decode(blob: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  try {
    // EXIF 회전 정보를 반영해서 디코딩
    return await createImageBitmap(blob, { imageOrientation: 'from-image' })
  } catch {
    // 구형 WebView 대비: <img>는 기본적으로 EXIF 방향을 반영함
    const url = URL.createObjectURL(blob)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      return Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight })
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('JPEG 인코딩 실패'))), 'image/jpeg', quality),
  )
}

/** 소스를 긴 변 maxEdge 이하로 그리고, 목표 용량을 넘으면 품질을 단계적으로 낮춰 JPEG로 만든다 */
export async function encodeScaled(
  src: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  preset: SizePreset,
): Promise<Omit<PreparedImage, 'originalBytes'>> {
  if (!srcWidth || !srcHeight) throw new Error('이미지 크기를 알 수 없습니다')
  const scale = Math.min(1, preset.maxEdge / Math.max(srcWidth, srcHeight))
  const width = Math.max(1, Math.round(srcWidth * scale))
  const height = Math.max(1, Math.round(srcHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas를 사용할 수 없습니다')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, width, height)

  let quality = preset.quality
  let blob = await toJpeg(canvas, quality)
  while (blob.size > preset.maxBytes && quality > MIN_QUALITY) {
    quality = Math.max(MIN_QUALITY, quality - 0.1)
    blob = await toJpeg(canvas, quality)
  }
  return { blob, width, height, originalWidth: srcWidth, originalHeight: srcHeight, quality }
}

export async function prepareImage(asset: AppImageAsset, preset: SizePreset): Promise<PreparedImage> {
  const original = base64ToBlob(asset.base64, asset.mimeType)
  const src = await decode(original)
  try {
    // close() 후에는 width/height가 0이 되므로 그 전에 인코딩한다
    const out = await encodeScaled(src, src.width, src.height, preset)
    return { ...out, originalBytes: original.size }
  } finally {
    if ('close' in src && typeof src.close === 'function') src.close()
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`
  return `${(n / 1024 / 1024).toFixed(1)}MB`
}
