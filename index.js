// Универсальная точка входа для обычного Node.js (Bothost, VPS, Docker).
// Сначала регистрируем подмену импортов 'sdk'/'sdk/db', затем запускаем сервер.
import './server/register-sdk.mjs';
const { start } = await import('./server/index.js');
await start();
