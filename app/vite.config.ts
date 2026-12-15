import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig } from 'vite'

// 실시간 카메라(getUserMedia)는 HTTPS에서만 동작한다.
//   npm run dev:tunnel  → ngrok 정식 인증서 HTTPS (권장, 다른 터미널에서 `npm run tunnel`)
//   npm run dev:https   → 자체 서명 인증서 HTTPS (WebView가 인증서를 거부할 수 있음)
const https = !!process.env.HTTPS
const tunnel = !!process.env.TUNNEL

export default defineConfig({
  plugins: https ? [basicSsl()] : [],
  server: {
    host: true,
    allowedHosts: ['.ngrok-free.app', '.ngrok-free.dev', '.ngrok.app', '.ngrok.io'],
    // ngrok(443)으로 접속할 때 HMR 웹소켓도 443으로
    hmr: tunnel ? { clientPort: 443 } : undefined,
  },
  // top-level await in main.ts needs an ES2022 target
  build: { target: 'es2022' },
  esbuild: { target: 'es2022' },
})
