#!/usr/bin/env node
// Проверка страниц на 6 ширинах в headless Chrome. Без npm-зависимостей (Node >= 22: fetch и WebSocket встроены).
//
//   node cdp-check.mjs "<страница1>,<страница2>" [опции]
//
// Страница: "/path" или "/path|#кнопка|.ещё-клик" — после загрузки кликнуть по селекторам по очереди
// (открыть шторку/меню/модалку) и мерить уже открытое состояние. Полный URL тоже можно.
// Опции:
//   --out <папка>      куда класть скриншоты и report.json (по умолчанию временная папка)
//   --base <url>       адрес сайта (иначе из .claude/screens.json, иначе http://localhost:3000)
//   --config <файл>    путь к screens.json (по умолчанию ищется .claude/screens.json от текущей папки вверх)
//   --as <имя>         какой вход из "logins" в screens.json использовать; --as none — без входа
//   --widths 320,390   только эти ширины (по умолчанию 320,390,768,1024,1440,2560)
//   --wait <мс>        ждать после загрузки (по умолчанию 1500 или "wait" из screens.json)
//   --full             скриншот всей страницы, а не только экрана
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = {}; const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--full') opt.full = true;
  else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i];
  else pos.push(a);
}
const die = msg => { console.error('ОШИБКА: ' + msg); process.exit(1); };

// ---- настройки проекта ----
function findConfig() {
  if (opt.config) return path.resolve(opt.config);
  let d = process.cwd();
  for (;;) {
    const f = path.join(d, '.claude', 'screens.json');
    if (fs.existsSync(f)) return f;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}
const cfgPath = findConfig();
const cfg = cfgPath ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
const root = cfgPath ? path.dirname(path.dirname(cfgPath)) : process.cwd();
const BASE = (opt.base || cfg.base || 'http://localhost:3000').replace(/\/$/, '');
const WAIT = Number(opt.wait || cfg.wait || 1500);
const ALL = [[320, 700], [390, 844], [768, 1024], [1024, 768], [1440, 900], [2560, 1440]];
const sizes = opt.widths ? opt.widths.split(',').map(Number).map(w => ALL.find(s => s[0] === w) || [w, Math.round(w * 0.6)]) : ALL;

// Git Bash превращает "/page" в "C:/Program Files/Git/page" — чиним
const fixPath = p => p.replace(/^[A-Za-z]:[\\/].*?[\\/]Git[\\/]/, '/').replace(/\\/g, '/');
const pagesArg = pos[0] || (cfg.pages || ['/']).join(',');
const pages = pagesArg.split(',').map(s => s.trim()).filter(Boolean).map(fixPath);

// ---- вход ----
function readEnvFile(file) {
  if (!file) return {};
  const f = path.resolve(root, file);
  if (!fs.existsSync(f)) die(`нет файла ${f} (указан в screens.json для входа)`);
  const out = {};
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
let login = null, who = 'anon';
if (opt.as !== 'none') {
  if (cfg.logins) {
    who = opt.as || Object.keys(cfg.logins)[0];
    login = cfg.logins[who];
    if (!login) die(`в screens.json нет входа "${who}"; есть: ${Object.keys(cfg.logins).join(', ')}`);
  } else if (cfg.login && cfg.login.type !== 'none') { login = cfg.login; who = opt.as || 'user'; }
}
// значение: из переменной окружения, иначе из env-файла по ключу
const val = (envFile, key) => process.env[key] ?? envFile[key];

// ---- Chrome ----
function chromePath() {
  if (process.env.CHROME) return process.env.CHROME;
  const c = process.platform === 'win32'
    ? [`${process.env.PROGRAMFILES}/Google/Chrome/Application/chrome.exe`, `${process.env['PROGRAMFILES(X86)']}/Google/Chrome/Application/chrome.exe`,
       `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`, `${process.env.PROGRAMFILES}/Microsoft/Edge/Application/msedge.exe`,
       `${process.env['PROGRAMFILES(X86)']}/Microsoft/Edge/Application/msedge.exe`]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const f = c.find(p => p && fs.existsSync(p));
  if (!f) die('не нашёл Chrome/Edge — укажи путь в переменной CHROME');
  return f;
}

const outDir = path.resolve(opt.out || path.join(os.tmpdir(), `check-screens-${Date.now()}`));
fs.mkdirSync(outDir, { recursive: true });
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-chrome-'));
const chrome = spawn(chromePath(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cleanup = () => { try { chrome.kill(); } catch {} setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }, 500); };
process.on('exit', cleanup);

let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(250);
  try {
    const port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim();
    wsUrl = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page')?.webSocketDebuggerUrl;
  } catch {}
}
if (!wsUrl) die('Chrome не запустился');
const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pend = {}; const errs = []; let loaded = null;
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
  if (m.method === 'Page.loadEventFired' && loaded) { loaded(); loaded = null; }
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description?.split('\n')[0] || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push('console.error: ' + m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 160));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errs.push(`${m.params.entry.source}: ${m.params.entry.text.slice(0, 120)} ${m.params.entry.url || ''}`.trim());
};
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
const go = async url => {
  const p = new Promise(r => { loaded = r; setTimeout(r, 15000); });
  const r = await send('Page.navigate', { url });
  if (r.result?.errorText) return r.result.errorText;
  await p; await sleep(WAIT); return null;
};
await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');

const navErr = await go(BASE + '/');
if (navErr) die(`сайт ${BASE} не открывается (${navErr}). Запущен ли сервер?${cfg.start ? ' Команда запуска: ' + cfg.start : ''}`);

// ---- выполнить вход ----
if (login) {
  const envFile = readEnvFile(login.env);
  if (login.type === 'api') {
    const body = { [login.loginField || 'login']: val(envFile, login.loginKey), [login.passwordField || 'password']: val(envFile, login.passwordKey) };
    if (!body[login.loginField || 'login']) die(`для входа "${who}" не найден ${login.loginKey} (ни в переменных окружения, ни в ${login.env || 'env-файле'})`);
    const st = await ev(`fetch(${JSON.stringify(login.url)},{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}}).then(async r=>{const t=await r.text();${login.tokenTo ? `try{const j=JSON.parse(t);const v=${JSON.stringify(login.tokenPath || 'token')}.split('.').reduce((o,k)=>o?.[k],j);if(v)localStorage.setItem(${JSON.stringify(login.tokenTo)},v)}catch{}` : ''}return r.status})`);
    console.log(`вход "${who}": HTTP ${st}`);
    if (st >= 400) die(`вход "${who}" не удался (HTTP ${st})`);
  } else if (login.type === 'localStorage') {
    const items = {};
    for (const [k, key] of Object.entries(login.items || {})) {
      const v = val(envFile, key);
      if (v == null) die(`для входа "${who}" не найден ${key}`);
      items[k] = v;
    }
    await ev(`Object.entries(${JSON.stringify(items)}).forEach(([k,v])=>localStorage.setItem(k,v)); 1`);
    console.log(`вход "${who}": записано в localStorage: ${Object.keys(items).join(', ')}`);
  } else if (login.type === 'cookie') {
    for (const [name, key] of Object.entries(login.cookies || {})) {
      const v = val(envFile, key);
      if (v == null) die(`для входа "${who}" не найден ${key}`);
      await send('Network.setCookie', { name, value: v, url: BASE });
    }
    console.log(`вход "${who}": выставлены cookie`);
  } else die(`неизвестный тип входа "${login.type}" (бывает: api, localStorage, cookie, none)`);
}

// ---- замеры ----
const probeSrc = fs.readFileSync(path.join(here, 'probe.js'), 'utf8');
const report = { base: BASE, who, config: cfgPath, outDir, pages: {} };
let problems = 0;
for (const pg of pages) {
  const [p, ...clicks] = pg.split('|');
  const url = /^https?:/.test(p) ? p : BASE + (p.startsWith('/') ? p : '/' + p);
  report.pages[pg] = [];
  for (const [W, H] of sizes) {
    errs.length = 0;
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: W < 800 });
    await send('Emulation.setTouchEmulationEnabled', { enabled: W < 800 });
    const ne = await go(url);
    const row = { W };
    if (ne) { row.error = ne; report.pages[pg].push(row); problems++; continue; }
    row.at = await ev('location.pathname + location.search');
    row.clicks = [];
    for (const sel of clicks) {
      const r = await ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)}); if(!b) return 'нет элемента'; if(!b.getClientRects().length) return 'элемент скрыт'; b.click(); return 'ok'})()`);
      row.clicks.push(`${sel}: ${r}`);
      await sleep(600);
    }
    if (!row.clicks.length) delete row.clicks;
    await ev(probeSrc + '; 1');
    const pr = await ev(`window.__probe(window, ${H})`);
    Object.assign(row, { docScrollX: pr.docScrollX, offenders: pr.offenders, clippedText: pr.clippedText, modals: pr.modals, smallTargets: pr.smallTargets });
    row.errors = [...new Set(errs)].slice(0, 6);
    const shotParams = { format: 'png' };
    if (opt.full) {
      const m = await send('Page.getLayoutMetrics');
      const cs = m.result.cssContentSize || m.result.contentSize;
      shotParams.captureBeyondViewport = true;
      shotParams.clip = { x: 0, y: 0, width: W, height: Math.min(cs.height, 8000), scale: 1 };
    }
    const shot = await send('Page.captureScreenshot', shotParams);
    row.shot = path.join(outDir, `shot-${who}${pg.replace(/[^a-z0-9а-яё]+/gi, '_')}-${W}.png`);
    fs.writeFileSync(row.shot, Buffer.from(shot.result.data, 'base64'));
    row.ok = pr.docScrollX <= 0 && !pr.offenders.length && !pr.clippedText.length && !pr.modals.some(m => m.includes('НЕ ВЛЕЗАЕТ')) && !pr.smallTargets.length && !row.errors.length;
    if (!row.ok) problems++;
    // пустые списки не печатаем — отчёт короче
    for (const k of ['offenders', 'clippedText', 'modals', 'smallTargets', 'errors']) if (!row[k].length) delete row[k];
    report.pages[pg].push(row);
  }
}
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
console.log(`\nИтого: ${problems ? problems + ' замеров с замечаниями' : 'замечаний нет'}. Скриншоты и report.json: ${outDir}`);
console.log('Скриншоты обязательно открыть и посмотреть глазами — скрипт видит только геометрию.');
ws.close();
cleanup();
