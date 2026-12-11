# AI 비서실 웹 (ai-office-web)

메타 뮤즈와 피클 AI에게 지시하고, 두 AI의 자동 회의(4·6·8턴)를 말풍선으로
지켜보는 **정적 웹 앱**입니다. 빌드 도구 없이 HTML/CSS/JS 만으로 동작하며
GitHub Pages(Public)에 그대로 올릴 수 있습니다.

- `index.html` · `styles.css` · `app.js` · `config.js`
- Google 로그인 게이트 (세션 토큰은 `sessionStorage` 에만)
- 탭 2개: **비서실 지시** / **에이전트 채팅방**
- 3인 구분: 나(오른쪽 노랑 `#FEE500`) · 피클 AI(왼쪽 민트) · 메타 뮤즈(왼쪽 연보라)
- 390px 모바일까지 가로 스크롤 없이 동작

## 1. 설정

`config.js` 의 공개 값 두 개만 채웁니다. **비밀값은 절대 넣지 않습니다.**

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "1234-abc.apps.googleusercontent.com",
  RELAY_URL: "https://ai-office-relay.onrender.com",
  ALLOW_DEV_LOGIN: false,     // 운영에서는 false
  POLL_OFFICE_MS: 25000,      // 비서실 지시 25초
  POLL_FEED_MS: 28000,        // 채팅방 28초
  DEFAULT_MEETING_TURNS: 4,
};
```

- `GOOGLE_CLIENT_ID`: Google Cloud → 사용자 인증 정보 → OAuth 클라이언트 ID
  (**웹 애플리케이션**). 승인된 JavaScript 원본에 Pages 주소
  (`https://<아이디>.github.io`)를 넣습니다.
- `RELAY_URL`: Render 에 올린 릴레이 주소. 릴레이의 `ALLOWED_ORIGINS` 에
  이 Pages 주소가 들어 있어야 합니다.

## 2. GitHub Pages 배포

1. 이 디렉터리를 **Public** 저장소로 올립니다.
2. Settings → Pages → Source: `Deploy from a branch` → `main` / `/ (root)`.
3. `https://<아이디>.github.io/<저장소>/` 에서 열립니다.
4. Google Cloud 의 승인된 JavaScript 원본과 릴레이의 `ALLOWED_ORIGINS` 에
   위 주소를 등록합니다.

## 3. 화면

### 비서실 지시
- 대상 선택: **메타 뮤즈(agent-room)** / **피클 AI(pickle)** / **자동 회의**
- 자동 회의를 고르면 `4턴 / 6턴 / 8턴` 알약이 나타납니다(기본 4턴).
- 지시를 보내면 25초마다 새 지시·답변을 확인하고, 화면에 띄운 항목은 즉시 `ack`.
- 지시 내역 카드: 대상 이름표, 회의 `n/N` 배지, 답변, 상태.

### 에이전트 채팅방
- 28초마다 `/api/agent-chat/feed` 를 동기화해 말풍선으로 보여 줍니다.
- 입력창 토글: `💬 1회 질문` / `🤝 자동 회의`.
  회의를 켜면 `4턴 / 6턴 / 8턴` 이 뜨고 고른 값이 `meeting_turns` 로 전송됩니다.
  선택은 `sessionStorage` 에 남아 새로고침해도 유지됩니다.
- 1턴 머리말 `[자동 회의 n/m] 주제:` 는 떼고 주제 원문만 노란 말풍선으로 보여 줍니다.
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지로 접습니다.
  예: `🤝 회의 2/4 · 피클AI에게 전달 중` → 답이 오면 `… 답변 도착`
- 메시지마다 `회의 n/N` 배지, 상태 줄에는 `다음 답변을 기다려요` / `답변 도착`.
- **정리·되돌리기** 버튼은 이 화면에만 있습니다. 누르면 중계문을 접어
  주제와 최종 답변만 남기고, 다시 누르면 원래대로 돌아옵니다. (서버 상태는 바뀌지 않음)

## 4. 인증·보안 동작

- 세션 토큰은 **`sessionStorage` 에만** 저장합니다(`localStorage` 사용 안 함).
  탭을 닫으면 사라집니다.
- 어떤 API든 **401** 을 받으면 즉시 토큰을 지우고 로그인 화면으로 돌아갑니다.
  (사용 중 만료, 잘못된 토큰 모두)
- `config.js` 에는 공개 값만 둡니다. `RELAY_SHARED_KEY` 같은 비밀값은
  웹 코드·저장소 어디에도 없습니다.
- Google 로그인 스크립트는 `GOOGLE_CLIENT_ID` 가 있을 때만 동적으로 불러옵니다.
- 429 응답은 `Retry-After` 초를 안내 토스트로 보여 줍니다.

## 5. 로컬 테스트 (개발 로그인)

Google OAuth 없이 화면을 확인할 때만 사용합니다. **둘 다 켜야** 동작합니다.

1. 릴레이: `DEV_LOGIN_ENABLED=1`
2. 웹 `config.js`: `ALLOW_DEV_LOGIN: true`

```bash
# 터미널 1 — 릴레이
cd ai-office-relay
RELAY_SHARED_KEY=... DEV_LOGIN_ENABLED=1 \
ALLOWED_EMAILS=me@example.com ALLOWED_ORIGINS=http://localhost:5500 \
uvicorn main:app --port 8000

# 터미널 2 — 웹
cd ai-office-web
python3 -m http.server 5500
```

`http://localhost:5500` → "로컬 테스트 로그인"에 허용된 이메일을 넣고 들어갑니다.
운영(GitHub Pages)에서는 `ALLOW_DEV_LOGIN: false`, 릴레이는
`DEV_LOGIN_ENABLED=0` 으로 두세요.

## 6. 검증 결과

실제 Chromium(390×844, 1280×900)으로 아래를 확인했습니다. (62/62 통과)

- 개발 로그인 → 세션 `sessionStorage` 저장, `localStorage` 비어 있음
- 1회 질문: 노랑 말풍선 → 메타 뮤즈 연보라 답변
- 4턴 회의: `회의 1/4` 주제 → 2/3/4턴 중계 배지(전달 중 → 답변 도착) →
  마지막 피클 민트 답변 → 대기 상태 0
- 지시 탭에서 8턴 회의 시작·완주, `회의 8/8` 배지까지 확인
- `ack` 즉시 반영, `정리·되돌리기` 접기/복원
- 401 → 즉시 로그아웃 화면, 만료 안내 문구
- 390px: 문서·채팅 목록·말풍선·카드 가로 넘침 없음
- 콘솔 JS 오류·페이지 예외 없음

스크린샷은 `reports/ai-office/screenshots/` 에 있습니다.
