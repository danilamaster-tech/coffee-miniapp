// Запуск сервера: node --import ./server/register-sdk.mjs server/index.js
import { register } from 'node:module';

register('./sdk-loader.mjs', import.meta.url);
