// Минимальный клиент Chrome DevTools Protocol для UI-теста.
// Позволяет выставить настоящий мобильный viewport (390px), а не
// полагаться на минимальную ширину окна headless-браузера в Windows.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class ChromeLaunchError extends Error {
  constructor(message, stderr = '') {
    super(message);
    this.name = 'ChromeLaunchError';
    this.stderr = stderr;
  }
}

export async function launchChrome(executable, { profileDir, stderrPath }) {
  fs.mkdirSync(profileDir, { recursive: true });
  const stderrFd = fs.openSync(stderrPath, 'w');
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    `--user-data-dir=${profileDir}`,
    ...(typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []),
    'about:blank',
  ];

  let child;
  try {
    child = spawn(executable, args, { stdio: ['ignore', 'ignore', stderrFd], windowsHide: true });
  } finally {
    fs.closeSync(stderrFd);
  }

  let exited = false;
  let exitCode = null;
  let spawnError = null;
  child.once('error', (error) => {
    spawnError = error;
    exited = true;
  });
  child.once('exit', (code) => {
    exited = true;
    exitCode = code;
  });

  const readStderr = () => (fs.existsSync(stderrPath) ? fs.readFileSync(stderrPath, 'utf8') : '');
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + 20000;

  while (Date.now() < deadline) {
    if (fs.existsSync(portFile)) {
      const port = Number(fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0]);
      if (Number.isInteger(port) && port > 0) {
        return { child, port, stderrPath, readStderr };
      }
    }
    if (exited) {
      throw new ChromeLaunchError(
        `Браузер завершился до открытия порта отладки${exitCode != null ? ` (код ${exitCode})` : ''}${
          spawnError ? `: ${spawnError.message}` : ''
        }`,
        readStderr()
      );
    }
    await sleep(100);
  }

  child.kill();
  throw new ChromeLaunchError('Браузер не открыл порт отладки за 20 секунд', readStderr());
}

class CdpConnection {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;

    ws.addEventListener('message', (event) => {
      let raw = event.data;
      if (typeof raw !== 'string') {
        if (raw instanceof ArrayBuffer) raw = Buffer.from(raw).toString('utf8');
        else if (ArrayBuffer.isView(raw)) raw = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('utf8');
        else raw = String(raw);
      }
      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        return;
      }
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message || 'Ошибка CDP'));
        else resolve(message.result);
      }
    });
    ws.addEventListener('close', () => {
      this.closed = true;
      for (const { reject } of this.pending.values()) {
        reject(new Error('Соединение с браузером закрыто'));
      }
      this.pending.clear();
    });
  }

  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error('Соединение с браузером закрыто'));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception?.description || 'Ошибка выполнения JavaScript');
    }
    return response.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // соединение уже закрыто
    }
  }
}

export async function openPage(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  const targets = await response.json();
  const target = targets.find((entry) => entry.type === 'page');
  if (!target?.webSocketDebuggerUrl) throw new Error('В браузере не найдена вкладка для теста');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('Не удалось подключиться к DevTools')), {
      once: true,
    });
  });
  return new CdpConnection(ws);
}

export async function closeChrome(session) {
  if (!session) return;
  const { child, page } = session;
  if (page && !page.closed) {
    try {
      await Promise.race([page.send('Browser.close'), sleep(2000)]);
    } catch {
      // браузер мог уже закрыться
    }
    page.close();
  }
  if (child && child.exitCode == null) {
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(3000)]);
    if (child.exitCode == null) child.kill();
  }
}
