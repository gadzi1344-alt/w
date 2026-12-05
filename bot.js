// Telegram-бот на long polling (вебхук и отдельный процесс не нужны).
// На /start и любое сообщение отвечает кнопкой «Открыть Wave».
// Администратор может отправить /stats: бот покажет статистику с анимацией.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const BARS = '▁▂▃▄▅▆▇█';

const fmtHm = (sec) => `${Math.floor(sec / 3600)} ч ${Math.floor((sec % 3600) / 60)} мин`;

// k — доля от 0 до 1: на промежуточных кадрах анимации числа «набегают» и столбики растут
export function formatStats(s, k = 1) {
  const n = (v) => Math.round(v * k);
  const max = Math.max(1, ...s.daily.map((d) => d.n));
  const spark = s.daily.slice(-14).map((d) => {
    const v = Math.round(d.n * k);
    return v ? BARS[Math.min(7, Math.round((v / max) * 7))] : '·';
  }).join('');
  const top = (s.top || []).slice(0, 3).map((u, i) =>
    `${['🥇', '🥈', '🥉'][i]} ${esc(u.name)} — ${fmtHm(Math.round(u.sec * k))}`).join('\n') || '—';
  return [
    '📊 <b>Статистика Wave</b>',
    '',
    `👥 Всего слушателей: <b>${n(s.total)}</b>`,
    `🆕 За 24 ч: <b>+${n(s.d1)}</b> · за неделю: <b>+${n(s.w)}</b> · за месяц: <b>+${n(s.m)}</b>`,
    `🔐 Входили за 7 дней: <b>${n(s.active)}</b> из ${n(s.total)}`,
    `🎧 Всего прослушано: <b>${fmtHm(Math.round(s.listen_sec * k))}</b>`,
    `💾 С синхронизацией: <b>${n(s.synced)}</b> · подборок: <b>${s.featured}</b>`,
    '',
    `<b>Регистрации за 14 дней</b>`,
    `<code>${spark}</code>`,
    '',
    `<b>Самые активные</b>`,
    top,
  ].join('\n');
}

export function startBot({ token, url, getStats, isAdmin }) {
  const call = async (method, body) => {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(45000),
    });
    return r.json();
  };

  // Анимированная статистика: сообщение несколько раз редактируется, числа и столбики растут
  const showStats = async (chatId) => {
    const markup = { inline_keyboard: [[{ text: 'Открыть админ-панель', web_app: { url } }]] };
    const first = await call('sendMessage', {
      chat_id: chatId, text: '📊 Считаю статистику…', reply_markup: markup,
    });
    const mid = first.result && first.result.message_id;
    if (!getStats) return;
    const s = await getStats();
    if (!mid) return;
    for (const k of [0.25, 0.5, 0.75, 1]) {
      await sleep(k === 1 ? 500 : 350);
      await call('editMessageText', {
        chat_id: chatId, message_id: mid, text: formatStats(s, k), parse_mode: 'HTML',
        disable_web_page_preview: true, reply_markup: markup,
      });
    }
  };

  (async () => {
    try {
      await call('deleteWebhook');
      await call('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Wave', web_app: { url } } });
      console.log('Telegram-бот запущен, Mini App: ' + url);
    } catch (e) {
      console.error('[bot] нет связи с Telegram (Mini App при этом работает):', e.message);
    }
    let offset = 0;
    for (;;) {
      try {
        const d = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
        if (!d.ok) { console.error('[bot]', d.description); await sleep(10000); continue; }
        for (const u of d.result) {
          offset = u.update_id + 1;
          const m = u.message;
          if (!m || !m.chat || m.chat.type !== 'private') continue;

          if (/^\/stats(@\w+)?(\s|$)/i.test(m.text || '') && isAdmin && isAdmin(m.from)) {
            try { await showStats(m.chat.id); } catch (e) { console.error('[bot] stats:', e.message); }
            continue;
          }

          await call('sendMessage', {
            chat_id: m.chat.id,
            text: `Привет, ${(m.from && m.from.first_name) || ''}! Нажми кнопку ниже, чтобы открыть Wave.`,
            reply_markup: { inline_keyboard: [[{ text: 'Открыть Wave', web_app: { url } }]] },
          });
        }
      } catch (e) {
        console.error('[bot]', e.message);
        await sleep(10000);
      }
    }
  })();
}
