# GA SPEAK AI — Azure Speech 프록시 (Cloudflare Workers)

GA SPEAK AI 웹앱의 **Azure AI Speech 발음 평가/듀얼 비교/TTS** 기능을 여러 사람에게 공개 배포할 때 쓰는 작은 프록시 서버입니다.

- 앱(`index.html`)은 Azure 키를 브라우저 `localStorage`에만 저장합니다. 공개된 웹페이지에 키를 직접 넣으면 누구나 볼 수 있으므로, **공개 배포용으로는 이 Worker를 두고 앱의 `⚙️ 엔진 설정 → 프록시 URL`에 Worker 주소만 넣는 방식**을 권장합니다.
- 키는 Cloudflare의 Secret 환경 변수(`AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`)에만 있고, 코드·GitHub에는 들어가지 않습니다.

## 엔드포인트

| 경로 | 요청(JSON) | 응답 |
|---|---|---|
| `POST /assess` | `{ "audio": "<Base64 16kHz 16-bit mono WAV>", "referenceText": "A table for two, please.", "language": "en-US", "format": "detailed", "prosody": false }` | Azure Pronunciation Assessment 원본 JSON (점수·단어·음소) |
| `POST /tts` | `{ "text": "A table for two, please.", "voice": "en-US-JennyNeural", "rate": 1.0 }` | `audio/mpeg` (Azure Neural TTS 음성) |

모든 응답에 CORS(`Access-Control-Allow-Origin: *`)가 포함되어 브라우저에서 바로 호출할 수 있습니다.

## 배포 방법 (3단계)

```bash
# 0) 준비: Node.js 설치 후, 이 worker 폴더에서
cd worker

# 1) Cloudflare 로그인 후 배포 (wrangler.toml 사용)
npx wrangler login
npx wrangler deploy

# 2) Azure 키와 리전을 Secret으로 등록 (코드에 쓰지 않음)
npx wrangler secret put AZURE_SPEECH_KEY       # Azure 포털 → Speech 리소스 → Keys and Endpoint → KEY 1
npx wrangler secret put AZURE_SPEECH_REGION    # 예: koreacentral
```

배포가 끝나면 `https://ga-speak-proxy.<본인-서브도메인>.workers.dev` 주소가 나옵니다.

## 앱에 연결하기

1. GA SPEAK AI에서 `⚙️ 엔진 설정` 열기
2. **프록시 URL** 칸에 위 Worker 주소 입력 (예: `https://ga-speak-proxy.abc.workers.dev` — `/assess`는 앱이 자동으로 붙입니다)
3. **Azure Speech 구독 키** 칸은 비워 두기
4. `🔌 Azure 연결 확인` → `✅ 연결 성공` 확인 후 `💾 저장`
5. 홈 화면의 엔진 칩에서 `☁️ Azure AI` 또는 `⚖️ 듀얼 비교` 선택

## Azure 무료(F0) 키 발급 요약

1. `portal.azure.com` 로그인 → **Azure AI services**(또는 Speech service) 리소스 만들기
2. 가격 책정 계층을 **Free F0**(월 무료 사용량 제공)로 선택, 리전은 `koreacentral` 등으로 지정
3. 리소스의 **Keys and Endpoint**에서 키 1과 위치(Region)를 복사 → `.dev`에서는 `wrangler secret put`, 로컬 테스트에서는 앱 설정에 입력

> Prosody(억양) 점수는 F0 무료 등급에서 제한/과금될 수 있어 앱에서는 기본 꺼짐입니다. 필요할 때만 켜세요.

## 보안 메모

- `Access-Control-Allow-Origin: *` 이므로 URL을 아는 사람은 누구나 이 Worker를 통해 Azure 무료 한도를 쓸 수 있습니다. 불특정 다수에게 공개할 때는 `CORS`의 origin을 본인 도메인(예: GitHub Pages 주소)으로 좁히거나, 간단한 토큰 검사(`env.PROXY_TOKEN`)를 추가하는 것을 권장합니다.
- Azure 키를 절대 이 파일이나 `index.html`에 직접 적지 마세요.
- 오디오는 Azure로 전달만 되고 Worker는 저장하지 않습니다.
