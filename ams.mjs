// 教务系统（ams.westlake.edu.cn）：用统一认证的登录凭证（sso.json）在后台无头浏览器里走一遍 CAS，
// 拿到教务系统自己的会话 cookie，之后由后端直接调用教务系统的接口。
import { launchChrome, connect } from './cdp.mjs';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'https://ams.westlake.edu.cn';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export class AmsAuthError extends Error {}

export class Ams {
  constructor({ dataDir, loadSso }) {
    this.file = join(dataDir, 'ams.json');
    this.profileDir = join(dataDir, 'chrome-ams');
    this.loadSso = loadSso;          // () => 统一认证 cookie 列表（带 domain 等完整字段）
    this.cookies = new Map();
    try { for (const c of JSON.parse(readFileSync(this.file, 'utf8')).cookies) this.cookies.set(c.name, c.value); } catch {}
    this.csToken = null; this.csTokenAt = 0;
  }

  save() { writeFileSync(this.file, JSON.stringify({ cookies: [...this.cookies].map(([name, value]) => ({ name, value })), savedAt: Date.now() }), { mode: 0o600 }); }
  // 换人或退出时把和这个人有关的东西全部忘掉：学生编号、选课令牌、各种按人缓存的数据
  // （之前只清了 cookie，学生编号还留着上一个人的，换号登录后选课系统会报“登录用户不符”）
  reset() {
    this.gen = (this.gen || 0) + 1;   // 代号：重置前发出的请求回来时，不再把结果写进新的状态
    this.verifiedUid = null;
    this.cookies = new Map(); this.csToken = null; this.csTokenAt = 0;
    this.sid = null; this.pid = null; this._lastAddDrop = 0;
    for (const k of ['_lessons', '_turnSel', '_packs', '_syl', '_ttSyl', '_semOfTurn', '_simple']) this[k] = null;
  }
  clear() { this.reset(); try { rmSync(this.file, { force: true }); } catch {} }

  // ---------- 用统一认证凭证换教务系统会话 ----------
  async acquire() {
    if (this.acquiring) return this.acquiring;
    this.acquiring = (async () => {
      const gen = this.gen;
      const sso = this.loadSso();
      if (!sso.length) throw new AmsAuthError('没有统一认证登录凭证，请先在主页登录');
      mkdirSync(this.profileDir, { recursive: true, mode: 0o700 });
      const tmp = mkdtempSync(join(this.profileDir, 'run-'));
      let chrome, b;
      try {
        chrome = await launchChrome({ profileDir: tmp, port: 9800 + Math.floor(Math.random() * 90), headless: true, lang: 'zh-CN' });
        b = await connect(chrome.wsUrl);
        await b.send('Storage.setCookies', { cookies: sso });
        const { targetId } = await b.send('Target.createTarget', { url: 'about:blank' });
        const { sessionId: s } = await b.send('Target.attachToTarget', { targetId, flatten: true });
        await b.send('Network.enable', {}, s);
        await b.send('Network.setBlockedURLs', { urls: ['*.png', '*.jpg', '*.gif', '*.svg', '*.woff', '*.woff2', '*.ttf'] }, s);
        await b.send('Page.navigate', { url: BASE + '/student/for-std/course-table' }, s);
        const deadline = Date.now() + 30000; let url = '';
        while (Date.now() < deadline) {
          await sleep(300);
          const { result } = await b.send('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, s).catch(() => ({ result: {} }));
          url = result.value || url;
          if (url.startsWith(BASE + '/') && !/\/sso\//.test(url)) {
            const { cookies } = await b.send('Storage.getCookies');
            if (gen !== this.gen) throw new AmsAuthError('账号已切换，请重试');   // 期间换了人：这份会话作废
            this.reset();
            this.cookies = new Map(cookies.filter(c => c.domain.replace(/^\./, '').endsWith('ams.westlake.edu.cn')).map(c => [c.name, c.value]));
            this.save();
            return;
          }
          // 停在统一认证的登录表单上：凭证已过期
          if (/iam\.westlake\.edu\.cn\/ac\//.test(url)) {
            const hasForm = await b.send('Runtime.evaluate', { expression: '!!document.querySelector("input[type=password]")', returnByValue: true }, s).catch(() => ({ result: {} }));
            if (hasForm.result.value) throw new AmsAuthError('统一认证登录已过期，请在主页重新登录');
          }
        }
        throw new AmsAuthError('进入教务系统超时（停在 ' + url.replace(/[?#].*/, '') + '）');
      } finally {
        try { b?.close(); } catch {}
        try { chrome?.proc.kill(); } catch {}
        setTimeout(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} }, 1500);
      }
    })();
    try { return await this.acquiring; } finally { this.acquiring = null; }
  }

  // 登录刚成功时，借用那个已经登录了统一认证的后台浏览器顺路进一次教务系统，拿教务会话
  async collectFrom(b) {
    const { targetId } = await b.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: s } = await b.send('Target.attachToTarget', { targetId, flatten: true });
    await b.send('Page.navigate', { url: BASE + '/student/for-std/course-table' }, s);
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      await sleep(300);
      const { result } = await b.send('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, s).catch(() => ({ result: {} }));
      if ((result.value || '').startsWith(BASE + '/') && !/\/sso\//.test(result.value)) {
        const { cookies } = await b.send('Storage.getCookies');
        this.reset();
        this.cookies = new Map(cookies.filter(c => c.domain.replace(/^\./, '').endsWith('ams.westlake.edu.cn')).map(c => [c.name, c.value]));
        this.save();
        return true;
      }
    }
    return false;
  }

  // ---------- 请求 ----------
  // locale：教务系统按 user_locale cookie 决定页面语言（和用户在教务系统里的设置无关），解析网页时固定指定语言
  async request(path, { method = 'GET', body, headers = {}, raw = false, retry = true, locale = null } = {}) {
    if (!this.cookies.size) await this.acquire();
    const gen = this.gen;
    const jar = new Map(this.cookies); if (locale) jar.set('user_locale', locale);
    const res = await fetch(BASE + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(20000),
      headers: { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), 'User-Agent': UA, Accept: 'application/json, text/html',
                 ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (gen !== this.gen) throw new AmsAuthError('账号已切换，请重试');
    for (const line of res.headers.getSetCookie?.() || []) { const [p] = line.split(';'); const i = p.indexOf('='); const k = p.slice(0, i).trim(); if (i > 0 && k !== 'user_locale') this.cookies.set(k, p.slice(i + 1).trim()); }
    const loc = res.headers.get('location') || '';
    const expired = (res.status >= 300 && res.status < 400 && /sso\/login|iam\.westlake|cas/.test(loc)) || res.status === 401;
    if (expired) {
      if (!retry) throw new AmsAuthError('教务系统会话失效');
      this.cookies.clear(); await this.acquire();
      return this.request(path, { method, body, headers, raw, retry: false, locale });
    }
    if (raw) return res;
    const text = await res.text();
    if (!res.ok && !(res.status >= 300 && res.status < 400)) throw new Error(`教务系统返回 ${res.status}`);
    return { status: res.status, location: loc, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  }
  get(path, locale = null) { return this.request(path, { locale }); }

  // 教务系统当前登录的是谁（登录名就是学号），用来和主页登录的人核对
  async loginName() {
    const r = await this.get('/portal-service/api/v1/poa/sys-auth/account/get-by-login-name');
    return r.json?.data?.loginName || null;
  }

  // ---------- 数据 ----------
  async studentId() {
    if (this.sid) return this.sid;
    const r = await this.request('/student/for-std/student-info', { raw: true });
    const m = (r.headers.get('location') || '').match(/\/info\/(\d+)/);
    if (!m) throw new Error('拿不到教务学生编号');
    return (this.sid = Number(m[1]));
  }

  async semesters() {
    const html = (await this.get('/student/for-std/course-table', 'zh')).text;
    const m = html.match(/var semesters = JSON\.parse\(\s*'([\s\S]*?)'\s*\)/);
    if (!m) throw new Error('解析学期列表失败');
    const list = JSON.parse(m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
    return list.map(x => ({ id: x.id, nameZh: x.nameZh, nameEn: x.nameEn, start: x.startDate, end: x.endDate, weekStartOnSunday: !!x.weekStartOnSunday }))
               .sort((a, b) => a.start < b.start ? 1 : -1);
  }

  async overview() {
    const [home, open, menus] = await Promise.all([
      this.get('/portal-service/api/v1/home/index?identity=STUDENT'),
      this.get('/portal-service/api/v1/home/get-open-switch?identity=STUDENT'),
      this.get('/portal-service/api/v1/common/home/get-all-menus?identity=STUDENT').catch(() => null),
    ]);
    const h = home.json?.data || {};
    const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);   // 北京时间的“今天”
    // 事项名称和链接取教务系统自己的菜单（按权限码对应），不在菜单里的才用通用名称
    const byPerm = new Map((menus?.json?.data || []).filter(m => m.permCode && m.href).map(m => [m.permCode, m]));
    const items = (open.json?.data || []).filter(x => !x.endDateTime || x.endDateTime >= today).map(x => {
      const m = byPerm.get(x.permCode);
      const isSelect = x.permCode === 'for-std-course-select:menu';
      return { zh: m?.nameZh || m?.menuNameZh || '教务事项', en: m?.nameEn || m?.menuNameEn || 'Academic task',
               url: isSelect ? '#select' : (m?.href || BASE + '/home/'), start: x.startDateTime, end: x.endDateTime };
    });
    // 门户首页只给中文学期名：先在课表的学期列表里找英文名，找不到按教务系统的命名规律换算
    // （第1学期=秋季、第2学期=春季、第3学期=夏季、第4学期=冬季，学年为 当年-次年）
    let semesterEn = null;
    if (h.currentSemester) {
      semesterEn = (await this.semesters().catch(() => [])).find(x => x.nameZh === h.currentSemester)?.nameEn || null;
      const m = !semesterEn && h.currentSemester.match(/^(\d{4})年第([1-4])学期$/);
      if (m) semesterEn = `${m[1]}-${Number(m[1]) + 1} ${['Fall', 'Spring', 'Summer', 'Winter'][m[2] - 1]} Term`;
    }
    return { semester: h.currentSemester || null, semesterEn, week: Number(h.weekIndex) || null, lastWeek: Number(h.lastWeekIndex) || null, inSemester: !!h.isInSemester, open: items };
  }

  async timetable(semesterId) {
    const sems = await this.semesters();
    const today = new Date().toISOString().slice(0, 10);
    const load = async sem => (await this.get(`/student/for-std/course-table/semester/${sem.id}/print-data?semesterId=${sem.id}&hasExperiment=true`)).json?.studentTableVms?.[0] || {};
    let sem = sems.find(x => x.id === Number(semesterId)), vm;
    if (sem) vm = await load(sem);
    else {
      // 默认：正在进行的学期；没有的话依次试下一个学期、最近的过去学期，取第一个有课的
      const now = sems.filter(x => x.start <= today && today <= x.end);
      const next = sems.filter(x => x.start > today).reverse().slice(0, 1);
      const past = sems.filter(x => x.end < today);
      const cands = [...now, ...next, ...past].slice(0, 5);
      for (const c of cands) { const v = await load(c); if (!sem) { sem = c; vm = v; } if ((v.activities || []).length) { sem = c; vm = v; break; } }
      if (!sem) { sem = sems[0]; vm = await load(sem); }
    }
    const acts = (vm.activities || []).map(a => ({
      lessonId: a.lessonId, code: a.courseCode, name: a.courseName, credits: a.credits,
      weekday: a.weekday, startUnit: a.startUnit, endUnit: a.endUnit, startTime: a.startTime, endTime: a.endTime,
      weeks: a.weekIndexes || [], weeksStr: a.weeksStr, room: a.room, campus: a.campus,
      teachers: (a.teachers || []).filter(Boolean).map(t => t.replace(/\(\d+\)$/, '')), type: a.courseType?.nameZh?.replace(/_$/, '') || '',
    }));
    // 每门课有没有教学大纲：和教务系统课表页一样取 get-data（带 searchTeachingSyllabus）
    const { syl, meta } = await this.ttSyllabus(sem.id).catch(() => ({ syl: new Map(), meta: new Map() }));
    for (const a of acts) {
      const x = syl.get(a.lessonId); a.syl = x ? (x.file ? 'file' : 'page') : null;
      const m = meta.get(a.lessonId); a.nameEn = m?.nameEn || null; a.typeEn = m?.typeEn || null;   // 打印用的课表数据只有中文，英文名从这里补
    }
    return { semesters: sems.map(({ id, nameZh, nameEn, start, end }) => ({ id, nameZh, nameEn, start, end })), semester: sem, credits: vm.credits ?? null, activities: acts };
  }

  async personId() {
    if (this.pid) return this.pid;
    const html = (await this.get('/student/for-std/course-table', 'zh')).text;
    const m = html.match(/personId\s*=\s*(\d+)/);
    if (!m) throw new Error('拿不到教务人员编号');
    return (this.pid = Number(m[1]));
  }

  // 课表里各门课的大纲情况：lessonId -> { file: 文件信息 | null }；只记有大纲的
  async ttSyllabus(semesterId) {
    this._ttSyl = this._ttSyl || new Map();
    const r = await this.get(`/student/for-std/course-table/get-data?bizTypeId=2&semesterId=${Number(semesterId)}&dataId=${await this.personId()}&searchTeachingSyllabus=true`);
    const map = new Map(), meta = new Map();
    for (const l of r.json?.lessons || []) {
      meta.set(l.id, { nameEn: l.course?.nameEn || null, typeEn: l.courseType?.nameEn || null });
      if (!l.hasTeachingSyllabus) continue;
      const v = { file: !l.hasTeachingStructuredDocument && l.teachingSyllabusFileInfo?.openKey ? l.teachingSyllabusFileInfo : null };
      map.set(l.id, v); this._ttSyl.set(l.id, v);
    }
    return { syl: map, meta };
  }

  async studentInfo() {
    const sid = await this.studentId();
    const pairs = html => [...html.matchAll(/content-item-label"><span>([^<]*)<\/span>[\s\S]*?content-item-value">\s*<div class="no-detail-info">([\s\S]*?)<\/div>/g)]
      .map(m => [m[1].trim(), m[2].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()]);
    const [zh, en] = await Promise.all(['zh', 'en'].map(l => this.get(`/student/for-std/student-info/info/${sid}`, l).then(r => pairs(r.text)).catch(() => [])));
    // 只取学业相关字段；证件号、电话、住址、家庭成员这类隐私信息一概不取
    const KEYS = ['姓名', '姓名拼音', '学号', '学院', '专业', '所在年级', '层次', '学生类别', '学制', '学习方式', '培养方案', '学籍状态', '是否在籍', '是否在校', '书院', '校区', '入学日期', '预计毕业日期'];
    const sameShape = en.length === zh.length;
    const out = {};
    zh.forEach(([k, v], i) => {
      if (!KEYS.includes(k) || out[k] || !v || v === '--') return;
      const ve = sameShape ? en[i][1] : null;
      out[k] = { zh: v.replace(/^[A-Z]+: /, ''), en: ve && ve !== '--' ? ve.replace(/^[A-Z]+: /, '') : null };
    });
    return out;
  }

  async exams(lang = 'zh') {
    const html = (await this.get('/student/for-std/exam-arrange', lang)).text;
    const strip = x => x.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
    const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/g)].map(t => t[0]);
    const out = [];
    for (const t of tables) {
      const head = [...t.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(m => strip(m[1]));
      for (const row of t.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
        const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => strip(m[1]));
        if (cells.length && cells.some(Boolean) && !(cells.length === 1 && /^(暂无|No )/i.test(cells[0]))) out.push(head.length === cells.length ? Object.fromEntries(head.map((h, i) => [h || `#${i}`, cells[i]])) : { _: cells.join(' · ') });
      }
    }
    return { exams: out, parsed: tables.length > 0 || /暂无|No /.test(html) };
  }

  // ---------- 选课（course-selection-api） ----------
  async csToken_() {
    if (this.csToken && Date.now() - this.csTokenAt < 15 * 60e3) return this.csToken;
    const html = (await this.get('/student/for-std/course-select')).text;
    const m = html.match(/course-selection\/\?token=([^'"&]+)/);
    if (!m) throw Object.assign(new AmsAuthError('拿不到选课系统令牌'), { code: 'relogin_required' });
    this.csToken = decodeURIComponent(m[1]); this.csTokenAt = Date.now();
    return this.csToken;
  }
  async cs(path, body, retry = true) {
    const token = await this.csToken_();
    const r = await this.request('/course-selection-api/api/v1/student/course-select' + path, { method: body === undefined ? 'GET' : 'POST', body, headers: { Authorization: token } }).catch(e => ({ error: e }));
    const bad = r.error || !r.json || (r.json.result !== 0 && /token|登录|login|过期|expired/i.test(r.json.message || ''));
    if (bad && retry) { this.csToken = null; return this.cs(path, body, false); }
    if (r.error) throw r.error;
    if (!r.json) throw new Error('选课系统返回异常');
    if (r.json.result !== 0) throw new Error(r.json.message || '选课系统返回错误');
    return r.json.data;
  }

  async csTurns() {
    const sid = await this.studentId();
    const turns = await this.cs(`/open-turns/${sid}`);
    // 学期英文名：选课配置里带着（教务系统的轮次名没有英文，前端按格式翻译）
    const semEn = await Promise.all((turns || []).map(t => this.turnSelect(t.id).then(x => x?.semester?.nameEn || null).catch(() => null)));
    // 选课规则：选课系统按 x-user-locale 返回对应语言，再取一份英文
    const enTurns = await this.request(`/course-selection-api/api/v1/student/course-select/open-turns/${sid}`, { headers: { Authorization: await this.csToken_(), 'x-user-locale': 'en' } })
      .then(r => new Map((r.json?.data || []).map(x => [x.id, x]))).catch(() => new Map());
    return (turns || []).map((t, i) => ({
      id: t.id, name: t.name, semesterName: t.semesterName, semesterNameEn: semEn[i], bulletin: t.bulletin, allowEnter: t.allowEnter, disallowReasons: t.disallowReasons || [],
      open: t.openDateTimeRange, select: t.selectDateTimeRange, drop: t.dropDateTimeRange, rules: t.addRulesText || [],
      rulesEn: (enTurns.get(t.id)?.addRulesText || []).map(x => String(x).replace(/\{0\}/g, 'course of this kind').replace(/\s+$/, '')), showCount: !!t.turnMode?.showCount,
    }));
  }

  async turnSelect(turnId) {
    this._turnSel = this._turnSel || new Map();
    const c = this._turnSel.get(Number(turnId));
    if (c && Date.now() - c.at < 10 * 60e3) return c.data;
    const data = await this.cs(`/${await this.studentId()}/turn/${turnId}/select`);
    this._turnSel.set(Number(turnId), { at: Date.now(), data });
    return data;
  }

  // 这一轮选课对应的学期：选课配置里直接带着学期编号；万一没有，再按学期名去课表的学期列表里找
  async semIdForTurn(turnId) {
    const sel = await this.turnSelect(turnId).catch(() => null);
    if (sel?.semester?.id) return sel.semester.id;
    const turn = (await this.csTurns()).find(t => t.id === Number(turnId));
    if (!turn) throw new Error('这一轮选课不存在或已关闭');
    return (await this.semesters()).find(s => s.nameZh === turn.semesterName)?.id ?? null;
  }

  lesson_(l) {
    const g = (l.scheduleGroups || []);
    return {
      id: l.id, code: l.code, name: l.course?.nameZh || l.nameZh, nameEn: l.course?.nameEn || null, courseCode: l.course?.code,
      credits: l.course?.credits, teachers: (l.teachers || []).map(t => ({ zh: t.nameZh, en: t.nameEn })),
      type: { id: l.courseType?.id, zh: l.courseType?.nameZh, en: l.courseType?.nameEn }, dept: { id: l.openDepartment?.id, zh: l.openDepartment?.nameZh, en: l.openDepartment?.nameEn },
      exam: { zh: l.examMode?.nameZh, en: l.examMode?.nameEn }, lang: { zh: l.teachLang?.nameZh, en: l.teachLang?.nameEn },
      time: { zh: l.dateTimePlace?.textZh || '', en: l.dateTimePlace?.textEn || '' }, limit: l.limitCount, campus: l.campus?.nameZh,
      remark: l.selectionRemark || l.scheduleRemark || null,
      groups: g.length, pack: !!l.coursePack, coursePackAssoc: l.coursePackAssoc ?? null,
      courseId: l.course?.id ?? null, hasTs: !!l.hasTs, hasCs: !!l.hasCs,
      groupList: [...g].sort((a, b) => (a.no ?? 0) - (b.no ?? 0)).map(x => ({ id: x.id, no: x.no, name: x.name, limit: x.limitCount, time: { zh: x.dateTimePlace?.textZh || '', en: x.dateTimePlace?.textEn || '' } })),
      schedules: g.flatMap(x => x.schedules || []).map(s => ({ weekday: s.weekday, start: s.startUnit, end: s.endUnit })),
    };
  }

  async csSelected(turnId) {
    const sid = await this.studentId();
    return (await this.cs(`/selected-lessons/${turnId}/${sid}`) || []).map(l => this.lesson_(l));
  }

  // 一次拉下这一轮全部教学班（约 250 个，0.4 秒），搜索和筛选都在浏览器里做
  async csLessons(turnId) {
    this._lessons = this._lessons || new Map();
    const c = this._lessons.get(Number(turnId));
    if (c && Date.now() - c.at < 10 * 60e3) return c.data;
    const sid = await this.studentId();
    const d = await this.cs(`/query-lesson/${sid}/${turnId}`, { turnId: Number(turnId), studentId: sid, semesterId: await this.semIdForTurn(turnId), pageNo: null, pageSize: null });
    const data = (d.lessons || []).map(l => this.lesson_(l));
    this._lessons.set(Number(turnId), { at: Date.now(), data });
    return data;
  }

  // 选课页的配置：这一轮开了哪些标签、节次时间、筛选项
  async csConfig(turnId) {
    const sid = await this.studentId();
    const [sel, qc] = await Promise.all([this.turnSelect(turnId), this.cs(`/query-condition/${turnId}`)]);
    const tt = sel?.turn?.turnTab || {};
    const tabs = [];
    if (tt.showAllCourseTab !== false) tabs.push({ key: 'all', zh: tt.allCourseTabName || '全部课程', en: 'All Courses' });
    if (tt.showRetakeTab) tabs.push({ key: 'retake', zh: tt.retakeTabName || '重修选课', en: 'Retake' });
    if (sel?.openCollection) tabs.push({ key: 'fav', zh: '我的收藏', en: 'Favorites' });
    // 教务系统这一轮还开了、但这里没做的标签：提示去教务系统看
    const OTHER = [['showPlanTab', 'planTabName', '培养方案', 'Program Plan'], ['showPublicCourseTab', 'publicCourseTabName', '公共课', 'Public Courses'],
                   ['showAcrossMajorTab', 'acrossMajorTabName', '跨专业', 'Cross-major'], ['showSelfDeptTab', 'selfDeptTabName', '本院系', 'My Department'],
                   ['showPublicCompulsoryTab', 'publicCompulsoryTabName', '公共必修', 'Public Compulsory'], ['showPlanLessonTab', 'planLessonTabName', '计划课程', 'Planned Courses']];
    const others = OTHER.filter(([f]) => tt[f]).map(([, n, zh, en]) => ({ zh: tt[n] || zh, en }));
    let units = [];
    if (sel?.timeTableLayoutId) {
      const lay = await this.cs(`/timetable-layout/${sel.timeTableLayoutId}`).catch(() => null);
      units = (lay?.courseUnitList || []).map(u => ({ n: u.indexNo, s: u.startTimeText, e: u.endTimeText, part: u.dayPart }));
    }
    const opt = a => (a || []).map(x => ({ id: x.id, zh: x.nameZh, en: x.nameEn || x.nameZh }));
    return { tabs, others, units, courseTypes: opt(qc?.courseTypes), depts: opt(qc?.openDepartments), campuses: opt(qc?.campuses), creditLimit: !!sel?.semesterCreditUpperLimit };
  }

  async csRetake(turnId) {
    const sid = await this.studentId();
    return (await this.cs(`/repaired-courses/${turnId}/${sid}`) || []).filter(c => c.courseSelectPassStatus !== 'TAKING')
      .map(c => ({ code: c.course?.code || c.code, zh: c.course?.nameZh || c.nameZh, en: c.course?.nameEn || c.nameEn, credits: c.course?.credits ?? c.credits }));
  }

  async csFavorites(turnId) {
    const sid = await this.studentId();
    return (await this.cs(`/collections/${sid}/${turnId}`) || []).map(l => this.lesson_(l));
  }

  // 教学大纲：教务系统里大多是老师上传的 PDF（中文版、英文版各一份）
  async syllabusData_(lessonId) {
    this._syl = this._syl || new Map();
    const c = this._syl.get(lessonId);
    if (c && Date.now() - c.at < 30 * 60e3) return c.data;
    const r = await this.get(`/student/for-std/lesson-search/get-teaching-syllabus-data/${lessonId}`);
    const data = r.json?.model || null;
    this._syl.set(lessonId, { at: Date.now(), data });
    return data;
  }
  async syllabus(lessonId) {
    lessonId = Number(lessonId);
    const tt = this._ttSyl?.get(lessonId);
    if (tt) return { lessonId, found: true, method: tt.file ? 'FILE_UPLOAD' : 'STRUCTURED', files: { zh: tt.file ? { name: tt.file.name, kb: Math.round((tt.file.bytes || 0) / 1024) } : null, en: null }, book: null, reference: null, textbooks: [] };
    const m = await this.syllabusData_(lessonId);
    const f = x => x?.openKey ? { name: x.name, kb: x.sizeOfKb ?? Math.round((x.bytes || 0) / 1024) } : null;
    const txt = (zh, en) => (zh || en) ? { zh: zh || en, en: en || zh } : null;
    return {
      lessonId, found: !!m, method: m?.syllabusInputMethod || null,
      files: { zh: f(m?.fileInfo), en: f(m?.enFileInfo) },
      book: txt(m?.bookZh, m?.bookEn), reference: txt(m?.referenceBookZh, m?.referenceBookEn),
      textbooks: (m?.textbooks || []).map(t => t?.nameZh || t?.name || t?.nameEn).filter(Boolean),
    };
  }
  // 按教学班编号在服务端找到文件再转发，不接受前端传来的文件 key
  async syllabusFile(lessonId, lang) {
    const tt = this._ttSyl?.get(Number(lessonId));
    const m = tt ? null : await this.syllabusData_(Number(lessonId));
    const fi = tt ? tt.file : lang === 'en' ? (m?.enFileInfo || m?.fileInfo) : (m?.fileInfo || m?.enFileInfo);
    if (!fi?.openKey) return null;
    const r = await this.request('/student/file/common/download-by-open-key/' + encodeURIComponent(fi.openKey), { raw: true });
    if (r.status !== 200) throw new Error('教务系统返回 ' + r.status);
    return { buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || fi.mimeType || 'application/octet-stream', name: fi.name || 'syllabus.pdf' };
  }

  // 全部教学班的已选人数（一次请求）
  async csCounts(turnId) {
    const ids = (await this.csLessons(turnId)).map(l => l.id);
    return this.csCount(ids);
  }

  async csCount(ids) {
    if (!ids.length) return {};
    const d = await this.cs('/std-count', { lessonIds: ids.map(Number) });
    return Object.fromEntries(Object.entries(d || {}).map(([k, v]) => [k, Number(String(v).split('-')[0]) || 0]));
  }

  // 选课 / 退课：提交请求后轮询结果（和教务系统自己的页面一样的流程）
  // 这一轮可选的“打包”：同一包里的每门课都要各选一个教学班，一起提交
  async csPacks(turnId) {
    this._packs = this._packs || new Map();
    const c = this._packs.get(Number(turnId));
    if (c && Date.now() - c.at < 10 * 60e3) return c.data;
    const sel = await this.turnSelect(turnId).catch(() => null);
    const data = sel?.packCourseSelect === false ? [] : (await this.cs(`/addable-course-packs/${turnId}`) || [])
      .map(p => ({ id: p.id, zh: p.nameZh, en: p.nameEn, lessons: (p.lessonAssocs || []).map(Number) }));
    this._packs.set(Number(turnId), { at: Date.now(), data });
    return data;
  }

  // 分组的已选人数
  async csGroupCounts(lessonId) {
    const d = await this.cs(`/schedule-group-std-count/${Number(lessonId)}`);
    return Object.fromEntries((d || []).map(x => [x.id, x.stdCount]));
  }

  throttle_() {
    const now = Date.now();
    if (this._lastAddDrop && now - this._lastAddDrop < 2000) throw new Error('操作太快了，请稍等两秒再试');
    this._lastAddDrop = now;
  }

  // 预检（和教务系统页面一样：打包选课、退课前先问一下能不能）
  async predicate_(path, body) {
    const sid = await this.studentId();
    const requestId = await this.cs(path, body);
    for (let i = 0; i < 20; i++) {
      await sleep(i < 5 ? 300 : 800);
      const r = await this.cs(`/predicate-response/${sid}/${requestId}`);
      if (!r) continue;
      if (!r.success || !r.result) throw new Error(r.errorMessage?.textZh || '教务系统预检失败');
      const messages = {};
      for (const [id, m] of Object.entries(r.result)) if (m) messages[id] = m;
      return messages;
    }
    throw new Error('教务系统预检没有返回结果，请稍后再试');
  }

  async waitResult_(requestId) {
    const sid = await this.studentId();
    for (let i = 0; i < 20; i++) {
      await sleep(i < 5 ? 400 : 1000);
      const r = await this.cs(`/add-drop-response/${sid}/${requestId}`);
      if (r) return { success: !!r.success, message: r.success ? null : (r.errorMessage?.textZh || r.errorMessage?.text || '失败'), messageEn: r.success ? null : (r.errorMessage?.textEn || null) };
    }
    return { success: false, pending: true, message: '教务系统还没给出结果，请稍后刷新已选课程确认' };
  }

  // 选课。items: [{ lesson, group }]；pack: 打包编号（打包选课时每门课各一个教学班）
  async csAdd(turnId, items, packId = null) {
    turnId = Number(turnId);
    const sid = await this.studentId();
    const all = new Map((await this.csLessons(turnId)).map(l => [l.id, l]));
    const packs = await this.csPacks(turnId);
    if (!Array.isArray(items) || !items.length || items.length > 10) throw new Error('参数不对');
    const dtos = items.map(it => {
      const l = all.get(Number(it.lesson));
      if (!l) throw new Error('找不到这个教学班');
      let g = l.groupList.length > 1 ? l.groupList.find(x => x.id === Number(it.group)) : l.groupList[0];
      if (l.groupList.length > 1 && !g) throw new Error(`「${l.name}」需要先选一个分组`);
      return { l, dto: { lessonAssoc: l.id, virtualCost: 0, scheduleGroupAssoc: g?.id ?? null } };
    });
    let pack = null;
    if (packId != null) {
      pack = packs.find(p => p.id === Number(packId));
      if (!pack) throw new Error('这个打包不存在或不可选');
      const courses = new Set(pack.lessons.map(id => all.get(id)?.courseCode).filter(Boolean));
      const picked = dtos.map(d => d.l.courseCode);
      if (dtos.some(d => !pack.lessons.includes(d.l.id))) throw new Error('所选教学班不属于这个打包');
      if (new Set(picked).size !== picked.length || picked.length !== courses.size) throw new Error('打包里的每门课都要各选一个教学班');
      for (const d of dtos) Object.assign(d.dto, { id: d.l.id, coursePackAssoc: pack.id });
    } else if (dtos.length !== 1) throw new Error('参数不对');
    else if (packs.some(p => p.lessons.includes(dtos[0].l.id))) { const e = new Error('这门课要和同一打包里的课一起选'); e.code = 'need_pack'; throw e; }

    this.throttle_();
    const body = { studentAssoc: sid, courseSelectTurnAssoc: turnId, requestMiddleDtos: dtos.map(d => d.dto), coursePackAssoc: pack?.id ?? null };
    if (pack) {
      const msgs = await this.predicate_('/add-predicate', body);
      const bad = Object.values(msgs).find(m => m.text !== 'ATTEND');
      if (bad) return { success: false, message: bad.textZh || bad.text, messageEn: bad.textEn || null };
      if (Object.keys(msgs).length) return { success: false, message: '和已选课程时间冲突，需要在教务系统里确认“冲突免听”后才能选', messageEn: 'Time clash: confirm “attend exemption” in the academic system to enroll.' };
    }
    return this.waitResult_(await this.cs('/add-request', body));
  }

  // 收藏（同步到教务系统的“我的收藏”）。和选课一样：分组课要带分组，打包课按打包一起收藏
  async csFavAdd(turnId, items, packId = null) {
    turnId = Number(turnId);
    const all = new Map((await this.csLessons(turnId)).map(l => [l.id, l]));
    if (!Array.isArray(items) || !items.length || items.length > 10) throw new Error('参数不对');
    const pack = packId == null ? null : (await this.csPacks(turnId)).find(p => p.id === Number(packId));
    if (packId != null && !pack) throw new Error('这个打包不存在或不可选');
    const lessons = items.map(it => {
      const l = all.get(Number(it.lesson));
      if (!l) throw new Error('找不到这个教学班');
      if (pack && !pack.lessons.includes(l.id)) throw new Error('所选教学班不属于这个打包');
      const g = l.groupList.length > 1 ? l.groupList.find(x => x.id === Number(it.group)) : null;
      if (l.groupList.length > 1 && !g) throw new Error(`「${l.name}」需要先选一个分组`);
      return { lessonId: l.id, scheduleGroupId: g?.id ?? null, virtualCost: null, coursePackId: pack?.id ?? null };
    });
    await this.cs('/collection-add', { studentId: await this.studentId(), semesterId: await this.semIdForTurn(turnId), lessons });
    return { success: true };
  }

  // 取消收藏：打包收藏的会连同同一打包里的一起取消（和教务系统一样）
  async favRemovePlan(turnId, lessonId) {
    const fav = await this.csFavorites(turnId);
    const l = fav.find(x => x.id === Number(lessonId));
    if (!l) throw new Error('这门课不在收藏里');
    const same = l.coursePackAssoc != null ? fav.filter(x => x.coursePackAssoc === l.coursePackAssoc) : [l];
    return { ids: same.map(x => x.id) };
  }
  async csFavRemove(turnId, lessonId) {
    const { ids } = await this.favRemovePlan(turnId, lessonId);
    await this.cs('/collection-remove', { studentId: await this.studentId(), semesterId: await this.semIdForTurn(turnId), lessons: ids.map(id => ({ lessonId: id })) });
    return { success: true, ids };
  }

  // 退课。打包选上的课会连同同一打包里的其他课一起退（和教务系统一样）
  async dropPlan(turnId, lessonId) {
    const selected = await this.csSelected(turnId);
    const l = selected.find(x => x.id === Number(lessonId));
    if (!l) throw new Error('这门课不在已选课程里');
    const pack = (await this.csPacks(turnId)).find(p => p.lessons.includes(l.id));
    if (!pack) return { ids: [l.id], pack: null, names: [l.name] };
    const same = selected.filter(x => pack.lessons.includes(x.id) && (x.coursePackAssoc ?? null) === (l.coursePackAssoc ?? null));
    return { ids: same.map(x => x.id), pack: pack.id, names: same.map(x => x.name) };
  }

  async csDrop(turnId, lessonId) {
    turnId = Number(turnId);
    const sid = await this.studentId();
    const plan = await this.dropPlan(turnId, lessonId);
    this.throttle_();
    const msgs = await this.predicate_('/drop-predicate', { studentAssoc: sid, courseSelectTurnAssoc: turnId, lessonAssocSet: plan.ids });
    const vals = Object.values(msgs);
    if (vals.some(m => m.textZh === 'CONFIRM_MIDTERM_RETAKE')) return { success: false, message: '这门课退课需要确认期中重修事项，请到教务系统里退', messageEn: 'Dropping this needs a midterm-retake confirmation; please drop it in the academic system.' };
    if (vals.length) return { success: false, message: vals[0].textZh || vals[0].text, messageEn: vals[0].textEn || null };
    return this.waitResult_(await this.cs('/drop-request', { studentAssoc: sid, courseSelectTurnAssoc: turnId, lessonAssocs: plan.ids, coursePackAssoc: plan.pack }));
  }
}
