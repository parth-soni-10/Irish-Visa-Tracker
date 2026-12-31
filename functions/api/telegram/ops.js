import { authorizedCron } from '../../_lib/http/cron-secret.js';

const API_BASE = 'https://api.telegram.org/bot';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

async function tg(env, method, payload) {
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const response = await fetch(API_BASE + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
    signal: AbortSignal.timeout(10000)
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok && data.ok !== false, status: response.status, data };
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!authorizedCron(request, env)) return json({ error: 'Unauthorized' }, 401);
  if (!env.TELEGRAM_BOT_TOKEN) return json({ error: 'Telegram bot token is not configured' }, 503);
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || 'status');
  const chatId = String(env.TELEGRAM_CHANNEL_ID || '@irishvisadecisions').trim();

  if (action === 'status') {
    const me = await tg(env, 'getMe', {});
    const bot = me.data && me.data.result;
    const chat = await tg(env, 'getChat', { chat_id: chatId });
    const member = bot ? await tg(env, 'getChatMember', { chat_id: chatId, user_id: bot.id }) : null;
    return json({
      ok: true,
      chat_id: chatId,
      bot: bot ? { id: bot.id, username: bot.username } : null,
      getMe: { ok: me.ok, status: me.status, description: me.data.description || null },
      getChat: { ok: chat.ok, status: chat.status, result: chat.data.result || null, description: chat.data.description || null },
      getChatMember: {
        ok: member ? member.ok : false,
        status: member ? member.status : null,
        result: member && member.data.result ? member.data.result : null,
        description: member && member.data.description ? member.data.description : null
      }
    });
  }

  if (action === 'post') {
    const text = String(body.text || '').trim();
    if (!text) return json({ error: 'text is required' }, 400);
    const sent = await tg(env, 'sendMessage', { chat_id: chatId, text, disable_web_page_preview: true });
    const result = sent.data && sent.data.result;
    return json({
      ok: sent.ok,
      status: sent.status,
      description: sent.ok ? null : (sent.data.description || null),
      message_id: result ? result.message_id : null,
      chat_username: result && result.chat ? result.chat.username : null,
      date: result ? result.date : null
    });
  }

  return json({ error: 'unknown action' }, 400);
}
