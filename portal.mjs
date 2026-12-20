// 调用 my.westlake.edu.cn 门户接口，整理成主页需要的数据
import { createHash } from 'node:crypto';
const BASE = 'https://my.westlake.edu.cn';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const KF = '/service/xhdxkfzyy7882320728204987658';
const ANN = '/service/announcement1492794990099121396';
const ACT = '/service/activitymanagement5312279726016250517';

export class AuthError extends Error {}

// ---- cookie 罐：只保留 my.westlake.edu.cn 能用的，并吸收响应里的 Set-Cookie ----
export class Jar {
  constructor(cookies = []) { this.map = new Map(); for (const c of cookies) this.map.set(c.name, c.value); }
  header() { return [...this.map].map(([k, v]) => `${k}=${v}`).join('; '); }
  absorb(res) {
    for (const line of res.headers.getSetCookie?.() || []) {
      const [pair] = line.split(';'); const i = pair.indexOf('=');
      if (i > 0) this.map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  get(name) { return this.map.get(name); }
  toJSON() { return [...this.map].map(([name, value]) => ({ name, value })); }
}

export function makeClient(jar, onChange = () => {}, lang = 'zh') {
  async function call(method, path, body, { raw = false } = {}) {
    const res = await fetch(BASE + path, {
      method, redirect: 'manual',
      headers: { Cookie: jar.header(), 'User-Agent': UA, Referer: BASE + '/main/', Accept: 'application/json',
                 'Accept-Language': lang === 'en' ? 'en' : 'zh-CN',
                 ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const before = jar.header(); jar.absorb(res); if (jar.header() !== before) onChange();
    if (res.status >= 300 && res.status < 400) throw new AuthError('会话已失效（被重定向到登录）');
    if (res.status === 401 || res.status === 403) throw new AuthError('会话已失效');
    if (raw) return res;
    const text = await res.text();
    let j; try { j = JSON.parse(text); } catch { throw new AuthError('门户返回了非 JSON 内容，多半是登录失效'); }
    if (j.status !== 0 && /token|登录|login|auth/i.test(j.message || '')) throw new AuthError(j.message);
    return j;
  }
  return { lang, get: p => call('GET', p), post: (p, b) => call('POST', p, b), raw: p => call('GET', p, undefined, { raw: true }) };
}

// 门户的多语言字段是 {"zh_CN":…,"en":…} 的 JSON 字符串，按当前语言取，缺了就退回另一种
const pick = (s, lang) => { try { const o = JSON.parse(s); if (typeof o !== 'object' || !o) return String(s ?? '');
  return (lang === 'en' ? (o.en || o.zh_CN) : (o.zh_CN || o.en)) || ''; } catch { return s || ''; } };
const content = j => j?.data?.content;
// 门户里没设头像的人，image 字段是字符串 "null"
const imageKey = v => (typeof v === 'string' && v && !/^(null|undefined)$/i.test(v)) ? v : null;

// ---------- 各数据块 ----------
export async function profile(api, uid) {
  const [info, member] = await Promise.all([
    api.get('/service/organization/personal-setting/info'),
    api.get(`/service/organization/org-member/${uid}`),
  ]);
  const kv = Object.fromEntries((content(info) || []).map(x => [x.k, x.v]));
  const m = content(member) || {};
  const post = m.mainMemberPost || {};
  return {
    // 英文模式下 name 是英文名（如 San ZHANG），defaultName 是中文名
    name: kv.name || m.name, cnName: m.defaultName, code: kv.code || m.code,
    gender: kv.gender, email: kv.email,
    org: post.orgName, orgShort: api.lang === 'en' ? post.orgName : post.orgShortName, orgPath: post.fullName,
    post: post.postName,
    hasAvatar: !!(imageKey(kv.image) || imageKey(m.image)),
    // 头像地址带上版本号：换了人或换了头像，浏览器就不会拿缓存里上一个人的头像
    avatarVer: createHash('sha256').update(`${uid}|${imageKey(kv.image) || imageKey(m.image) || ''}`).digest('hex').slice(0, 12),
  };
}

export async function avatar(api, uid) {
  const m = content(await api.get(`/service/organization/org-member/${uid}`)) || {};
  const key = imageKey(m.image);
  if (!key) return null;
  const t = content(await api.get(`/service/app-common/file/thumbnail-url?w=240&h=240&mode=lfit&storageKey=${encodeURIComponent(key)}`));
  if (!t) return null;
  const res = await api.raw('/service' + t);
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !/^image\//i.test(type)) return null;   // 学校返回的是网页（比如 404 页）就当没有头像
  return { type, buf: Buffer.from(await res.arrayBuffer()) };
}

export async function stats(api) {
  const ep = { balance: 'personCardBalance', books: 'personBorrowBook', mail: 'personEmail', schedule: 'personOutLook' };
  const type = { balance: 'YKTYE', books: 'BookBorrowing', mail: 'Email', schedule: 'Schedule' };
  const out = {};
  await Promise.all(Object.entries(ep).map(async ([k, e]) => {
    try {
      const tags = content(await api.post(`${KF}/GeRenKaPianController/${e}`, { data: {} }))?.tags || [];
      const t = tags.find(x => x.leixing === type[k]);
      out[k] = t && t.tongjizhi !== '' ? t.tongjizhi : null;
    } catch (err) { if (err instanceof AuthError) throw err; out[k] = null; }
  }));
  return out;
}

const AFFAIR_Q = `mutation graphqlLoader ($params0: ctpAffairAffairCenterAffairSelectionInfoByConditionDataPostInputBody) {
  data0: ctpAffairAffairCenterAffairSelectionInfoByConditionDataPost(body: $params0) { code data { content {
    affairList { id title appName startMemberName receiveTime startTime dealTime subDeadline objectState affairRead }
    total } } message status } }`;
const AFFAIR = {
  pending: { affairState: 'PENDING', searchInfo: { nodePermissionType: ['APPROVE', 'JOINTLY', 'SEND', 'OTHER', 'COLLABORATION'], nodePermissionMap: {} }, filterType: 'CONTAIN', affairScope: ['PENDING_NOT_AGENTED', 'PENDING_AGENTED', 'PENDING_AGENT_BYME'] },
  notice:  { affairState: 'PENDING', searchInfo: { nodePermissionType: ['NOTICE'], nodePermissionMap: {} }, filterType: 'CONTAIN', affairScope: ['PENDING_NOT_AGENTED', 'PENDING_AGENTED', 'PENDING_AGENT_BYME'] },
  sent:    { affairState: 'SENT', searchInfo: { appId: [], onlyShowCurrentOrgData: false }, filterType: 'ALL' },
  done:    { affairState: 'DONE', searchInfo: { nodePermissionType: ['APPROVE', 'COLLABORATION', 'JOINTLY', 'SEND', 'OTHER'], nodePermissionMap: {}, mergeDoneList: false }, filterType: 'CONTAIN', affairScope: ['DONE_NOT_AGENTED', 'DONE_AGENTED', 'PENDING_AGENT_BYME'] },
};
const COLS = [{ key: 'title', columnName: '标题', type: 'TEXT' }];

export async function affairs(api) {
  const out = {};
  await Promise.all(Object.entries(AFFAIR).map(async ([k, cat]) => {
    const categoryData = JSON.stringify({ ...cat, columnInfo: COLS, columnInfoSection: COLS, appId: [], sort: { orders: [] } });
    const j = await api.post('/service/ctp-affair/graphql?ctpAffairAffairCenterAffairSelectionInfoByConditionDataPost', {
      query: AFFAIR_Q,
      variables: { params0: { categoryData, pageInfo: { pageSize: 5, pageNumber: 1, needTotal: true, total: 1 }, needQuickAction: false, section: true } },
    });
    const c = j?.data?.data0?.data?.content || {};
    out[k] = {
      total: c.total ?? 0,
      items: (c.affairList || []).map(a => ({ id: a.id, title: a.title, app: a.appName, from: a.startMemberName,
        time: a.receiveTime || a.startTime || a.dealTime, deadline: a.subDeadline, state: a.objectState, read: a.affairRead })),
    };
  }));
  return out;
}

const ANN_CLASSES = ['5731782394870500600', '2776752476327757722', '2811617633979350348', '6757165477187071472', '-3773720927817410281'];
export async function announcements(api, n = 5) {
  const j = await api.post(`${ANN}/kk-announcement/select-announcement`, {
    pageInfo: { needTotal: false, pageNumber: 1, pageSize: n, pages: 0, total: 0 },
    params: { headlines: '', language: '', oneClassificationId: 0, publishDepartmentIdList: [], publishTimeEnd: Date.now(),
              publishTimeStart: 0, sort: 2, tagIdList: [], topping: 0, twoClassificationIdList: ANN_CLASSES, zuidaxianshigeshu: 0 },
  });
  return (content(j) || []).map(a => ({
    id: a.id, title: pick(a.headlines, api.lang), dept: a.publishingDepartmentName, time: a.releaseTime || a.createTime,
    views: a.views, unread: a.browseStatus === false || a.browseStatus === 'WEIDU', category: pick(a.classificationName, api.lang),
  }));
}

export async function activities(api, uid) {
  const j = await api.post(`${ACT}/activedetails/microflow/regingnotacactivity`, uid);
  return (content(j) || []).map(a => ({
    id: a.id, title: pick(a.title, api.lang), place: pick(a.address, api.lang),
    host: pick(a.zuzhilujing?.replace(/,$/, ''), api.lang) || a.sponsornamevalue,
    start: a.startTime, end: a.endTime, signupEnd: a.registrationEndTime, signed: a.registractionNumber, limit: a.restrictionNumber,
    type: a.fenleimingcheng, audience: a.audience,
  }));
}
