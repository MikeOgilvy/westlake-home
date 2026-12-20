// 快速登录：后台无头 Chrome 预先打开学校真实的统一认证页，用户在主页填账号密码后，
// 由本模块把它们填进那张真实表单并点“登录”。加密、跳转全部由学校页面自己完成。
// 密码只在内存里经过一次（填进表单），不写盘、不打日志。
// 遇到滑块验证码、二次认证、多账号选择等情况，不做任何绕过，交回给“弹出学校窗口”方式。
//
// 免密：登录成功后把统一认证和网关的登录 cookie（只有 cookie，没有密码）存到本机。下次需要登录时
// 先带着它们打开门户：学校那边的登录还有效就直接放行，用户不用输密码；失效了就停在登录表单上，
// 这一趟顺便也就把表单预热好了。
import { launchChrome, connect } from './cdp.mjs';
import { mkdtempSync, rmSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PORTAL = 'https://my.westlake.edu.cn/';
const BLOCK = ['*.png', '*.jpg', '*.jpeg', '*.gif', '*.webp', '*.svg', '*.woff', '*.woff2', '*.ttf', '*.otf', '*.mp4', '*.ico'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isMine = c => 'my.westlake.edu.cn'.endsWith(c.domain.replace(/^\./, ''));

export class FastLogin {
  constructor({ profileDir, verify, authUrlFile, ssoFile, onSilent, afterLogin }) {
    this.ssoFile = ssoFile; this.onSilent = onSilent || (() => {});
    this.afterLogin = afterLogin;   // async (browser) => void：登录成功后、关浏览器前顺路做的事（例如进教务系统）
    this.profileDir = profileDir;   // 无头 Chrome 用的独立配置目录
    this.verify = verify;           // async (cookies) => session | null
    // 门户前端每次都会先加载自己（约 2 秒）再跳去统一认证换登录码。跳转地址是固定的，
    // 记下来以后，下次就直接让浏览器跳过去，不用等门户前端加载。
    this.authUrlFile = authUrlFile;
    try { this.authUrl = authUrlFile && JSON.parse(readFileSync(authUrlFile, 'utf8')).url; } catch {}
    this.state = 'idle';            // idle | warming | ready | submitting
    this.warmedAt = 0;
    this.events = [];
    // 清掉上次异常退出留下的临时配置目录
    try { for (const d of readdirSync(profileDir)) if (d.startsWith('run-')) rmSync(join(profileDir, d), { recursive: true, force: true }); } catch {}
  }

  // ---------- 预热：打开统一认证页并等到表单出现 ----------
  async prepare() {
    if (this.preparing) return this.preparing;
    if (this.state === 'submitting') return;
    if (this.state === 'ready' && Date.now() - this.warmedAt < 8 * 60 * 1000 && await this.formReady()) return;
    await this.close();
    this.preparing = (async () => {
      this.state = 'warming';
      // 每次用一个全新的临时配置目录：不会和残留进程抢配置锁，也不会带上旧 cookie
      mkdirSync(this.profileDir, { recursive: true, mode: 0o700 });
      this.tmp = mkdtempSync(join(this.profileDir, 'run-'));
      this.chrome = await launchChrome({ profileDir: this.tmp, port: 9900 + Math.floor(Math.random() * 90), headless: true, lang: 'zh-CN' });
      this.b = await connect(this.chrome.wsUrl);
      const { targetId } = await this.b.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await this.b.send('Target.attachToTarget', { targetId, flatten: true });
      this.s = sessionId;
      await this.b.send('Network.enable', {}, sessionId);
      await this.b.send('Network.setBlockedURLs', { urls: BLOCK }, sessionId);
      await this.b.send('Fetch.enable', { patterns: [{ urlPattern: 'https://my.westlake.edu.cn/*', resourceType: 'Document', requestStage: 'Request' }] }, sessionId);
      this.b.on(m => this.onEvent(m));
      const sso = this.loadSso();
      if (sso.length) await this.b.send('Storage.setCookies', { cookies: sso });
      this.t0 = Date.now(); this.timeline = [sso.length ? '免密尝试（带上次的统一认证登录）' : '预热']; this.fastSession = null;
      await this.b.send('Page.navigate', { url: PORTAL }, sessionId);
      const deadline = Date.now() + 30000; let stable = 0;
      while (Date.now() < deadline) {
        await sleep(150);
        const silent = this.fastSession || await this.cookieSession();
        if (silent) {
          this.mark('免密登录成功');
          console.log('[fast] 时间线：\n  ' + this.timeline.join('\n  '));
          await this.saveSso(); this.finishInBackground();
          this.onSilent(silent);
          this.silentDone = true;
          return;
        }
        // 表单出现后页面还会按语言再渲染一次（会清空已填内容），等它连续稳定 1.2 秒再算就绪
        if (await this.formReady() && await this.eval('document.readyState') === 'complete') {
          stable ||= Date.now();
          if (Date.now() - stable > 1200) {
            if (sso.length) { this.clearSso(); this.mark('上次的统一认证登录已失效，需要输密码'); }
            this.state = 'ready'; this.warmedAt = Date.now(); return;
          }
        } else stable = 0;
      }
      throw new Error('统一认证页面打不开');
    })();
    try { await this.preparing; } catch (e) { await this.close(); throw e; } finally { this.preparing = null; }
  }

  mark(what) { if (this.t0) this.timeline.push(`${Date.now() - this.t0}ms ${what}`); }

  onEvent(m) {
    if (m.sessionId !== this.s) return;
    if (m.method === 'Fetch.requestPaused') return this.onPaused(m.params);
    if (m.method === 'Network.requestWillBeSent') {
      const u = m.params.request.url;
      if (m.params.type === 'Document') {
        const x = new URL(u); this.mark(`打开 ${x.host}${x.pathname}`);
        // 记下门户去统一认证换码的地址（只在提交登录之后，且回调指向门户时）
        if (this.t0 && x.host === 'iam.westlake.edu.cn' && x.pathname === '/cas/oauth2.0/authorize'
            && (x.searchParams.get('redirect_uri') || '').startsWith('https://my.westlake.edu.cn/') && u !== this.authUrl) {
          this.authUrl = u;
          try { this.authUrlFile && writeFileSync(this.authUrlFile, JSON.stringify({ url: u, savedAt: Date.now() }), { mode: 0o600 }); } catch {}
        }
      }
      if (/auth\/refresh-token/.test(u)) this.mark('门户换取令牌');
      if (/\/authn\/authExecute|\/authn\/verifyCodeIsNeed/.test(u)) this.watch.set(m.params.requestId, u);
      if (/\/captcha\/getBlockPuzzle|\/captcha\/check/.test(u)) this.push({ type: 'puzzle' });
    }
    if (m.method === 'Network.loadingFinished' && this.watch?.has(m.params.requestId)) {
      const u = this.watch.get(m.params.requestId); this.watch.delete(m.params.requestId);
      this.b.send('Network.getResponseBody', { requestId: m.params.requestId }, this.s).then(r => {
        let j; try { j = JSON.parse(r.body); } catch { return; }
        if (u.includes('authExecute')) { this.mark('学校校验账号密码完成'); this.push({ type: 'auth', ok: String(j.status ?? j.code) === '200', msg: j.msg || j.message }); }
        else if (j?.data?.result || j?.result) this.push({ type: 'captcha' });
      }).catch(() => {});
    }
  }
  push(e) { this.events.push(e); }
  get watch() { return this._watch ||= new Map(); }

  async eval(expression) {
    const { result, exceptionDetails } = await this.b.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, this.s);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }

  // 统一认证页的可见表单（页面里还有一组隐藏的同名输入框，要避开）
  static FORM_JS = `(() => {
    // 页面里有宽 30px 的诱饵输入框（防自动填充），按宽度过滤；占位文字在有值时会消失，不能拿来认框
    const vis = e => e && e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden' && e.offsetWidth > 100;
    if (!location.host.startsWith('iam.')) return null;
    const pw = [...document.querySelectorAll('input[type=password]')].filter(vis);
    if (!pw.length) return null;
    const p = pw[pw.length - 1];
    const box = p.closest('.content_login') || p.closest('form')?.parentElement || document;
    const item = e => (e.closest('.el-form-item')?.className || '') + ' ' + (e.placeholder || '');
    const texts = [...box.querySelectorAll('input[type=text],input:not([type])')].filter(vis);
    const code = texts.find(e => /code|captcha|verif|验证码/i.test(item(e))) || null;
    const user = texts.find(e => e !== code) || null;
    const img = [...box.querySelectorAll('img')].find(i => i.offsetParent && /^data:image/.test(i.src)) || null;
    const btn = [...document.querySelectorAll('button')].find(b => b.offsetParent && /content_submit/.test(b.className)) || null;
    if (!user || !btn) return null;
    return { user, p, code, img, btn };
  })()`;

  async formReady() {
    try { return await this.eval(`!!(${FastLogin.FORM_JS})`); } catch { return false; }
  }

  async typeInto(which, text) {
    await this.eval(`(() => { const f = ${FastLogin.FORM_JS}; const el = f.${which}; el.focus(); el.select(); return true; })()`);
    await this.b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, this.s);
    await this.b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, this.s);
    await this.b.send('Input.insertText', { text }, this.s);
  }

  // 门户会话 cookie 已经由页面自己拿到（没走后端换令牌的捷径时）
  async cookieSession() {
    const mine = await this.cookies().catch(() => []);
    if (!mine.some(c => c.name === 'SY_ACCESS_TOKEN') || !mine.some(c => c.name === 'SY_UID')) return null;
    return this.verify(mine);
  }

  // ---------- 统一认证 / 网关的登录 cookie ----------
  loadSso() {
    try {
      const { cookies } = JSON.parse(readFileSync(this.ssoFile, 'utf8'));
      const now = Date.now() / 1000;
      return cookies.filter(c => c.session || !c.expires || c.expires < 0 || c.expires > now)
        .map(({ name, value, domain, path, secure, httpOnly, sameSite, expires }) =>
          ({ name, value, domain, path, secure, httpOnly, ...(sameSite ? { sameSite } : {}), ...(expires > 0 ? { expires } : {}) }));
    } catch { return []; }
  }
  async saveSso() {
    if (!this.ssoFile || !this.b) return;
    try {
      const { cookies } = await this.b.send('Storage.getCookies');
      const keep = cookies.filter(c => /(^|\.)(iam|remotework)\.westlake\.edu\.cn$/.test(c.domain.replace(/^\./, '')));
      this.writeSso(keep);
    } catch {}
  }
  // 写入这次登录的统一认证 cookie；一个都没有就删掉旧文件，免得留着上一个人的
  writeSso(cookies) {
    if (!this.ssoFile) return;
    const keep = (cookies || []).filter(c => /(^|\.)(iam|remotework)\.westlake\.edu\.cn$/.test(c.domain.replace(/^\./, '')));
    if (keep.length) writeFileSync(this.ssoFile, JSON.stringify({ cookies: keep, savedAt: Date.now() }), { mode: 0o600 });
    else this.clearSso();
  }
  clearSso() { try { this.ssoFile && rmSync(this.ssoFile, { force: true }); } catch {} }

  async cookies() {
    const { cookies } = await this.b.send('Storage.getCookies');
    return cookies.filter(isMine);
  }

  // ---------- 提交 ----------
  // 返回 { ok:true, session } | { ok:false, code, message?, captcha? }
  async submit({ username, password, captcha }) {
    if (this.state === 'submitting') return { ok: false, code: 'busy' };
    const p0 = Date.now();
    this.silentDone = false;
    try { await this.prepare(); } catch { return { ok: false, code: 'unreachable' }; }
    if (this.silentDone) return { ok: true, silent: true };
    const prepMs = Date.now() - p0;
    this.state = 'submitting';
    this.events = [];
    const s0 = Date.now(); const pre = [];
    try {
      pre.push(`等统一认证页就绪 ${prepMs}ms`);
      await this.typeInto('user', username);
      await this.typeInto('p', password);
      if (captcha) {
        const has = await this.eval(`!!(${FastLogin.FORM_JS}).code`);
        if (has) await this.typeInto('code', captcha);
      }
      // 提交之后不再需要样式表；并拦下“带登录码回到门户”的那一跳，自己换令牌，省掉门户前端的加载
      await this.b.send('Network.setBlockedURLs', { urls: [...BLOCK, '*.css'] }, this.s);
      await this.b.send('Fetch.enable', { patterns: [{ urlPattern: 'https://my.westlake.edu.cn/*', resourceType: 'Document', requestStage: 'Request' }] }, this.s);
      pre.push(`填表 ${Date.now() - s0}ms`);
      this.t0 = Date.now(); this.timeline = [`点击前：${pre.join('，')}`]; this.fastSession = null;
      await this.eval(`(${FastLogin.FORM_JS}).btn.click(), true`);
      this.mark('点击登录');

      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        await sleep(100);
        if (this.fastSession) { this.mark('拿到门户会话'); const session = this.fastSession; const timeline = this.timeline; await this.saveSso(); this.finishInBackground(); return { ok: true, session, timeline }; }
        const fail = this.events.find(e => e.type === 'auth' && !e.ok);
        if (fail) { this.state = 'ready'; return await this.withCaptcha({ ok: false, code: 'rejected', message: fail.msg }); }
        if (this.events.some(e => e.type === 'puzzle')) { await this.close(); return { ok: false, code: 'puzzle' }; }
        const mine = await this.cookies().catch(() => []);
        if (mine.some(c => c.name === 'SY_ACCESS_TOKEN') && mine.some(c => c.name === 'SY_UID')) {
          this.mark('门户会话 cookie 出现');
          const session = await this.verify(mine);
          if (session) { this.mark('会话校验通过'); const timeline = this.timeline; await this.saveSso(); this.finishInBackground(); return { ok: true, session, timeline }; }
        }
        // 认证通过但停在统一认证的其他页面（二次认证 / 选账号）
        const url = await this.eval('location.href').catch(() => '');
        if (this.events.some(e => e.type === 'auth' && e.ok) && /iam\.westlake\.edu\.cn/.test(url) && !(await this.formReady())
            && /second|account|bind|sms|mfa/i.test(url)) { await this.close(); return { ok: false, code: 'second_factor' }; }
        // 没调登录接口就被页面挡下：多半是要填图片验证码
        if (!this.events.some(e => e.type === 'auth') && Date.now() > deadline - 26000) {
          const r = await this.withCaptcha(null);
          if (r) { this.state = 'ready'; return r; }
        }
      }
      const timeline = this.timeline;
      await this.close();
      return { ok: false, code: 'timeout', timeline };
    } catch (e) {
      await this.close();
      return { ok: false, code: 'failed' };
    }
  }

  // 学校把浏览器带回门户时 URL 里有一次性登录码。门户前端拿它调 refresh-token 换会话令牌；
  // 这里直接在后端用同一个码换，成功就不用再加载门户前端。失败就放行请求，让门户自己走原流程。
  async onPaused(p) {
    const id = p.requestId, u = new URL(p.request.url);
    const code = u.searchParams.get('code');
    const go = () => this.b?.send('Fetch.continueRequest', { requestId: id }, this.s).catch(() => {});
    // 网关放行后第一次进入门户页面：直接 302 到记下的统一认证地址，省掉门户前端加载
    if (!code && u.pathname.startsWith('/main/') && this.authUrl && !this.redirected && this.t0) {
      this.redirected = true;
      this.mark('跳过门户前端，直接去统一认证换码');
      return this.b?.send('Fetch.fulfillRequest', { requestId: id, responseCode: 302,
        responseHeaders: [{ name: 'Location', value: this.authUrl }, { name: 'Cache-Control', value: 'no-store' }], body: '' }, this.s).catch(go);
    }
    if (!code || this.exchanged) return go();
    this.exchanged = true;
    this.mark('回到门户（带登录码）');
    try {
      const jar = await this.cookies();
      const redirectUri = encodeURIComponent(encodeURIComponent(u.origin + u.pathname));
      const res = await fetch(`https://my.westlake.edu.cn/service/ctp-user/auth/refresh-token?code=${encodeURIComponent(code)}&redirectUri=${redirectUri}`, {
        headers: { Cookie: jar.map(c => `${c.name}=${c.value}`).join('; '), Accept: 'application/json', Referer: u.href,
                   'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36' },
        redirect: 'manual', signal: AbortSignal.timeout(10000),
      });
      const j = await res.json().catch(() => null);
      const map = new Map(jar.map(c => [c.name, c.value]));
      for (const line of res.headers.getSetCookie()) { const [pair] = line.split(';'); const i = pair.indexOf('='); if (i > 0) map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim()); }
      if (j?.status === 0 && map.get('SY_ACCESS_TOKEN') && map.get('SY_UID')) {
        this.mark('后端直接换到令牌');
        this.fastSession = { cookies: [...map].map(([name, value]) => ({ name, value })), uid: map.get('SY_UID'), savedAt: Date.now() };
        return this.b?.send('Fetch.fulfillRequest', { requestId: id, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: Buffer.from('<!doctype html><title>ok</title>').toString('base64') }, this.s).catch(() => {});
      }
      this.mark('直接换令牌没成功，交给门户自己处理');
    } catch { this.mark('直接换令牌出错，交给门户自己处理'); }
    go();
  }

  // 页面上出现了图片验证码：把图交给前端让用户自己看、自己填
  async withCaptcha(res) {
    const img = await this.eval(`(() => { const f = ${FastLogin.FORM_JS}; return f && f.img && f.code ? f.img.src : null; })()`).catch(() => null);
    if (img && /^data:image\//.test(img)) return { ...(res || { ok: false, code: 'captcha' }), captcha: img };
    return res;
  }

  // 先把结果交还给调用方，再在后台用同一个浏览器做 afterLogin，最后关掉
  finishInBackground() {
    const b = this.b, chrome = this.chrome, tmp = this.tmp;
    this.b = this.chrome = this.s = this.tmp = null; this._watch = null; this.exchanged = false; this.redirected = false; this.t0 = 0;
    this.state = 'idle';
    (async () => {
      try { if (this.afterLogin && b) await Promise.race([this.afterLogin(b), sleep(30000)]); }
      catch (e) { console.log('[fast] 登录后续步骤出错：', e.message); }
      try { b?.close(); } catch {}
      try { chrome?.proc.kill(); } catch {}
      if (tmp) setTimeout(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} }, 1500);
    })();
  }

  async close() {
    this.state = 'idle';
    try { this.b?.close(); } catch {}
    try { this.chrome?.proc.kill(); } catch {}
    const tmp = this.tmp; this.tmp = null;
    if (tmp) setTimeout(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} }, 1500);
    this.b = this.chrome = this.s = null;
    this._watch = null; this.exchanged = false; this.redirected = false; this.t0 = 0;
  }
}
