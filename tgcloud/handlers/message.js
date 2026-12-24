import { api } from 'sdk';
import { setSetting, isAdminIdentity } from '../lib/access.js';

const HELP_TEXT =
  'Привет! Это учёт кофе. Нажмите кнопку «Открыть кофе» под этим сообщением ' +
  'или кнопку «Кофе» слева от поля ввода. Внутри доступны напитки, статистика, ' +
  'расписание дежурств и админка.';

function reply(chatId, text) {
  return api.sendMessage({ chat_id: chatId, text });
}

function miniAppUrl() {
  const publicUrl = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (publicUrl.startsWith('https://')) return publicUrl;
  const domain = String(process.env.DOMAIN || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  return domain ? `https://${domain}` : null;
}

export default async function (message) {
  const chatId = message?.chat?.id;
  if (!chatId) return;
  const text = typeof message.text === 'string' ? message.text : '';
  const match = text.match(/^\/([a-zA-Z0-9_]+)(?:@\w+)?(?:\s|$)/);
  if (!match) return;

  const command = match[1].toLowerCase();

  if (command === 'start' || command === 'app') {
    const url = miniAppUrl();
    const params = { chat_id: chatId, text: HELP_TEXT };
    if (url) {
      params.reply_markup = {
        inline_keyboard: [[{ text: 'Открыть кофе', web_app: { url } }]],
      };
    }
    await api.sendMessage(params);
    return;
  }

  if (command === 'chatid') {
    await reply(chatId, `ID этого чата: ${chatId}`);
    return;
  }

  if (command === 'setaccesschat') {
    const isAdmin = isAdminIdentity({
      tgId: message.from?.id,
      username: message.from?.username,
    });
    if (!isAdmin) {
      await reply(chatId, 'Недостаточно прав. Команда доступна только администратору.');
      return;
    }
    const chatIdStr = String(chatId);
    await setSetting('access_chat_id', chatIdStr);
    await setSetting('duty_chat_id', chatIdStr);
    await reply(
      chatId,
      `Этот чат назначен рабочим: пользователи из него получают доступ к Mini App, сюда же приходят уведомления о дежурном (15:45 по Москве). ID чата: ${chatIdStr}`
    );
  }
}
