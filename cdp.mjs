// 极简 Chrome DevTools Protocol 客户端（Node 24 内置 WebSocket，无依赖）
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join, delimiter } from 'node:path';

// 按系统找 Chrome；找不到 Google Chrome 时退而用 Chromium / Edge（同样基于 Chromium，支持 DevTools 协议）
export function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const env = process.env;
  const candidates = {
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      join(env.HOME || '', 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ],
    win32: [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap(base => [
      join(base, 'Google/Chrome/Application/chrome.exe'),
      join(base, 'Chromium/Application/chrome.exe'),
      join(base, 'Microsoft/Edge/Application/msedge.exe'),
    ]),
  }[process.platform];
  if (candidates) return candidates.find(existsSync) || null;
  // Linux 等：在 PATH 里找
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'];
  for (const dir of (env.PATH || '').split(delimiter)) for (const n of names) if (existsSync(join(dir, n))) return join(dir, n);
  return null;
}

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
  const chrome = findChrome();
  if (!chrome) throw new Error('找不到 Chrome：请安装 Google Chrome，或用环境变量 CHROME_BIN 指定 Chrome / Chromium / Edge 的路径');
  const proc = spawn(chrome, args, { stdio: 'ignore', detached: false });
  let spawnError = null;
  proc.on('error', e => { spawnError = e; });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (spawnError) throw new Error(`Chrome 启动失败（${chrome}）：${spawnError.message}`);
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
