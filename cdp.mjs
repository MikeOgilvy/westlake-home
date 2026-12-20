// 极简 Chrome DevTools Protocol 客户端（Node 24 内置 WebSocket，无依赖）
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const CHROME = process.env.CHROME_BIN || 'google-chrome';

export async function launchChrome({ profileDir, port, url = 'about:blank', headless = false, lang }) {
  mkdirSync(profileDir, { recursive: true });
  const args = [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--window-size=1100,800',
  ];
  if (lang) args.push(`--lang=${lang}`, `--accept-lang=${lang}`);
  // 容器里跑 Chromium 需要额外参数（例如 --no-sandbox），通过环境变量传入
  if (process.env.CHROME_ARGS) args.push(...process.env.CHROME_ARGS.split(/\s+/).filter(Boolean));
  if (headless) args.push('--headless=new');
  else args.push(`--app=${url}`);
  if (headless) args.push(url);
  const proc = spawn(CHROME, args, { stdio: 'ignore', detached: false });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      return { proc, port, wsUrl: v.webSocketDebuggerUrl };
    } catch { await new Promise(r => setTimeout(r, 250)); }
  }
  proc.kill();
  throw new Error('Chrome 启动超时');
}

export async function listPages(port) {
  return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter(t => t.type === 'page');
}

export function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const listeners = new Set();
    ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
        msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
      } else if (msg.method) for (const l of listeners) l(msg);
    };
    ws.onerror = e => reject(new Error('CDP 连接失败'));
    ws.onclose = () => { for (const { rej } of pending.values()) rej(new Error('CDP 连接已关闭')); pending.clear(); };
    ws.onopen = () => resolve({
      send(method, params = {}, sessionId) {
        return new Promise((res, rej) => {
          const mid = ++id; pending.set(mid, { res, rej });
          ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
        });
      },
      on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      close() { try { ws.close(); } catch {} },
    });
  });
}
