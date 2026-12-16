# G2 Camera AI

Even Realities G2용 앱. 휴대폰 카메라로 사진을 찍으면 선택한 모드(또는 음성 질문)에 맞춰 LLM이 답하고, 그 답을 안경에 표시한다.

```
[안경] 모드 선택 ─▶ [휴대폰] 촬영 → 리사이즈(프리셋)
                         │
                         ├─(음성 질문 모드) 안경 마이크 녹음 → OpenRouter STT ─▶ 질문 텍스트
                         ▼
                   Azure OpenAI Responses API (gpt-6.2-astra, 사진 + 모드 프롬프트 + 질문)
                         │ 짧은 평문 답변
[안경] 결과 표시 (페이지 넘김) ◀┘
```

음성인식(STT)과 이미지 분석 LLM은 서로 다른 서비스를 쓴다. 둘 다 휴대폰 앱(WebView)에서 직접 호출한다.

| 용도 | 서비스 | 엔드포인트 | 인증 |
|---|---|---|---|
| 음성인식 | OpenRouter Speech-to-Text | `https://openrouter.ai/api/v1/audio/transcriptions` | `Authorization: Bearer` |
| 이미지 분석 | Azure OpenAI Responses API (v1) | `https://<리소스>.openai.azure.com/openai/v1/responses` | `api-key` 헤더, `model` = 배포 이름 |

## 구성

| 경로 | 설명 |
|---|---|
| `app/src/llm.ts` | `transcribe()` (OpenRouter STT), `analyzeImage()` (Azure Responses API) |
| `app/src/prompts.ts` | 모드별 시스템 프롬프트 |
| `app/src/modes.ts` | **모드 프리셋**과 **이미지 크기 프리셋** |
| `app/src/bridgecam.ts` | 카메라 브릿지 앱 클라이언트 (`/health`, `/frame`) |
| `bridge-android/` | 카메라 브릿지 Android 앱 (CameraX, Foreground Service, 로컬 HTTP 서버) |
| `app/src/livecam.ts` | 실시간 카메라 (getUserMedia 미리보기, 프레임 캡처, 실패 사유 진단) |
| `app/src/capture.ts` | 원본 사진 → 긴 변 축소 + JPEG 재압축 (목표 용량을 넘으면 품질을 단계적으로 낮춤) |
| `app/src/audio.ts` | 안경 마이크 PCM(16kHz) → WAV, 최대 12초 |
| `app/src/settings.ts` | 설정 (빌드 기본값 + SDK 로컬 저장소) |
| `app/src/glasses.ts` | 안경 UI, bridge 호출 직렬화 및 타임아웃 |
| `app/src/paginate.ts` | 안경 화면용 페이지 나누기 |

## 설정

```bash
cd app
cp .env.example .env.local   # URL과 모델 확인 (커밋하지 않음)
npm install
```

| 항목 | 위치 | 비고 |
|---|---|---|
| `VITE_VISION_URL`, `VITE_VISION_MODEL` | `.env.local` (빌드 값) | 설정 화면에서 바꿀 수 없음 |
| Azure OpenAI API 키 | 휴대폰 앱 [설정] | 빌드 결과물에 넣지 않음 |
| `VITE_STT_URL`, `VITE_STT_MODEL` | `.env.local` (빌드 값) | 설정 화면에서 바꿀 수 없음. 기본 모델 `qwen/qwen-audio-3.1-asr-flash` |
| OpenRouter API 키 | 휴대폰 앱 [설정] | 음성 질문 모드에서만 필요 |

`app.json`의 `network.whitelist`에는 아래 호스트가 들어 있다. Azure 리소스를 바꾸면 whitelist도 같이 바꿔야 한다.
- `https://openrouter.ai`
- `https://charles-agent-resource.openai.azure.com`
- `https://charles-agent-resource.services.ai.azure.com`

## 모드

| 모드 | 동작 | 자동 크기 |
|---|---|---|
| 이게 뭐야? (설명) | 대상을 식별하고 핵심 정보를 짧게 | 빠름 |
| 글자 읽기 | 사진 속 텍스트를 원문 그대로 | 고화질 |
| 번역하기 | 사진 속 텍스트를 답변 언어로 번역 | 고화질 |
| 알아서 판단 | 사진을 찍은 이유를 추론해서 가장 유용한 답 | 균형 |
| 음성으로 질문 | 촬영 → 안경 마이크로 질문 → STT → 사진과 함께 분석 | 균형 |

## 이미지 크기 프리셋 (업로드 시간 단축 목적)

| 프리셋 | 긴 변 | 목표 용량 | detail |
|---|---|---|---|
| 빠름 | 512px | ~50KB | low |
| 균형 | 768px | ~100KB | auto |
| 고화질 | 1024px | ~180KB | high |
| 자동 | 모드별 추천값 사용 | | |

12MP 원본(수 MB)을 보통 15~200KB로 줄인다. Responses API는 이미지를 base64 data URL로 받기 때문에 실제 전송량은 이보다 약 33% 많다.

## 촬영 방식

| 방식 | 동작 | 조건 |
|---|---|---|
| **카메라 브릿지 앱** (기본) | 휴대폰에서 실행 중인 `bridge-android` 앱이 후면 카메라 최신 프레임을 `127.0.0.1:8765`로 제공. 안경을 탭하면 즉시 캡처되고, 크기 프리셋도 브릿지가 적용 | 브릿지 앱 설치·시작, [설정]에 브릿지 토큰 입력 |
| 카메라 앱 | SDK `captureImageFromCamera()`로 휴대폰 카메라 앱을 열어 촬영 | 없음 (Fold 커버 화면에서는 실패) |
| 실시간 카메라 (WebView) | WebView `getUserMedia` 미리보기에서 캡처 | Even 앱이 WebView 카메라를 허용해야 함 (현재 `NotAllowedError`) |

브릿지 앱은 [bridge-android/README.md](bridge-android/README.md)를 참고한다.

## 실행

실시간 카메라는 HTTPS에서만 동작하므로 ngrok 터널로 테스트한다.

```bash
cd app
npm run dev:tunnel                          # 터미널 1: 개발 서버
npm run tunnel                              # 터미널 2: ngrok → https://xxxx.ngrok-free.app
npx evenhub qr --url https://xxxx.ngrok-free.app   # 터미널 3: QR 생성 → Even 앱으로 스캔
```

- ngrok을 처음 쓰면 `ngrok config add-authtoken <토큰>`이 필요하다.
- 무료 플랜은 처음 접속할 때 경고 페이지가 뜨는데, Visit Site를 누르면 된다.
- 카메라 앱 방식만 테스트할 때는 `npm run dev`와 `npx evenhub qr --url http://<내 IP>:5173`로도 충분하다.

시뮬레이터는 카메라와 앨범 API를 지원하지 않는다. 개발 서버에서는 `?demo=1`을 붙이면 가짜 카메라 영상(실시간 카메라용)과 4032×3024 테스트 이미지(카메라 앱 방식용)를 대신 쓴다.

```bash
npx evenhub-simulator "http://localhost:5173/?demo=1"
```

## 안경 조작

| 화면 | 탭 | 더블탭 | 스와이프 |
|---|---|---|---|
| 모드 목록 | 모드 실행 | 앱 종료 확인 | 목록 이동 |
| 녹음 중 | 녹음 완료 | 취소 | |
| 분석 중 | | 취소 | |
| 결과 | 처음으로 | 처음으로 | 페이지 이동 |

## 패키징

```bash
cd app && npm run build && npx evenhub pack app.json dist -o camera-ai.ehpk
```
