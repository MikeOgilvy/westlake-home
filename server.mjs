// 西湖学生主页 · 本地后端
// 登录有两种：
//   快速登录：主页上填账号密码，后台无头 Chrome 把它填进学校真实的统一认证页（login.mjs）；
//   窗口登录：弹出独立 Chrome 窗口，在学校页面里自己登录（遇到滑块验证、二次认证时用这个）。
// 登录成功后取回门户会话 cookie。
// 之后所有数据由本后端带着这份会话去调 my.westlake.edu.cn 的接口。只监听 127.0.0.1。
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { launchChrome, connect, findChrome } from './cdp.mjs';
import * as P from './portal.mjs';
import { FastLogin } from './login.mjs';
import { Ams, AmsAuthError } from './ams.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8731);
const BIND = process.env.BIND || '127.0.0.1';
// 部署在服务器（经 Cloudflare Tunnel 等反向代理访问）时设 WESTLAKE_HOME_PUBLIC=1：
// 不再要求 Host 是 127.0.0.1，但所有写操作必须来自同一个网站（Origin 与 Host 一致）。
const PUBLIC = process.env.WESTLAKE_HOME_PUBLIC === '1';
// 服务器上没有图形界面，弹出学校窗口登录用不了
const WINDOW_LOGIN = process.env.NO_WINDOW_LOGIN !== '1';
// 数据目录按系统惯例放：Linux ~/.local/share、macOS ~/Library/Application Support、Windows %APPDATA%
const DATA = process.env.WESTLAKE_HOME_DATA || join(
  process.platform === 'win32' ? (process.env.APPDATA || join(os.homedir(), 'AppData/Roaming'))
  : process.platform === 'darwin' ? join(os.homedir(), 'Library/Application Support')
  : join(os.homedir(), '.local/share'), 'westlake-home');
const SESSION_FILE = join(DATA, 'session.json');
const PROFILE = join(DATA, 'chrome');
mkdirSync(DATA, { recursive: true, mode: 0o700 });

// ---------------- 会话 ----------------
let session = null;            // { cookies: [{name,value}], uid, savedAt }
let jar = null, apis = {};   // 每种语言一个客户端，共用同一个 cookie 罐
let loginState = { state: 'idle' };   // idle | waiting | error
let cache = {};              // lang -> { at, data }

const amsCache = new Map();   // 教务数据缓存（按人，换人时清空）
const inflight = {};           // 正在取的首页数据（按语言）
let amsReady = false;          // ams 对象创建之后才能在 useSession 里用
let sessGen = 0;               // 会话代号：换会话后，之前发出、晚回来的结果不再写进缓存
// 给前端的“当前是谁”标记（uid 的摘要，不是 uid 本身）：页面开着时换了人，旧页面的操作会被拒绝
const userTag = () => session ? createHash('sha256').update('wh|' + session.uid).digest('hex').slice(0, 16) : null;
function useSession(s) {
  // 新登录的人和之前不是同一个（或之前没登录）：教务那边按人记的东西全部作废，等登录后重新取
  if (amsReady && s && s.uid !== session?.uid) { ams.reset(); amsCache.clear(); }
  sessGen++;
  for (const k of Object.keys(inflight)) delete inflight[k];
  session = s;
  jar = s ? new P.Jar(s.cookies) : null;
  apis = s ? { zh: P.makeClient(jar, saveSession, 'zh'), en: P.makeClient(jar, saveSession, 'en') } : {};
  cache = {};
}
function saveSession() {
  if (!session) return;
  session.cookies = jar.toJSON();
  writeFileSync(SESSION_FILE, JSON.stringify(session), { mode: 0o600 });
}
function dropSession(reason, { byUser = false } = {}) {
  if (session) console.log('[session] 失效：', reason);
  useSession(null);
  try { rmSync(SESSION_FILE); } catch {}
  // 过期：先试免密重新登录；用户主动退出：连统一认证的登录也一起忘掉，再预热一张空表单
  if (byUser) {
    fast.clearSso(); ams.clear(); amsCache.clear();
    // 弹窗登录用的是固定的浏览器目录，里面会留着这个人的学校登录；退出时一起删掉，下一个人不会被自动登成他
    if (!loginChrome) { try { rmSync(PROFILE, { recursive: true, force: true }); } catch {} }
    fast.close().then(() => setTimeout(warm, 300));
  }
  else setTimeout(warm, 0);
}
if (existsSync(SESSION_FILE)) { try { useSession(JSON.parse(readFileSync(SESSION_FILE, 'utf8'))); } catch {} }

// ---------------- 快速登录 ----------------
async function verifyCookies(mine) {
  const uid = mine.find(c => c.name === 'SY_UID')?.value;
  if (!uid) return null;
  const candidate = { cookies: mine.map(c => ({ name: c.name, value: c.value })), uid, savedAt: Date.now() };
  try { await P.makeClient(new P.Jar(candidate.cookies)).get('/service/organization/personal-setting/info'); return candidate; }
  catch { return null; }
}
const ams = new Ams({ dataDir: DATA, loadSso: () => fast.loadSso() });
amsReady = true;
const fast = new FastLogin({
  profileDir: join(DATA, 'chrome-fast'), verify: verifyCookies,
  authUrlFile: join(DATA, 'portal-auth-url.json'), ssoFile: join(DATA, 'sso.json'),
  onSilent: s => { useSession(s); saveSession(); console.log('[fast] 免密登录成功'); },
  // 登录成功：先把上一个人的教务状态清掉（可能换了人），再用这次登录顺路进教务系统
  afterLogin: async b => { ams.reset(); amsCache.clear(); const t0 = Date.now(); const ok = await ams.collectFrom(b); console.log(`[ams] 教务会话${ok ? '已获取' : '获取失败'}（${Date.now() - t0}ms）`); },
});
// 没登录就马上在后台预热（有上次的统一认证登录就顺便免密登录）
const warm = () => { if (!session) fast.prepare().catch(e => console.log('[fast] 预热失败：', e.message)); };
setTimeout(warm, 0);
// 一直没人登录时，隔几分钟检查一次预热的页面，太旧了就重新打开，保证点登录时是现成的
setInterval(warm, 5 * 60 * 1000).unref();

function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// ---------------- 窗口登录：独立 Chrome 窗口 ----------------
let loginChrome = null;
async function startLogin() {
  if (loginState.state === 'waiting') return;
  loginState = { state: 'waiting', since: Date.now() };
  let chrome, b;
  try {
    chrome = loginChrome = await launchChrome({ profileDir: PROFILE, port: 9300 + Math.floor(Math.random() * 600), url: 'https://my.westlake.edu.cn/' });
    b = await connect(chrome.wsUrl);
    const deadline = Date.now() + 10 * 60 * 1000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 1500));
      if (chrome.proc.exitCode !== null) throw Object.assign(new Error('登录窗口被关掉了'), { code: 'window_closed' });
      const { cookies } = await b.send('Storage.getCookies');
      const mine = cookies.filter(c => 'my.westlake.edu.cn'.endsWith(c.domain.replace(/^\./, '')));
      const uid = mine.find(c => c.name === 'SY_UID')?.value;
      if (!uid || !mine.some(c => c.name === 'SY_ACCESS_TOKEN')) continue;
      // 用这份 cookie 实际调一次接口，确认能用
      const candidate = { cookies: mine.map(c => ({ name: c.name, value: c.value })), uid, savedAt: Date.now() };
      try {
        const testApi = P.makeClient(new P.Jar(candidate.cookies));
        await testApi.get('/service/organization/personal-setting/info');
      } catch { continue; }
      fast.writeSso(cookies);
      useSession(candidate); saveSession();
      loginState = { state: 'idle' };
      console.log('[login] 成功');
      return;
    }
    throw Object.assign(new Error('10 分钟内没有完成登录'), { code: 'timeout' });
  } catch (e) {
    loginState = { state: 'error', code: e.code || 'failed', message: e.message };
    console.log('[login] 失败：', e.message);
  } finally {
    try { b?.close(); } catch {}
    try { chrome?.proc.kill(); } catch {}
    loginChrome = null;
  }
}

// ---------------- 数据聚合 ----------------
async function summary(force, lang) {
  const api = apis[lang];
  if (!api) throw new P.AuthError('未登录');
  const c = cache[lang];
  if (!force && c && Date.now() - c.at < 60_000) return c.data;
  if (inflight[lang]) return inflight[lang];
  return inflight[lang] = fetchSummary(api, lang).finally(() => { inflight[lang] = null; });
}
async function fetchSummary(api, lang) {
  const uid = session.uid, gen = sessGen;
  const parts = { profile: P.profile(api, uid), stats: P.stats(api), affairs: P.affairs(api),
                  announcements: P.announcements(api), activities: P.activities(api, uid) };
  const keys = Object.keys(parts);
  const res = await Promise.allSettled(Object.values(parts));
  const authFail = res.find(r => r.status === 'rejected' && r.reason instanceof P.AuthError);
  if (gen !== sessGen) throw new P.AuthError('账号已切换');
  if (authFail) { dropSession(authFail.reason.message); throw authFail.reason; }
  const data = { fetchedAt: Date.now() };
  res.forEach((r, i) => { data[keys[i]] = r.status === 'fulfilled' ? { ok: true, data: r.value } : { ok: false, error: String(r.reason?.message || r.reason) }; });
  cache[lang] = { at: Date.now(), data };
  return data;
}

// ---------------- 教务缓存 ----------------
async function amsCached(key, fn, refresh) {
  const c = amsCache.get(key);
  if (!refresh && c && Date.now() - c.at < 5 * 60e3) return c.data;
  const gen = sessGen, agen = ams.gen;
  const data = await fn();
  if (gen !== sessGen || agen !== ams.gen) throw new AmsAuthError('账号已切换，请刷新页面');
  amsCache.set(key, { at: Date.now(), data });
  return data;
}

// 核对教务系统登录的是不是主页登录的这个人（教务登录名 = 学号 = 门户的 code）。
// 对不上就丢掉教务会话、用这次的统一认证重新进一次；还对不上就拒绝，绝不把别人的教务数据给出去。
let ownerCheck = null;
async function ensureAmsOwner() {
  if (ams.verifiedUid && ams.verifiedUid === session?.uid) return;
  if (ownerCheck) return ownerCheck;
  ownerCheck = (async () => {
    const uid = session.uid, gen = sessGen;
    const want = cache.zh?.data?.profile?.data?.code || cache.en?.data?.profile?.data?.code || (await P.profile(apis.zh, uid)).code;
    if (!want) throw new AmsAuthError('拿不到主页登录的学号，请重新登录');
    let got = await ams.loginName().catch(() => null);
    if (got !== want) { ams.clear(); await ams.acquire(); got = await ams.loginName().catch(() => null); }
    if (gen !== sessGen) throw new AmsAuthError('账号已切换，请刷新页面');
    if (got !== want) { ams.clear(); console.log('[ams] 教务系统登录的账号和主页不一致，已丢弃'); throw new AmsAuthError('教务系统登录的账号和主页不一致，请退出后重新登录'); }
    ams.verifiedUid = uid;
  })().finally(() => { ownerCheck = null; });
  return ownerCheck;
}

// ---------------- 保活 ----------------
// 实测 TK_EXP（约登录后 15 分钟）过了接口照样能用，但网关会话闲置久了大概率会被回收，
// 所以每 5 分钟轻轻调一次接口。真失效了就清掉会话，页面会提示重新登录。
setInterval(async () => {
  if (!apis.zh) return;
  try { await apis.zh.get('/service/organization/personal-setting/info'); }
  catch (e) { if (e instanceof P.AuthError) dropSession('保活失败：' + e.message); }
}, 5 * 60 * 1000).unref();

// ---------------- HTTP ----------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
               '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  // 只接受本机页面的请求，挡住别的网站借浏览器来调本地接口
  const host = req.headers.host || '';
  const origin = req.headers.origin;
  if (PUBLIC) {
    if (req.method !== 'GET' && (!origin || new URL(origin).host !== host)) { res.writeHead(403); return res.end(); }
  } else {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) { res.writeHead(403); return res.end(); }
    if (req.method !== 'GET' && origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) { res.writeHead(403); return res.end(); }
  }

  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/status') {
      return json(res, 200, { loggedIn: !!session, user: userTag(), login: loginState, fast: fast.state, windowLogin: WINDOW_LOGIN });
    }
    if (url.pathname === '/api/login/prepare' && req.method === 'POST') {
      if (!session) fast.prepare().catch(e => console.log('[fast] 预热失败：', e.message));
      return json(res, 202, { state: fast.state });
    }
    if (url.pathname === '/api/login/password' && req.method === 'POST') {
      if (!/application\/json/.test(req.headers['content-type'] || '')) { res.writeHead(415); return res.end(); }
      const body = await readJson(req).catch(() => null);
      const username = typeof body?.username === 'string' ? body.username.trim() : '';
      const password = typeof body?.password === 'string' ? body.password : '';
      if (!username || !password) return json(res, 400, { ok: false, code: 'missing' });
      const t0 = Date.now();
      const r = await fast.submit({ username, password, captcha: typeof body.captcha === 'string' ? body.captcha.trim() : '' });
      if (r.timeline) console.log('[fast] 时间线：\n  ' + r.timeline.join('\n  '));
      if (r.ok) {
        useSession(r.session); saveSession(); console.log(`[fast] 登录成功，总用时 ${Date.now() - t0}ms`);
        // 前端马上就会来要首页数据，先开始取
        summary(true, body.lang === 'en' ? 'en' : 'zh').catch(() => {});
        return json(res, 200, { ok: true });
      }
      console.log(`[fast] 登录未完成：${r.code}`);
      return json(res, 200, r);
    }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      if (!WINDOW_LOGIN) return json(res, 409, { error: 'window login unavailable' });
      startLogin();
      return json(res, 202, { login: loginState });
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      dropSession('用户退出', { byUser: true });
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/summary') {
      try { return json(res, 200, await summary(url.searchParams.has('refresh'), url.searchParams.get('lang') === 'en' ? 'en' : 'zh')); }
      catch (e) { return json(res, e instanceof P.AuthError ? 401 : 502, { error: e.message }); }
    }
    if (url.pathname === '/api/avatar') {
      if (!apis.zh) { res.writeHead(401); return res.end(); }
      const a = await P.avatar(apis.zh, session.uid).catch(() => null);
      if (!a) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': a.type, 'Cache-Control': 'private, max-age=3600' });
      return res.end(a.buf);
    }
    // ---------- 教务系统 ----------
    if (url.pathname.startsWith('/api/ams/')) {
      if (!session) return json(res, 401, { error: '未登录' });
      // 页面是在别人登录时打开的（中途换了人）：拒绝，让页面刷新
      const tag = req.headers['x-wh-user'];
      if (tag && tag !== userTag()) return json(res, 409, { error: '账号已切换，请刷新页面', code: 'user_changed' });
      const r = url.pathname.slice(9), q = url.searchParams;
      const send = async fn => {
        const requestGen = sessGen;
        try { await ensureAmsOwner(); return json(res, 200, await fn()); }
        catch (e) {
          if (e.code === 'relogin_required') {
            if (requestGen !== sessGen) return json(res, 409, { error: '账号已切换，请刷新页面', code: 'user_changed' });
            dropSession('选课系统令牌缺失', { byUser: true });
            return json(res, 401, { error: '请在主页重新登录', code: 'relogin_required' });
          }
          return json(res, e instanceof AmsAuthError ? 401 : 502, { error: e.message, code: e.code || null });
        }
      };
      if (r === 'overview') return send(() => amsCached('overview', () => ams.overview(), q.has('refresh')));
      if (r === 'timetable') return send(() => amsCached('tt:' + (q.get('semester') || ''), () => ams.timetable(q.get('semester')), q.has('refresh')));
      if (r === 'student') return send(() => amsCached('student', () => ams.studentInfo(), q.has('refresh')));
      if (r === 'exams') { const lang = q.get('lang') === 'en' ? 'en' : 'zh'; return send(() => amsCached('exams:' + lang, () => ams.exams(lang), q.has('refresh'))); }
      if (r === 'cs/turns') return send(() => ams.csTurns());
      if (r === 'cs/selected') return send(() => ams.csSelected(Number(q.get('turn'))));
      if (r === 'cs/lessons') return send(() => ams.csLessons(Number(q.get('turn'))));
      if (r === 'cs/config') return send(() => ams.csConfig(Number(q.get('turn'))));
      if (r === 'cs/retake') return send(() => ams.csRetake(Number(q.get('turn'))));
      if (r === 'cs/favorites') return send(() => ams.csFavorites(Number(q.get('turn'))));
      if (r === 'cs/counts') return send(() => ams.csCounts(Number(q.get('turn'))));
      if (r === 'cs/syllabus') { const id = Number(q.get('lesson')); if (!id) return json(res, 400, { error: '参数不对' }); return send(() => ams.syllabus(id)); }
      if (r === 'cs/syllabus-file') {
        const id = Number(q.get('lesson')); if (!id) return json(res, 400, { error: '参数不对' });
        try {
          await ensureAmsOwner();
          const f = await ams.syllabusFile(id, q.get('lang') === 'en' ? 'en' : 'zh');
          if (!f) return json(res, 404, { error: '没有大纲文件' });
          // 只把 PDF / 图片内嵌显示；其他类型一律当附件下载，避免把别的网页内容放到本站下面
          const safe = /^(application\/pdf|image\/(png|jpeg|gif|webp))\b/i.test(f.type);
          const disp = q.has('download') || !safe ? 'attachment' : 'inline';
          res.writeHead(200, { 'Content-Type': safe ? f.type : 'application/octet-stream', 'Content-Length': f.buf.length, 'Cache-Control': 'private, max-age=600',
            'Content-Disposition': `${disp}; filename="syllabus.pdf"; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'X-Content-Type-Options': 'nosniff' });
          return res.end(f.buf);
        } catch (e) { return json(res, e instanceof AmsAuthError ? 401 : 502, { error: e.message }); }
      }
      if (r === 'cs/packs') return send(() => ams.csPacks(Number(q.get('turn'))));
      if (r === 'cs/group-counts') return send(() => ams.csGroupCounts(Number(q.get('lesson'))));
      if (r === 'cs/drop-plan') return send(() => ams.dropPlan(Number(q.get('turn')), Number(q.get('lesson'))));
      if ((r === 'cs/fav-add' || r === 'cs/fav-remove') && req.method === 'POST') {
        if (!/application\/json/.test(req.headers['content-type'] || '')) { res.writeHead(415); return res.end(); }
        const body = await readJson(req).catch(() => null);
        const turn = Number(body?.turn);
        if (!turn) return json(res, 400, { error: '参数不对' });
        if (r === 'cs/fav-add') {
          const items = Array.isArray(body.items) ? body.items.map(x => ({ lesson: Number(x?.lesson), group: x?.group == null ? null : Number(x.group) })) : null;
          if (!items?.length || items.some(x => !x.lesson)) return json(res, 400, { error: '参数不对' });
          console.log(`[ams] 收藏 turn=${turn} items=${JSON.stringify(items)}`);
          return send(() => ams.csFavAdd(turn, items, body.pack == null ? null : Number(body.pack)));
        }
        if (!Number(body.lesson)) return json(res, 400, { error: '参数不对' });
        console.log(`[ams] 取消收藏 turn=${turn} lesson=${body.lesson}`);
        return send(() => ams.csFavRemove(turn, Number(body.lesson)));
      }
      if ((r === 'cs/add' || r === 'cs/drop') && req.method === 'POST') {
        if (!/application\/json/.test(req.headers['content-type'] || '')) { res.writeHead(415); return res.end(); }
        const body = await readJson(req).catch(() => null);
        const turn = Number(body?.turn);
        if (!turn) return json(res, 400, { error: '参数不对' });
        if (r === 'cs/add') {
          const items = Array.isArray(body.items) ? body.items.map(x => ({ lesson: Number(x?.lesson), group: x?.group == null ? null : Number(x.group) })) : null;
          if (!items?.length || items.some(x => !x.lesson)) return json(res, 400, { error: '参数不对' });
          const pack = body.pack == null ? null : Number(body.pack);
          console.log(`[ams] 选课 turn=${turn} pack=${pack} items=${JSON.stringify(items)}`);
          return send(async () => { const out = await ams.csAdd(turn, items, pack); console.log('[ams] 结果', JSON.stringify(out)); return out; });
        }
        const lesson = Number(body.lesson);
        if (!lesson) return json(res, 400, { error: '参数不对' });
        console.log(`[ams] 退课 turn=${turn} lesson=${lesson}`);
        return send(async () => { const out = await ams.csDrop(turn, lesson); console.log('[ams] 结果', JSON.stringify(out)); return out; });
      }
      return json(res, 404, { error: 'not found' });
    }
    // 静态文件
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = join(HERE, 'public', p.replace(/\.\.+/g, ''));
    if (file.startsWith(join(HERE, 'public')) && existsSync(file) && statSync(file).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      return res.end(readFileSync(file));
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    console.error(e);
    json(res, 500, { error: e.message });
  }
});

server.listen(PORT, BIND, () => {
  console.log(`西湖学生主页: http://${BIND}:${PORT}/  （会话: ${session ? '已登录' : '未登录'}${PUBLIC ? '，服务器模式' : ''}）`);
  console.log(`数据目录: ${DATA}`);
  if (!findChrome()) console.log('⚠ 找不到 Chrome，登录会失败：请安装 Google Chrome，或设置 CHROME_BIN');
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { loginChrome?.proc.kill(); } catch {} fast.close(); process.exit(0); });
