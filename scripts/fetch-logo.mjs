// 可选：把西湖大学官网的校徽和网站图标下载到 public/img/，只供自己使用。
// 不下载的话，主页左上角显示自带图标。用法：node scripts/fetch-logo.mjs（Windows / macOS / Linux 通用）
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'img');
mkdirSync(dir, { recursive: true });
const files = {
  'westlake-logo-color.png': 'https://www.westlake.edu.cn/images/header_icon_color.png',
  'westlake-logo-white.png': 'https://www.westlake.edu.cn/images/header_icon_white.png',
  'favicon.ico': 'https://www.westlake.edu.cn/favicon.ico',
};
for (const [name, url] of Object.entries(files)) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下载失败 ${url}：HTTP ${res.status}`);
  writeFileSync(join(dir, name), Buffer.from(await res.arrayBuffer()));
  console.log('已下载', name);
}
console.log('完成，刷新主页即可看到校徽。');
