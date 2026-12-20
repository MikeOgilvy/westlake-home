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
  clear() { this.cookies.clear(); this.csToken = null; try { rmSync(this.file, { force: true }); } catch {} }

  // ---------- 用统一认证凭证换教务系统会话 ----------
  async acquire() {
    if (this.acquiring) return this.acquiring;
    this.acquiring = (async () => {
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
            this.cookies = new Map(cookies.filter(c => c.domain.replace(/^\./, '').endsWith('ams.westlake.edu.cn')).map(c => [c.name, c.value]));
            this.csToken = null;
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
        this.cookies = new Map(cookies.filter(c => c.domain.replace(/^\./, '').endsWith('ams.westlake.edu.cn')).map(c => [c.name, c.value]));
        this.csToken = null; this.save();
        return true;
      }
    }
    return false;
  }

  // ---------- 请求 ----------
  // locale：教务系统按 user_locale cookie 决定页面语言（和用户在教务系统里的设置无关），解析网页时固定指定语言
  async request(path, { method = 'GET', body, headers = {}, raw = false, retry = true, locale = null } = {}) {
    if (!this.cookies.size) await this.acquire();
    const jar = new Map(this.cookies); if (locale) jar.set('user_locale', locale);
    const res = await fetch(BASE + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(20000),
      headers: { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), 'User-Agent': UA, Accept: 'application/json, text/html',
                 ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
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
    return { semester: h.currentSemester || null, week: Number(h.weekIndex) || null, lastWeek: Number(h.lastWeekIndex) || null, inSemester: !!h.isInSemester, open: items };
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
    return { semesters: sems.map(({ id, nameZh, nameEn, start, end }) => ({ id, nameZh, nameEn, start, end })), semester: sem, credits: vm.credits ?? null, activities: acts };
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
    if (!m) throw new Error('拿不到选课系统令牌');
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
    return (turns || []).map(t => ({
      id: t.id, name: t.name, semesterName: t.semesterName, bulletin: t.bulletin, allowEnter: t.allowEnter, disallowReasons: t.disallowReasons || [],
      open: t.openDateTimeRange, select: t.selectDateTimeRange, drop: t.dropDateTimeRange, rules: t.addRulesText || [], showCount: !!t.turnMode?.showCount,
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
      groups: g.length, groupId: (g.find(x => x.default_ || x.default) || g[0])?.id ?? null, pack: !!l.coursePack,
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
  async csAddDrop(kind, turnId, lessonId) {
    const now = Date.now();
    if (this._lastAddDrop && now - this._lastAddDrop < 2000) throw new Error('操作太快了，请稍等两秒再试');
    this._lastAddDrop = now;
    const sid = await this.studentId();
    let requestId;
    if (kind === 'add') {
      const { lessons } = await this.cs(`/query-lesson/${sid}/${turnId}`, { turnId: Number(turnId), studentId: sid, semesterId: await this.semIdForTurn(turnId), ids: [Number(lessonId)], pageNo: null, pageSize: null });
      const l = lessons?.find(x => x.id === Number(lessonId));
      if (!l) throw new Error('找不到这个教学班');
      if (l.coursePack || (l.scheduleGroups || []).length > 1) { const e = new Error('这门课需要选分组或打包选课，请到教务系统里选'); e.code = 'complex'; throw e; }
      const g = (l.scheduleGroups || [])[0];
      requestId = await this.cs('/add-request', { studentAssoc: sid, courseSelectTurnAssoc: Number(turnId), requestMiddleDtos: [{ lessonAssoc: Number(lessonId), virtualCost: 0, scheduleGroupAssoc: g?.id ?? null }], coursePackAssoc: null });
    } else {
      requestId = await this.cs('/drop-request', { studentAssoc: sid, courseSelectTurnAssoc: Number(turnId), lessonAssocs: [Number(lessonId)], coursePackAssoc: null });
    }
    for (let i = 0; i < 20; i++) {
      await sleep(i < 5 ? 400 : 1000);
      const r = await this.cs(`/add-drop-response/${sid}/${requestId}`);
      if (r) return { success: !!r.success, message: r.success ? null : (r.errorMessage?.textZh || r.errorMessage?.text || '失败'), messageEn: r.success ? null : (r.errorMessage?.textEn || null) };
    }
    return { success: false, pending: true, message: '教务系统还没给出结果，请稍后刷新已选课程确认' };
  }
}
