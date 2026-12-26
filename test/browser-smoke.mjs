import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COVER_OUT = path.join(ROOT, 'cover.png');
const REQUIRE_NVIDIA = process.env.REQUIRE_NVIDIA === '1';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function findChromeBinary() {
  const envPath = process.env.CHROME_PATH || process.env.CHROME_BIN;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
        ]
      : process.platform === 'darwin'
        ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  throw new Error(`Could not locate Chrome binary. Checked: ${candidates.join(', ')}`);
}

async function startStaticServer(port) {
  const child = spawn(process.execPath, [path.join(ROOT, 'serve.mjs')], {
    cwd: ROOT,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for serve.mjs')), 10000);
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`serve.mjs exited prematurely with code ${code}`));
    });
  });

  return child;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        const handlers = this.listeners.get(msg.method);
        if (handlers) {
          for (const fn of handlers) fn(msg.params);
        }
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page evaluation error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  async close() {
    if (this.ws) {
      this.ws.close();
    }
  }
}

async function waitForDebugTarget(debugPort, getErr) {
  const deadline = Date.now() + 20000;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
        lastErr = `targets=${JSON.stringify(list.map((t) => t.type))}`;
      } else {
        lastErr = `http ${res.status}`;
      }
    } catch (e) {
      lastErr = String(e?.message || e);
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for Chrome DevTools target (${lastErr}). stderr=${getErr().slice(0, 800)}`);
}

async function holdKey(cdp, key, code, keyCode, durationMs) {
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
  });
  await sleep(durationMs);
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
  });
}

async function main() {
  const serverPort = await getFreePort();
  const debugPort = await getFreePort();
  const chromePath = findChromeBinary();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emberwatch-chrome-'));

  console.log(`Starting serve.mjs on port ${serverPort}...`);
  const serverProc = await startStaticServer(serverPort);

  console.log(`Launching Chrome (${chromePath}) on CDP port ${debugPort}...`);
  const chromeProc = spawn(
    chromePath,
    [
      `--remote-debugging-port=${debugPort}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${profileDir}`,
      '--window-size=1280,720',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let chromeStderr = '';
  chromeProc.stderr.on('data', (chunk) => {
    chromeStderr += chunk.toString();
  });
  chromeProc.on('exit', (code, signal) => {
    console.log(`Chrome exited (code=${code}, signal=${signal})`);
    if (chromeStderr.trim()) {
      console.error('Chrome stderr:', chromeStderr.slice(0, 1200));
    }
  });

  const consoleErrors = [];
  const pageExceptions = [];
  const failedRequests = [];

  let cdp = null;
  try {
    const wsUrl = await waitForDebugTarget(debugPort, () => chromeStderr);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');

    // Enforce exact 1280x720 CSS viewport for consistent cover shot & scrollbar assertions
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });

    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        const text = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(text);
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      pageExceptions.push(p.exceptionDetails?.text || 'Uncaught exception');
    });
    cdp.on('Network.loadingFailed', (p) => {
      if (!p.canceled) {
        failedRequests.push(`${p.type || 'req'}: ${p.errorText}`);
      }
    });
    cdp.on('Network.responseReceived', (p) => {
      if (p.response && p.response.status >= 400) {
        failedRequests.push(`HTTP ${p.response.status}: ${p.response.url}`);
      }
    });

    // Mute audio via localStorage before load AND spy on window.OWA.score
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        localStorage.setItem('rainline.audio', JSON.stringify({ volume: 0.8, muted: true }));
        window.__OWA_CALLS__ = [];
        window.OWA = {
          score: (value, opts) => {
            window.__OWA_CALLS__.push({ value, opts });
          }
        };
      `,
    });

    const url = `http://127.0.0.1:${serverPort}/?mute=1`;
    console.log(`Navigating to ${url}...`);
    await cdp.send('Page.navigate', { url });
    await sleep(1400);

    // 1. Check WebGL renderer, viewport scrollbars, and initial title scene
    const envInfo = await cdp.evaluate(`(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      let renderer = 'none';
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
      }
      const gameCanvas = document.querySelector('#stage canvas');
      return {
        renderer,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        canvasW: gameCanvas ? gameCanvas.width : 0,
        canvasH: gameCanvas ? gameCanvas.height : 0,
        debug: window.__GAME_DEBUG__ || null,
      };
    })()`);

    console.log('Environment:', JSON.stringify(envInfo));
    assert.ok(envInfo.canvasW >= 1200 && envInfo.canvasH >= 700, 'WebGL canvas should fill 1280x720 viewport');
    assert.ok(
      envInfo.scrollHeight <= envInfo.innerHeight + 2 && envInfo.scrollWidth <= envInfo.innerWidth + 2,
      `Expected zero scrollbars, got ${envInfo.scrollWidth}x${envInfo.scrollHeight} vs ${envInfo.innerWidth}x${envInfo.innerHeight}`
    );
    if (REQUIRE_NVIDIA) {
      assert.match(envInfo.renderer, /NVIDIA/i, `Expected NVIDIA WebGL renderer, got: ${envInfo.renderer}`);
    }
    assert.equal(envInfo.debug?.mode, 'title', 'Initial mode should be title');

    // 2. Start gameplay by clicking viewport center (640, 360)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 360, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 360, button: 'left', clickCount: 1 });
    await sleep(300);

    const afterStart = await cdp.evaluate('window.__GAME_DEBUG__');
    console.log('After click start:', JSON.stringify(afterStart));
    assert.equal(afterStart.mode, 'playing', 'Center click must immediately start gameplay');

    const shotBefore = await cdp.send('Page.captureScreenshot', { format: 'png' });

    // 3. Move right toward the hero pine tree at (5.0, 2.8) and harvest + trigger pulse
    await holdKey(cdp, 'd', 'KeyD', 68, 780);
    await holdKey(cdp, ' ', 'Space', 32, 80);
    await sleep(320);
    await holdKey(cdp, ' ', 'Space', 32, 80);
    await sleep(350);

    // Move up slightly then back toward hearth to showcase ranger beside roaring fire + embers
    await holdKey(cdp, 'w', 'KeyW', 87, 320);
    await holdKey(cdp, 'a', 'KeyA', 65, 500);
    await holdKey(cdp, 'f', 'KeyF', 70, 80);
    await sleep(450);

    // Trigger one crisp Ember Pulse ring or settle nicely next to campfire for cover.png
    const afterPlay = await cdp.evaluate('window.__GAME_DEBUG__');
    const owaCalls = await cdp.evaluate('window.__OWA_CALLS__');
    console.log('After gameplay actions:', JSON.stringify(afterPlay));
    console.log('OWA score calls:', JSON.stringify(owaCalls));

    assert.ok(
      Math.hypot(afterPlay.playerX - afterStart.playerX, afterPlay.playerZ - afterStart.playerZ) > 0.6,
      'Player position must update after movement keys'
    );
    assert.ok(afterPlay.elapsedSec > 1.2, 'Simulation elapsed time must advance');
    assert.ok(afterPlay.timeOfDay > afterStart.timeOfDay, 'Day/night clock must advance');
    assert.ok(afterPlay.score > 0, 'Gathering wood / stoking hearth should award score');
    assert.ok(owaCalls.length >= 1, 'window.OWA.score should have been invoked');

    const shotAfter = await cdp.send('Page.captureScreenshot', { format: 'png' });
    assert.notEqual(shotBefore.data, shotAfter.data, 'Rendered canvas PNG must visibly change after input');

    // Save crisp 1280x720 atmospheric gameplay cover screenshot
    fs.writeFileSync(COVER_OUT, Buffer.from(shotAfter.data, 'base64'));
    console.log(`Saved cover screenshot to ${COVER_OUT} (${fs.statSync(COVER_OUT).size} bytes)`);

    // 4. Verify Pause (P) and Restart (R)
    await holdKey(cdp, 'p', 'KeyP', 80, 70);
    await sleep(120);
    const pausedState = await cdp.evaluate('window.__GAME_DEBUG__');
    assert.equal(pausedState.mode, 'paused', 'P key should pause gameplay');

    await holdKey(cdp, 'p', 'KeyP', 80, 70);
    await sleep(120);
    const resumedState = await cdp.evaluate('window.__GAME_DEBUG__');
    assert.equal(resumedState.mode, 'playing', 'P key again should resume gameplay');

    await holdKey(cdp, 'r', 'KeyR', 82, 70);
    await sleep(150);
    const restartedState = await cdp.evaluate('window.__GAME_DEBUG__');
    assert.equal(restartedState.mode, 'playing', 'R key should restart straight into playing');
    assert.equal(restartedState.score, 0, 'Score should reset on restart');

    // 5. Assert zero runtime/network errors
    assert.deepEqual(consoleErrors, [], `Console errors encountered: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageExceptions, [], `Uncaught exceptions: ${pageExceptions.join('; ')}`);
    assert.deepEqual(failedRequests, [], `Failed HTTP requests: ${failedRequests.join('; ')}`);

    console.log('ALL BROWSER SMOKE ASSERTIONS PASSED!');
  } finally {
    if (cdp) await cdp.close().catch(() => {});
    chromeProc.kill();
    serverProc.kill();
    await sleep(300);
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
