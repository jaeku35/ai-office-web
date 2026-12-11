/* ============================================================
   AI 비서실 웹 클라이언트
   - 세션 토큰은 sessionStorage 에만 보관한다.
   - API 가 401 을 주면 즉시 로그아웃 화면으로 돌아간다.
   - 3인 구분: 나(오른쪽 노랑) · 피클 AI(왼쪽 민트) · 메타 뮤즈(왼쪽 연보라)
   ============================================================ */
(() => {
  'use strict';

  const CFG = Object.assign(
    {
      GOOGLE_CLIENT_ID: '',
      RELAY_URL: '',
      ALLOW_DEV_LOGIN: false,
      POLL_OFFICE_MS: 25000,
      POLL_FEED_MS: 28000,
      DEFAULT_MEETING_TURNS: 4,
    },
    window.AI_OFFICE_CONFIG || {}
  );

  const TOKEN_KEY = 'ai-office.token';
  const EMAIL_KEY = 'ai-office.email';
  const TURNS_KEY = 'ai-office.meeting-turns';
  const MODE_KEY = 'ai-office.composer-mode';
  const ALLOWED_TURNS = [4, 6, 8];

  const state = {
    token: '',
    email: '',
    tab: 'office',
    officeTarget: 'agent-room',
    meetingTurns: 4,
    mode: 'single',
    feed: [],
    officeItems: [],
    concise: false,
    acked: new Set(),
    timers: { office: null, feed: null },
    started: false,
    syncAt: null,
    officeSyncAt: null,
    busy: false,
    toastTimer: null,
  };

  // ── 작은 도우미 ─────────────────────────────────────────────
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function formatTime(value) {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  function formatClock(date) {
    if (!date) return '';
    return date.toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  }

  function authorOf(item) {
    return item && item.source === 'pickle' ? 'pickle' : 'muse';
  }

  function authorName(item) {
    return authorOf(item) === 'pickle' ? '피클 AI' : '메타 뮤즈';
  }

  function shortName(item) {
    return authorOf(item) === 'pickle' ? '피클AI' : '뮤즈';
  }

  function cleanMessage(item) {
    let text = String(item.message || '');
    if (item.turn_index === 1) {
      // 1턴 머리말은 떼고 주제 원문만 보여 준다.
      text = text.replace(/^\[자동 회의 \d+\/\d+\]\s*(주제\s*[:：]\s*)?/, '');
    } else if (Number.isInteger(item.turn_index)) {
      // 2턴 이후 중계문은 배지로 접히므로, 카드에서는 머리말 줄만 뺀다.
      text = text.replace(/^\[자동 회의 \d+\/\d+\][^\n]*\n?/, '');
    }
    return text;
  }

  function meetingBadge(item) {
    if (!item.meeting_id || !item.turn_index) return null;
    return el('span', 'badge-meeting', `회의 ${item.turn_index}/${item.max_turns}`);
  }

  function sequenceText(turns) {
    const order = [];
    for (let index = 0; index < turns; index += 1) {
      order.push(index % 2 === 0 ? '뮤즈' : '피클');
    }
    return order.join(' → ');
  }

  // ── API ────────────────────────────────────────────────────
  class ApiError extends Error {
    constructor(status, body) {
      super(`api_error_${status}`);
      this.status = status;
      this.body = body || {};
    }
  }

  class UnauthorizedError extends ApiError {}

  function apiBase() {
    return String(CFG.RELAY_URL || '').replace(/\/+$/, '');
  }

  async function api(path, { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (state.token) headers.Authorization = `Bearer ${state.token}`;

    const response = await fetch(apiBase() + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });

    let data = {};
    try {
      data = await response.json();
    } catch (error) {
      data = {};
    }

    if (response.status === 401) {
      handleUnauthorized();
      throw new UnauthorizedError(401, data);
    }
    if (!response.ok) {
      throw new ApiError(response.status, data);
    }
    return data;
  }

  async function postLogin(path, body) {
    const response = await fetch(apiBase() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    let data = {};
    try {
      data = await response.json();
    } catch (error) {
      data = {};
    }
    return { response, data };
  }

  // ── 화면 전환 ──────────────────────────────────────────────
  function showLogin(message) {
    stopPolling();
    state.started = false;
    $('#app-screen').hidden = true;
    $('#login-screen').hidden = false;
    setLoginMessage(message || '');
  }

  function setLoginMessage(message) {
    $('#login-message').textContent = message || '';
  }

  function enterApp() {
    $('#login-screen').hidden = true;
    $('#app-screen').hidden = false;
    $('#me-email').textContent = state.email;
    state.started = true;
    setLoginMessage('');
    switchTab(state.tab);
  }

  function handleUnauthorized() {
    if (!state.started) return;
    logout('세션이 만료됐어요. 다시 로그인해 주세요.');
  }

  function logout(message) {
    stopPolling();
    state.started = false;
    state.token = '';
    state.email = '';
    state.feed = [];
    state.officeItems = [];
    state.acked.clear();
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(EMAIL_KEY);
    } catch (error) {
      /* 저장소를 못 쓰는 브라우저도 동작은 계속한다 */
    }
    $('#chat-list').replaceChildren();
    $('#office-list').replaceChildren();
    showLogin(message || '');
  }

  function toast(message) {
    const node = $('#toast');
    node.textContent = message;
    node.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      node.hidden = true;
    }, 2800);
  }

  function handleError(error) {
    if (error instanceof UnauthorizedError) return;
    if (error instanceof ApiError) {
      if (error.status === 429) {
        const retry = error.body && error.body.retry_after ? error.body.retry_after : 60;
        toast(`요청이 너무 많아요. ${retry}초 후 다시 시도해 주세요.`);
        return;
      }
      if (error.status === 403) {
        toast('이 계정은 허용되지 않았어요.');
        return;
      }
      toast(`요청을 처리하지 못했어요. (${error.status})`);
      return;
    }
    toast('릴레이에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }

  // ── 탭 ─────────────────────────────────────────────────────
  function switchTab(tab) {
    state.tab = tab;
    const isOffice = tab === 'office';
    $('#tab-office').classList.toggle('is-active', isOffice);
    $('#tab-chat').classList.toggle('is-active', !isOffice);
    $('#tab-office').setAttribute('aria-selected', String(isOffice));
    $('#tab-chat').setAttribute('aria-selected', String(!isOffice));
    $('#pane-office').hidden = !isOffice;
    $('#pane-chat').hidden = isOffice;

    stopPolling();
    if (!state.started) return;

    if (isOffice) {
      refreshOffice();
      state.timers.office = setInterval(() => {
        if (!document.hidden) refreshOffice();
      }, CFG.POLL_OFFICE_MS);
    } else {
      refreshFeed({ scroll: true });
      state.timers.feed = setInterval(() => {
        if (!document.hidden) refreshFeed();
      }, CFG.POLL_FEED_MS);
    }
  }

  function stopPolling() {
    if (state.timers.office) clearInterval(state.timers.office);
    if (state.timers.feed) clearInterval(state.timers.feed);
    state.timers.office = null;
    state.timers.feed = null;
  }

  // ── 비서실 지시 ────────────────────────────────────────────
  function setOfficeTarget(target) {
    if (!['agent-room', 'pickle', 'meeting'].includes(target)) return;
    state.officeTarget = target;
    $$('#target-picker .target-chip').forEach((chip) => {
      chip.classList.toggle('is-active', chip.dataset.target === target);
    });
    syncOfficeUI();
    if (state.started && state.tab === 'office') refreshOffice();
  }

  function syncOfficeUI() {
    const meeting = state.officeTarget === 'meeting';
    $('#office-turns').hidden = !meeting;
    $$('#office-turn-pills .pill').forEach((pill) => {
      pill.classList.toggle('is-active', Number(pill.dataset.turns) === state.meetingTurns);
    });

    const input = $('#office-input');
    const hint = $('#office-hint');
    if (meeting) {
      input.placeholder = `${state.meetingTurns}턴 회의 주제를 적어 주세요`;
      hint.textContent = `${state.meetingTurns}턴 회의를 시작해요. ${sequenceText(state.meetingTurns)} 순서로 이어져요.`;
    } else if (state.officeTarget === 'pickle') {
      input.placeholder = '피클 AI에게 바로 지시할 내용을 적어 주세요';
      hint.textContent = '피클 AI가 바로 답해요. 답변은 채팅방에도 쌓여요.';
    } else {
      input.placeholder = '메타 뮤즈에게 한 번 물어보세요';
      hint.textContent = '메타 뮤즈가 바로 답해요. 답변은 채팅방에도 쌓여요.';
    }
  }

  async function refreshOffice() {
    if (state.tab !== 'office') return;
    const target = state.officeTarget;
    try {
      let items = [];
      if (target === 'meeting') {
        const data = await api('/api/agent-chat/feed?limit=200');
        items = (data.items || []).filter((item) => Boolean(item.meeting_id));
      } else {
        const [pending, replies] = await Promise.all([
          api(`/api/muse-chat/pending?source=${encodeURIComponent(target)}&limit=50`),
          api(`/api/muse-chat/replies?source=${encodeURIComponent(target)}&limit=50`),
        ]);
        const merged = new Map();
        [...(pending.items || []), ...(replies.items || [])].forEach((item) => {
          merged.set(item.id, item);
        });
        items = Array.from(merged.values()).sort((a, b) =>
          String(a.created_at).localeCompare(String(b.created_at))
        );
      }
      state.officeItems = items.sort((a, b) =>
        String(b.created_at).localeCompare(String(a.created_at))
      );
      state.officeSyncAt = new Date();
      const shown = renderOffice();
      $('#office-status').textContent = `${formatClock(
        state.officeSyncAt
      )} 확인 · ${Math.round(CFG.POLL_OFFICE_MS / 1000)}초마다 자동 확인`;
      await ackItems(shown);
    } catch (error) {
      handleError(error);
      $('#office-status').textContent = '새 지시를 확인하지 못했어요.';
    }
  }

  function renderOffice() {
    const list = $('#office-list');
    list.replaceChildren();

    const items = state.officeItems;

    if (!items.length) {
      list.appendChild(
        emptyState('🗂', '아직 지시가 없어요. 위에서 대상을 고르고 첫 지시를 보내 보세요.')
      );
      return [];
    }

    const shown = items.slice(0, 20);
    shown.forEach((item) => {
      const card = el('article', 'office-card');
      card.dataset.id = item.id;

      const head = el('div', 'oc-head');
      const tag = el(
        'span',
        `source-tag ${authorOf(item) === 'pickle' ? 'is-pickle' : 'is-muse'}`,
        authorName(item)
      );
      head.appendChild(tag);
      const badge = meetingBadge(item);
      if (badge) head.appendChild(badge);
      head.appendChild(el('span', '', formatTime(item.created_at)));
      card.appendChild(head);

      card.appendChild(el('p', 'oc-message', cleanMessage(item)));

      const reply = el('div', 'oc-reply');
      if (item.reply) {
        reply.classList.add(authorOf(item) === 'pickle' ? 'is-pickle' : 'is-muse');
        reply.textContent = item.reply;
      } else {
        reply.classList.add('is-waiting');
        reply.textContent = `아직 답변이 없어요 · ${authorName(item)}가 답할 차례예요`;
      }
      card.appendChild(reply);

      const foot = el('div', 'oc-foot');
      foot.appendChild(
        el('span', '', item.status === 'pending' ? '다음 답변을 기다려요' : '답변 도착')
      );
      if (item.meeting_id && item.turn_index) {
        foot.appendChild(el('span', '', `턴 ${item.turn_index}/${item.max_turns}`));
      }
      card.appendChild(foot);

      list.appendChild(card);
    });

    return shown;
  }

  async function sendOffice() {
    if (state.busy) return;
    const input = $('#office-input');
    const text = input.value.trim();
    if (!text) {
      toast('보낼 내용을 적어 주세요.');
      input.focus();
      return;
    }

    const payload = { message: text };
    if (state.officeTarget === 'meeting') payload.meeting_turns = state.meetingTurns;
    else payload.source = state.officeTarget;

    state.busy = true;
    $('#office-send').disabled = true;
    try {
      await api('/api/muse-chat/send', { method: 'POST', body: payload });
      input.value = '';
      toast(
        state.officeTarget === 'meeting'
          ? `${state.meetingTurns}턴 회의를 시작했어요.`
          : `${state.officeTarget === 'pickle' ? '피클 AI' : '메타 뮤즈'}에게 보냈어요.`
      );
      await refreshOffice();
    } catch (error) {
      handleError(error);
    } finally {
      state.busy = false;
      $('#office-send').disabled = false;
    }
  }

  // ── 채팅방 ─────────────────────────────────────────────────
  function visibleItems(items) {
    if (!state.concise) return items;
    const lastTurn = new Map();
    items.forEach((item) => {
      if (!item.meeting_id || !Number.isInteger(item.turn_index)) return;
      const current = lastTurn.get(item.meeting_id) || 0;
      if (item.turn_index > current) lastTurn.set(item.meeting_id, item.turn_index);
    });
    return items.filter((item) => {
      if (!item.meeting_id) return true;
      if (item.turn_index === 1) return true;
      return item.turn_index === lastTurn.get(item.meeting_id) && item.status === 'done';
    });
  }

  function renderTurn(item) {
    const turn = el('div', 'turn');
    const meeting = Boolean(item.meeting_id);
    const isRelayTurn = meeting && Number.isInteger(item.turn_index) && item.turn_index >= 2;

    if (isRelayTurn) {
      if (!state.concise) {
        const badge = el(
          'div',
          `relay-badge${item.status === 'done' ? ' is-done' : ''}`,
          `🤝 회의 ${item.turn_index}/${item.max_turns} · ${shortName(item)}에게 ${
            item.status === 'done' ? '답변 도착' : '전달 중'
          }`
        );
        turn.appendChild(badge);
      }
    } else {
      const wrap = el('div', 'msg-me');
      wrap.appendChild(el('div', 'bubble-me', cleanMessage(item)));

      const meta = el('div', 'meta');
      const badge = meetingBadge(item);
      if (badge) meta.appendChild(badge);
      meta.appendChild(el('span', '', formatTime(item.created_at)));
      wrap.appendChild(meta);

      turn.appendChild(wrap);
    }

    if (item.reply) {
      const row = el('div', 'msg-ai');
      const author = authorOf(item);
      row.appendChild(
        el('div', `avatar ${author === 'pickle' ? 'avatar-pickle' : 'avatar-muse'}`, author === 'pickle' ? '피' : '뮤')
      );

      const stack = el('div', 'ai-stack');
      stack.appendChild(el('div', 'ai-name', authorName(item)));
      stack.appendChild(el('div', `bubble-ai${author === 'muse' ? ' is-muse' : ''}`, item.reply));

      const meta = el('div', 'meta');
      const badge = meetingBadge(item);
      if (badge) meta.appendChild(badge);
      meta.appendChild(el('span', '', formatTime(item.replied_at)));
      stack.appendChild(meta);

      row.appendChild(stack);
      turn.appendChild(row);
    }

    const pending = item.status === 'pending';
    const alignment = isRelayTurn ? ' is-relay' : item.reply ? '' : ' is-me';
    const status = el(
      'div',
      `turn-status${alignment}${pending ? ' is-pending' : ''}`,
      pending ? `다음 답변을 기다려요 · ${authorName(item)}` : '답변 도착'
    );
    turn.appendChild(status);

    return turn;
  }

  function emptyState(emoji, text) {
    const box = el('div', 'empty');
    box.appendChild(el('span', 'empty-emoji', emoji));
    box.appendChild(document.createTextNode(text));
    return box;
  }

  function renderChat({ scroll = false } = {}) {
    const list = $('#chat-list');
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 140;
    list.replaceChildren();

    if (!state.feed.length) {
      list.appendChild(emptyState('💬', '아직 대화가 없어요. 아래에서 첫 질문을 보내 보세요.'));
    } else {
      visibleItems(state.feed).forEach((item) => list.appendChild(renderTurn(item)));
    }

    if (scroll || nearBottom) list.scrollTop = list.scrollHeight;
    updateChatStatus();
  }

  function updateChatStatus() {
    const pending = state.feed.filter((item) => item.status === 'pending');
    const parts = [];

    if (!state.feed.length) {
      parts.push('대화를 불러오는 중이에요');
    } else if (pending.length) {
      const active = pending[0];
      parts.push(
        active.meeting_id
          ? `다음 답변을 기다려요 · 회의 ${active.turn_index}/${active.max_turns}`
          : '다음 답변을 기다려요'
      );
    } else {
      parts.push('모든 답변이 도착했어요');
    }
    if (state.concise) parts.push('간단 보기');
    if (state.syncAt) parts.push(`${formatClock(state.syncAt)} 동기화`);
    $('#chat-status').textContent = parts.join(' · ');
  }

  async function refreshFeed({ scroll = false } = {}) {
    try {
      const data = await api('/api/agent-chat/feed?limit=200');
      state.feed = Array.isArray(data.items) ? data.items : [];
      state.syncAt = new Date();
      renderChat({ scroll });
      await ackItems(state.feed);
    } catch (error) {
      handleError(error);
    }
  }

  async function sendChat() {
    if (state.busy) return;
    const input = $('#chat-input');
    const text = input.value.trim();
    if (!text) {
      toast('보낼 내용을 적어 주세요.');
      input.focus();
      return;
    }

    const payload = { message: text };
    if (state.mode === 'meeting') payload.meeting_turns = state.meetingTurns;
    else payload.source = 'web';

    state.busy = true;
    $('#chat-send').disabled = true;
    try {
      await api('/api/muse-chat/send', { method: 'POST', body: payload });
      input.value = '';
      input.style.height = '';
      toast(
        state.mode === 'meeting'
          ? `${state.meetingTurns}턴 회의를 시작했어요.`
          : '보냈어요. 메타 뮤즈가 답할 차례예요.'
      );
      await refreshFeed({ scroll: true });
    } catch (error) {
      handleError(error);
    } finally {
      state.busy = false;
      $('#chat-send').disabled = false;
    }
  }

  function setMode(mode) {
    if (!['single', 'meeting'].includes(mode)) return;
    state.mode = mode;
    try {
      sessionStorage.setItem(MODE_KEY, mode);
    } catch (error) {
      /* ignore */
    }
    $$('.mode-btn').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.mode === mode);
    });
    syncComposerUI();
  }

  function syncComposerUI() {
    const meeting = state.mode === 'meeting';
    $('#chat-turns').hidden = !meeting;
    $$('#chat-turns .pill').forEach((pill) => {
      pill.classList.toggle('is-active', Number(pill.dataset.turns) === state.meetingTurns);
    });

    const input = $('#chat-input');
    const hint = $('#chat-hint');
    if (meeting) {
      input.placeholder = `${state.meetingTurns}턴 회의 주제를 적어 주세요`;
      hint.textContent = `${state.meetingTurns}턴 회의: ${sequenceText(
        state.meetingTurns
      )} 순서로 이어지고, 마지막 답변이 도착하면 끝나요.`;
    } else {
      input.placeholder = '메타 뮤즈에게 한 번 물어보세요';
      hint.textContent = '1회 질문은 메타 뮤즈가 답해요.';
    }
  }

  function setMeetingTurns(turns) {
    const value = Number(turns);
    if (!ALLOWED_TURNS.includes(value)) return;
    state.meetingTurns = value;
    try {
      sessionStorage.setItem(TURNS_KEY, String(value));
    } catch (error) {
      /* ignore */
    }
    syncOfficeUI();
    syncComposerUI();
  }

  function toggleConcise() {
    state.concise = !state.concise;
    const button = $('#tidy-btn');
    button.setAttribute('aria-pressed', String(state.concise));
    button.title = state.concise
      ? '중계문을 접은 간단 보기입니다. 다시 누르면 원래대로 돌아갑니다.'
      : '중계문을 접어 주제와 최종 답변만 봅니다';
    renderChat({ scroll: false });
    toast(state.concise ? '간단 보기로 정리했어요.' : '원래대로 되돌렸어요.');
  }

  // ── 확인(ack) ─────────────────────────────────────────────
  async function ackItems(items) {
    const ids = items
      .filter((item) => item && item.id && !item.acked && !state.acked.has(item.id))
      .map((item) => item.id);
    if (!ids.length) return;

    ids.forEach((id) => state.acked.add(id));
    try {
      await api('/api/muse-chat/ack', { method: 'POST', body: { ids } });
      items.forEach((item) => {
        if (ids.includes(item.id)) item.acked = true;
      });
    } catch (error) {
      ids.forEach((id) => state.acked.delete(id));
      if (error instanceof UnauthorizedError) return;
      /* 확인 실패는 조용히 넘긴다 (다음 폴링에서 다시 시도) */
    }
  }

  // ── 로그인 ─────────────────────────────────────────────────
  function loadGoogleScript() {
    return new Promise((resolve) => {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        resolve(true);
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      const timer = setTimeout(() => resolve(false), 8000);
      script.onload = () => {
        clearTimeout(timer);
        resolve(true);
      };
      script.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      document.head.appendChild(script);
    });
  }

  async function setupGoogle() {
    if (!CFG.GOOGLE_CLIENT_ID) return;
    const loaded = await loadGoogleScript();
    if (!loaded) {
      setLoginMessage('Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인해 주세요.');
      return;
    }
    try {
      window.google.accounts.id.initialize({
        client_id: CFG.GOOGLE_CLIENT_ID,
        callback: handleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
        ux_mode: 'popup',
      });
      window.google.accounts.id.renderButton($('#google-slot'), {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'pill',
        logo_alignment: 'left',
        locale: 'ko',
        width: 300,
      });
    } catch (error) {
      setLoginMessage('Google 로그인을 초기화하지 못했어요.');
    }
  }

  async function handleCredential(response) {
    if (!response || !response.credential) {
      setLoginMessage('Google 로그인을 완료하지 못했어요.');
      return;
    }
    setLoginMessage('');
    try {
      const { response: http, data } = await postLogin('/api/auth/google', {
        credential: response.credential,
      });
      if (http.status === 403) {
        setLoginMessage('이 Google 계정은 비서실에 허용되지 않았어요.');
        return;
      }
      if (!http.ok || !data.token) {
        setLoginMessage('로그인에 실패했어요. 다시 시도해 주세요.');
        return;
      }
      completeLogin(data);
    } catch (error) {
      setLoginMessage('릴레이에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
  }

  function completeLogin(data) {
    state.token = data.token;
    state.email = data.email || '';
    try {
      sessionStorage.setItem(TOKEN_KEY, state.token);
      sessionStorage.setItem(EMAIL_KEY, state.email);
    } catch (error) {
      /* 저장소가 막혀도 현재 탭에서는 동작한다 */
    }
    enterApp();
  }

  function showDevLogin() {
    $('#dev-login').hidden = false;
  }

  async function devLogin() {
    const input = $('#dev-email');
    const email = input.value.trim();
    if (!email) {
      setLoginMessage('이메일을 적어 주세요.');
      input.focus();
      return;
    }
    setLoginMessage('');
    try {
      const { response, data } = await postLogin('/api/auth/dev', { email });
      if (response.status === 404) {
        setLoginMessage('릴레이에서 개발 로그인이 꺼져 있어요. (DEV_LOGIN_ENABLED=0)');
        return;
      }
      if (response.status === 403) {
        setLoginMessage('이 이메일은 ALLOWED_EMAILS 에 없어요.');
        return;
      }
      if (!response.ok || !data.token) {
        setLoginMessage('개발 로그인에 실패했어요.');
        return;
      }
      completeLogin(data);
    } catch (error) {
      setLoginMessage('릴레이에 연결하지 못했어요.');
    }
  }

  // ── 이벤트 연결 ────────────────────────────────────────────
  function bindEvents() {
    $$('.tab').forEach((tab) => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    $$('#target-picker .target-chip').forEach((chip) => {
      chip.addEventListener('click', () => setOfficeTarget(chip.dataset.target));
    });

    $$('[data-role="turn-pills"]').forEach((group) => {
      group.addEventListener('click', (event) => {
        const pill = event.target.closest('.pill');
        if (pill) setMeetingTurns(pill.dataset.turns);
      });
    });

    $$('.mode-btn').forEach((button) => {
      button.addEventListener('click', () => setMode(button.dataset.mode));
    });

    $('#office-send').addEventListener('click', sendOffice);
    $('#office-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        sendOffice();
      }
    });

    $('#chat-form').addEventListener('submit', (event) => {
      event.preventDefault();
      sendChat();
    });
    $('#chat-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendChat();
      }
    });
    $('#chat-input').addEventListener('input', (event) => {
      const node = event.target;
      node.style.height = 'auto';
      node.style.height = `${Math.min(120, node.scrollHeight)}px`;
    });

    $('#tidy-btn').addEventListener('click', toggleConcise);
    $('#logout-btn').addEventListener('click', () => logout('로그아웃했어요.'));
    $('#dev-login-btn').addEventListener('click', devLogin);
    $('#dev-email').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        devLogin();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !state.started) return;
      if (state.tab === 'office') refreshOffice();
      else refreshFeed();
    });
  }

  // ── 시작 ───────────────────────────────────────────────────
  async function init() {
    const storedTurns = Number(sessionStorage.getItem(TURNS_KEY));
    state.meetingTurns = ALLOWED_TURNS.includes(storedTurns)
      ? storedTurns
      : ALLOWED_TURNS.includes(Number(CFG.DEFAULT_MEETING_TURNS))
      ? Number(CFG.DEFAULT_MEETING_TURNS)
      : 4;

    const storedMode = sessionStorage.getItem(MODE_KEY);
    state.mode = storedMode === 'meeting' ? 'meeting' : 'single';

    bindEvents();
    $$('.mode-btn').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.mode === state.mode);
    });
    syncComposerUI();
    syncOfficeUI();
    setMeetingTurns(state.meetingTurns);

    if (!CFG.RELAY_URL) {
      showLogin('config.js 의 RELAY_URL 을 먼저 채워 주세요.');
      return;
    }
    if (!CFG.GOOGLE_CLIENT_ID && !CFG.ALLOW_DEV_LOGIN) {
      showLogin('config.js 의 GOOGLE_CLIENT_ID 를 먼저 채워 주세요.');
      return;
    }

    if (CFG.ALLOW_DEV_LOGIN) showDevLogin();
    void setupGoogle();

    const token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) {
      showLogin('');
      return;
    }

    state.token = token;
    state.email = sessionStorage.getItem(EMAIL_KEY) || '';
    try {
      const me = await api('/api/auth/me');
      state.email = me.email || state.email;
      enterApp();
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        state.token = '';
        state.email = '';
        try {
          sessionStorage.removeItem(TOKEN_KEY);
          sessionStorage.removeItem(EMAIL_KEY);
        } catch (storageError) {
          /* ignore */
        }
        showLogin('세션이 만료됐어요. 다시 로그인해 주세요.');
        return;
      }
      showLogin('릴레이에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
  }

  function boot() {
    init().catch(() => {
      showLogin('화면을 준비하지 못했어요. 새로고침해 주세요.');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
