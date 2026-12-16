# G2 Camera Bridge (Android)

Even 앱 WebView는 카메라(`getUserMedia`)를 막고, 카메라 앱 촬영(`captureImageFromCamera`)은 느리고 Fold 커버 화면에서 실패한다.
이 앱은 후면 카메라를 직접 잡고 최신 프레임을 휴대폰 안의 HTTP 서버로 제공한다.
Camera AI 앱(Even)은 안경을 탭하는 순간 이 서버에서 프레임을 받아 간다.

```
[후면 카메라] → CameraX ImageAnalysis (1280×960, 약 5fps, 최신 1장 보관)
      → Foreground Service (type=camera)
      → HTTP 127.0.0.1:8765  ← Camera AI(WebView) fetch
```

## API

| 요청 | 설명 |
|---|---|
| `GET /health` | `{ ok, version, camera, width, height, frameAgeMs }` (토큰 불필요) |
| `GET /frame?maxEdge=1024&q=75&maxBytes=180000` | 최신 프레임을 긴 변 `maxEdge`(최대 1280) 이하로 줄인 JPEG. `maxBytes`를 넘으면 품질을 낮춤. 헤더 `x-bridge-token` 필요 |

- 응답 헤더: `X-Frame-Width/Height`, `X-Frame-Quality`, `X-Source-Width/Height`, `X-Frame-Age-Ms`
- CORS와 Private Network Access(`Access-Control-Allow-Private-Network`)를 처리한다.
- `127.0.0.1`에만 바인딩한다. 같은 휴대폰의 다른 앱이 접근할 수 있으므로 토큰으로 막는다.

## 빌드 / 설치

```bash
cd bridge-android
export JAVA_HOME=$(/usr/libexec/java_home -v 21)
./gradlew assembleDebug
# 휴대폰 USB 디버깅을 켜고 연결한 뒤
~/Library/Android/sdk/platform-tools/adb install -r app/build/outputs/apk/debug/app-debug.apk
```

USB 없이 설치하려면 `app-debug.apk`를 휴대폰으로 옮겨서 열면 된다. 이때 "알 수 없는 앱 설치"를 허용해야 한다.

## 사용

1. 브릿지 앱을 열고 **시작**을 누른다. 카메라와 알림 권한을 허용하면 상단 알림에 "G2 카메라 브릿지 실행 중"이 뜬다.
2. 화면에 표시된 **토큰**을 Camera AI 앱 [설정] → 브릿지 토큰에 입력하고 저장한다.
3. Camera AI 앱의 "카메라 브릿지" 상태가 "연결됨 · 카메라 1280×960"이면 준비가 끝난 것이다.
4. 휴대폰 후면 카메라를 대상에 겨누고 안경에서 모드를 고른다.

## 주의

- 시작은 브릿지 앱 화면에서 해야 한다 (Android 14 이상의 Foreground Service 정책). 시작한 뒤에는 다른 앱으로 가도 계속 동작한다.
- Samsung 기기는 배터리 최적화로 서비스가 정리될 수 있다. 설정에서 이 앱을 **제한 없음**으로 둔다.
- 실행 중에는 다른 앱이 카메라를 쓸 수 없다. 다 쓰면 알림의 **정지**를 누른다.
- 카메라를 계속 켜 두므로 배터리 소모와 발열이 있다.
