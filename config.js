/* AI 비서실 — 공개 설정. 비밀값은 절대 넣지 않습니다.
 *
 * GOOGLE_CLIENT_ID : Google OAuth "웹 애플리케이션" 클라이언트 ID (공개 값)
 * RELAY_URL        : Render 에 올린 ai-office-relay 주소 (예: https://ai-office-relay.onrender.com)
 *
 * 아래 두 값은 공개되어도 안전한 값입니다. RELAY_SHARED_KEY 같은 비밀값은
 * 이 파일에도, 저장소 어디에도 넣지 마세요. 웹은 세션 토큰만 씁니다.
 */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "",
  RELAY_URL: "",

  // 로컬 테스트 전용. 릴레이의 DEV_LOGIN_ENABLED=1 과 함께일 때만 동작합니다.
  // 운영(GitHub Pages)에서는 반드시 false.
  ALLOW_DEV_LOGIN: false,

  // 폴링 주기 (ms). 비서실 지시 25초, 채팅방 28초.
  POLL_OFFICE_MS: 25000,
  POLL_FEED_MS: 28000,

  // 자동 회의 기본 턴 수 (4 / 6 / 8)
  DEFAULT_MEETING_TURNS: 4,
};
