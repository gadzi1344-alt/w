// Telegram-бот на long polling (вебхук и отдельный процесс не нужны).
// На /start и любое сообщение отвечает кнопкой «Открыть Wave», а также ставит кнопку меню рядом с полем ввода.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function startBot({ token, url }) {
  const call = async (method, body) => {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(45000),
    });
    return r.json();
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
