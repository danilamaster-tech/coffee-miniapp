import { api } from 'sdk';

const HELP_TEXT =
  'Привет! Это общий учёт кофе. Нажмите кнопку «Кофе» слева от поля ввода, выберите напиток — и чашка попадёт в статистику.';

export default async function (message) {
  const text = typeof message.text === 'string' ? message.text : '';

  // Отвечаем только на /start и /app, остальные сообщения игнорируем.
  if (!/^\/(start|app)(?:@\w+)?(?:\s|$)/i.test(text)) return;

  await api.sendMessage({ chat_id: message.chat.id, text: HELP_TEXT });
}
