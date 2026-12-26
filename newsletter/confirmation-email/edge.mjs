// A small driver for the installed Edge: headless, muted, throwaway profile; always closes its whole process tree.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ port = 9340, args = [], profileRoot }) {
  if (await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false)) throw new Error(`port ${port} busy`);
  const profile = mkdtempSync(join(profileRoot, 'edge-'));
  const proc = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--mute-audio', '--hide-scrollbars', ...args, 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 120 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!target) await wait(250); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pending = new Map(); const listeners = []; const kids = new Set();
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
    if (!d.method) return;
    if (d.method === 'Target.attachedToTarget') { kids.add(d.params.sessionId); send('Runtime.runIfWaitingForDebugger', {}, d.params.sessionId).catch(() => {}); }
    if (d.method === 'Target.detachedFromTarget') kids.delete(d.params.sessionId);
    for (const fn of listeners) fn(d);
  });
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const i = ++id; pending.set(i, (d) => (d.error ? rej(new Error(method + ': ' + JSON.stringify(d.error))) : res(d.result)));
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(expression.slice(0, 120) + ' :: ' + (r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails)));
    return r.result.value;
  };
  let loaded = false;
  listeners.push((d) => { if (d.method === 'Page.loadEventFired') loaded = true; });
  await send('Page.enable'); await send('Runtime.enable');
  const size = (width, height = 900, mobile = width < 560, scale = 1) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
  const go = async (url, settle = 400) => {
    loaded = false; await send('Page.navigate', { url });
    for (let i = 0; i < 400 && !loaded; i++) await wait(50);
    await ev('document.fonts.ready.then(() => true)').catch(() => {});
    await wait(settle);
  };
  const until = async (expr, ms = 10000) => { const s = Date.now(); while (Date.now() - s < ms) { if (await ev(expr).catch(() => false)) return true; await wait(100); } return false; };
  const center = (sel) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  const click = async (sel, { button = 'left', modifiers = 0 } = {}) => {
    const p = await center(sel); if (!p) throw new Error('no element ' + sel); await wait(120);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button, buttons: button === 'left' ? 1 : 4, clickCount: 1, modifiers });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button, buttons: 0, clickCount: 1, modifiers });
  };
  const clickAt = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); };
  const key = async (k, code, vk, text) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); };
  const shot = async (clip, scale = 1) => Buffer.from((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!clip, ...(clip ? { clip: { ...clip, scale } } : {}) })).data, 'base64');
  const close = async () => {
    await Promise.race([send('Browser.close').catch(() => {}), wait(1500)]);
    try { ws.close(); } catch {}
    try { execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    await wait(800);
  };
  return { send, ev, go, size, until, click, clickAt, key, shot, close, listeners, kids, port };
}

/** Closes any headless test Edge left from a run (only ones started with a debugging port 933x/934x). */
export function sweep() {
  try {
    execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -match '--remote-debugging-port=93[34]\\d' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }"], { stdio: 'ignore' });
  } catch {}
}
