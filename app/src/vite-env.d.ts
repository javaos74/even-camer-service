/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STT_URL?: string
  readonly VITE_STT_MODEL?: string
  readonly VITE_STT_API_KEY?: string
  readonly VITE_VISION_URL?: string
  readonly VITE_VISION_MODEL?: string
  readonly VITE_VISION_API_KEY?: string
  readonly VITE_BRIDGE_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
