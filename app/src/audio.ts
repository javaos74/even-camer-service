// 안경 마이크 PCM(16kHz, s16le, mono)을 모아서 WAV로 만든다
const SAMPLE_RATE = 16_000
const BYTES_PER_SEC = SAMPLE_RATE * 2
export const MAX_RECORD_SEC = 12

export class PcmRecorder {
  private chunks: Uint8Array[] = []
  private bytes = 0
  active = false

  start(): void {
    this.chunks = []
    this.bytes = 0
    this.active = true
  }

  push(pcm: Uint8Array): void {
    if (!this.active) return
    const room = MAX_RECORD_SEC * BYTES_PER_SEC - this.bytes
    if (room <= 0) return
    const piece = pcm.byteLength > room ? pcm.slice(0, room) : pcm.slice()
    this.chunks.push(piece)
    this.bytes += piece.byteLength
  }

  get seconds(): number {
    return this.bytes / BYTES_PER_SEC
  }

  get full(): boolean {
    return this.bytes >= MAX_RECORD_SEC * BYTES_PER_SEC
  }

  /** 녹음을 끝내고 WAV Blob을 돌려준다. 받은 소리가 없으면 null */
  stop(): Blob | null {
    this.active = false
    if (this.bytes < BYTES_PER_SEC * 0.3) return null
    return pcmToWav(this.chunks, this.bytes)
  }
}

function pcmToWav(chunks: Uint8Array[], dataLen: number): Blob {
  const header = new ArrayBuffer(44)
  const v = new DataView(header)
  const str = (off: number, s: string) => [...s].forEach((c, i) => v.setUint8(off + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + dataLen, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true) // fmt chunk size
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, SAMPLE_RATE, true)
  v.setUint32(28, BYTES_PER_SEC, true)
  v.setUint16(32, 2, true) // block align
  v.setUint16(34, 16, true) // bits per sample
  str(36, 'data')
  v.setUint32(40, dataLen, true)
  return new Blob([header, ...(chunks as BlobPart[])], { type: 'audio/wav' })
}
