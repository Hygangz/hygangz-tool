const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { startTelegramPolling } = require('./lib/telegram');

const ROOT = __dirname;
const API_ROOT = path.join(ROOT, 'api');
const DATA_DIR = path.join(ROOT, 'data');
const TOOLS_DIR = path.join(ROOT, 'tools');
const BCR_CFG_FILE = path.join(DATA_DIR, 'bcr-config.json');
const DEFAULT_BCR_PRIMARY_URL = 'https://prohibited-chain-ghz-florists.trycloudflare.com/api/bcr';
const bcrPrimaryTestState = { ok: null, status: null, latencyMs: null, testedAt: null, error: 'Chưa kiểm tra' };
const PORT = Number(process.env.PORT || 10000);
const MAX_BODY_BYTES = 1024 * 1024;

const ADMIN_PASS = process.env.ADMIN_PASS || '';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const BCR_COOKIE_NAME = 'bcr_admin';

const LIVE_API_URL =
  process.env.LIVE_API_URL ||
  'https://exceptions-configurations-cycle-directory.trycloudflare.com/api/tx';
const HISTORY_API_URL =
  process.env.HISTORY_API_URL ||
  'https://exceptions-configurations-cycle-directory.trycloudflare.com/api/tx/history';

const predictState = {
  lastSession: null,
  latestRecord: null,
  records: [],
  history: [],
  prediction: 'CHỜ',
  confidence: 50,
  pattern: 'Đang lấy dữ liệu...',
  updatedAt: null,
  error: null
};

function loadBcrConfig() {
  let saved = {};
  try {
    if (fs.existsSync(BCR_CFG_FILE)) {
      saved = JSON.parse(fs.readFileSync(BCR_CFG_FILE, 'utf8'));
    }
  } catch {}
  return {
    enabled: saved.enabled !== false,
    upstreamUrl: saved.upstreamUrl || process.env.UPSTREAM_BCR_URL || DEFAULT_BCR_PRIMARY_URL,
    fallbackUrl: saved.fallbackUrl || process.env.FALLBACK_BCR_URL || '',
    upstreamToken: saved.upstreamToken || process.env.UPSTREAM_BCR_TOKEN || '',
    timeoutMs: Math.min(15000, Math.max(1500, Number(saved.timeoutMs) || 5000))
  };
}

function saveBcrConfig(next) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(BCR_CFG_FILE, JSON.stringify(next, null, 2), 'utf8');
}

function signBcrToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyBcrToken(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const obj = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!obj.exp || Date.now() > obj.exp) return null;
    return obj;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  return Object.fromEntries(
    raw
      .split(';')
      .map(s => s.trim())
      .filter(Boolean)
      .map(pair => {
        const idx = pair.indexOf('=');
        return idx === -1 ? [pair, ''] : [pair.slice(0, idx), decodeURIComponent(pair.slice(idx + 1))];
      })
  );
}

function isBcrAdmin(req) {
  const cookies = parseCookies(req);
  return Boolean(verifyBcrToken(cookies[BCR_COOKIE_NAME]));
}

function normalizeResult(item) {
  if (!item || typeof item !== 'object') return null;
  const raw = String(item.ket_qua || '').trim().toLowerCase();
  if (raw.includes('tài') || raw === 'tai' || raw === 't') return 'T';
  if (raw.includes('xỉu') || raw === 'xiu' || raw === 'x') return 'X';
  if (typeof item.tong === 'number') return item.tong >= 11 ? 'T' : 'X';
  return null;
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json'
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function pollPredictApi() {
  try {
    let list = [];
    let historyError = null;
    try {
      const histData = await fetchJson(HISTORY_API_URL);
      if (Array.isArray(histData)) list = histData;
      else if (Array.isArray(histData?.data)) list = histData.data;
      else if (Array.isArray(histData?.history)) list = histData.history;
      else if (Array.isArray(histData?.records)) list = histData.records;
      else if (Array.isArray(histData?.result)) list = histData.result;
    } catch (err) {
      historyError = err.message || 'Không tải được lịch sử';
    }

    const liveData = await fetchJson(LIVE_API_URL);
    const latestItem = liveData?.data || liveData?.result || liveData;
    if (!latestItem || latestItem.phien === undefined) {
      throw new Error('API phiên mới nhất không có trường phien.');
    }

    const exists = list.some(item => String(item?.phien) === String(latestItem.phien));
    if (!exists) list = [...list, latestItem];

    const uniqueMap = new Map();
    for (const item of list) {
      if (item && item.phien !== undefined) uniqueMap.set(String(item.phien), item);
    }

    const sortedRecords = Array.from(uniqueMap.values())
      .sort((a, b) => Number(a.phien) - Number(b.phien))
      .slice(-100);

    const topRecord = sortedRecords.find(item => String(item.phien) === String(latestItem.phien))
      || sortedRecords[sortedRecords.length - 1]
      || latestItem;

    predictState.lastSession = topRecord.phien ?? null;
    predictState.latestRecord = topRecord;
    predictState.records = sortedRecords.slice(-50);
    predictState.history = sortedRecords.map(normalizeResult).filter(Boolean).slice(-50);

    predictState.prediction = 'CHỜ';
    predictState.confidence = 50;
    predictState.pattern = historyError
      ? 'Đã kết nối phiên mới nhất · lịch sử tạm thời chưa tải được'
      : 'Đã kết nối API · dữ liệu kết quả thực tế';
    predictState.updatedAt = new Date().toISOString();
    predictState.error = null;
  } catch (err) {
    predictState.error = err.message || 'Lỗi kết nối API nguồn';
  }
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function serveHtmlFile(res, relativePath) {
  const candidates = [
    path.join(ROOT, 'public', relativePath),
    path.join(ROOT, relativePath)
  ];
  const file = candidates.find(p => fs.existsSync(p));
  if (!file) return sendJson(res, 404, { error: `Không tìm thấy ${relativePath}` });

  fs.readFile(file, (error, data) => {
    if (error) return sendJson(res, 500, { error: 'Không tải được giao diện.' });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(data);
  });
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body quá lớn.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!chunks.length) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8');
      const type = String(req.headers['content-type'] || '').toLowerCase();

      try {
        if (type.includes('application/json')) return resolve(JSON.parse(raw));
        if (type.includes('application/x-www-form-urlencoded')) {
          return resolve(Object.fromEntries(new URLSearchParams(raw)));
        }
        return resolve({ raw });
      } catch {
        reject(new Error('Dữ liệu gửi lên không hợp lệ.'));
      }
    });

    req.on('error', reject);
  });
}

let bcrLastGood = { data: [], updatedAt: null, source: null };

async function testBcrPrimary() {
  const cfg = loadBcrConfig();
  if (!cfg.upstreamUrl) {
    Object.assign(bcrPrimaryTestState, { ok: false, status: null, latencyMs: 0, testedAt: Date.now(), error: 'Chưa cấu hình Primary' });
    return;
  }
  const started = Date.now();
  try {
    await fetchBcrOnce(cfg.upstreamUrl, cfg.upstreamToken, cfg.timeoutMs);
    Object.assign(bcrPrimaryTestState, { ok: true, status: 200, latencyMs: Date.now() - started, testedAt: Date.now(), error: null });
  } catch (err) {
    Object.assign(bcrPrimaryTestState, { ok: false, status: 502, latencyMs: Date.now() - started, testedAt: Date.now(), error: err.message || 'Lỗi kết nối Primary' });
  }
}

async function fetchBcrOnce(url, token, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = await fetch(url, { headers, signal: controller.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`Upstream HTTP ${r.status}`);
    const json = await r.json();
    return Array.isArray(json) ? { data: json } : json;
  } finally {
    clearTimeout(timer);
  }
}

async function handleApi(req, res, pathname, searchParams) {
  if (pathname === '/api/predict') {
    return sendJson(res, 200, predictState);
  }

  if (pathname === '/api/bcr' && req.method === 'GET') {
    const cfg = loadBcrConfig();
    if (!cfg.enabled) {
      return sendJson(res, 503, { error: 'Tạm dừng cấp dữ liệu BCR', data: bcrLastGood.data, stale: true });
    }
    const targets = [cfg.upstreamUrl, cfg.fallbackUrl].filter(Boolean);
    if (!targets.length) {
      return sendJson(res, 503, { error: 'Chưa cấu hình API nguồn BCR', data: [], stale: true });
    }

    let lastError = 'Lỗi kết nối nguồn BCR';
    for (const url of targets) {
      try {
        const payload = await fetchBcrOnce(url, cfg.upstreamToken, cfg.timeoutMs);
        bcrLastGood = {
          data: Array.isArray(payload?.data) ? payload.data : payload,
          updatedAt: Date.now(),
          source: url
        };
        return sendJson(res, 200, { ...payload, stale: false, updatedAt: bcrLastGood.updatedAt });
      } catch (err) {
        lastError = err.message || lastError;
      }
    }

    if (bcrLastGood.updatedAt) {
      return sendJson(res, 200, {
        data: bcrLastGood.data,
        stale: true,
        warning: lastError,
        updatedAt: bcrLastGood.updatedAt
      });
    }
    return sendJson(res, 502, { error: lastError, data: [], stale: true });
  }

  if (pathname === '/api/admin/realtime-stream' && req.method === 'GET') {
    return handleAdminRealtimeStream(req, res);
  }

  const relative = pathname.slice('/api/'.length);
  if (!relative || relative.includes('..') || !/^[a-zA-Z0-9_/-]+$/.test(relative)) {
    return sendJson(res, 404, { error: 'API không tồn tại.' });
  }

  const file = path.resolve(API_ROOT, relative + '.js');
  if (!file.startsWith(API_ROOT + path.sep) || !fs.existsSync(file)) {
    return sendJson(res, 404, { error: 'API không tồn tại.' });
  }

  try {
    req.query = Object.fromEntries(searchParams.entries());
    req.body = ['GET', 'HEAD'].includes(req.method) ? {} : await parseBody(req);

    res.status = code => {
      res.statusCode = code;
      return res;
    };
    res.json = data => sendJson(res, res.statusCode || 200, data);
    res.send = data => {
      if (res.writableEnded) return res;
      if (Buffer.isBuffer(data)) {
        res.end(data);
      } else if (typeof data === 'object' && data !== null) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(data));
      } else {
        res.end(String(data ?? ''));
      }
      return res;
    };

    const handler = require(file);
    if (typeof handler !== 'function') {
      return sendJson(res, 500, { error: 'API handler không hợp lệ.' });
    }

    await handler(req, res);
    if (!res.writableEnded) res.end();
  } catch (error) {
    console.error('API error:', pathname, error);
    sendJson(res, 500, { error: error.message || 'Lỗi máy chủ.' });
  }
}

async function handleAdminRealtimeStream(req, res) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return sendJson(res, 401, { error: 'Admin login required.' });

  let firebaseAdmin;
  let firebaseApp;
  try {
    firebaseAdmin = require('firebase-admin');
    if (firebaseAdmin.apps.length) {
      firebaseApp = firebaseAdmin.app();
    } else {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      if (!raw) throw new Error('Missing Firebase service account.');
      firebaseApp = firebaseAdmin.initializeApp({
        credential: firebaseAdmin.credential.cert(JSON.parse(raw)),
        databaseURL: process.env.FIREBASE_DATABASE_URL ||
          'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
      });
    }
    const decoded = await firebaseAdmin.auth(firebaseApp).verifyIdToken(token);
    if (decoded.uid !== 'm6KaCB6Ig6ciaRRKVz1h9WMTPPD3') {
      return sendJson(res, 403, { error: 'Admin only.' });
    }
  } catch (error) {
    return sendJson(res, 401, { error: error.message || 'Invalid Admin session.' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let closed = false;
  const send = type => {
    if (closed || res.writableEnded || res.destroyed) return;
    res.write('data: ' + JSON.stringify({ type, at: Date.now() }) + '\n\n');
  };
  const db = firebaseAdmin.database(firebaseApp);
  const sources = [
    ['customerProfiles', db.ref('customerProfiles')],
    ['auxiliaryAccounts', db.ref('auxiliaryAccounts')],
    ['licenses', db.ref('licenses')],
    ['orders', db.ref('orders').limitToLast(300)],
    ['keys', db.ref('keys')],
    ['activityLogs', db.ref('activityLogs').limitToLast(100)],
    ['system', db.ref('system')],
    ['userPresence', db.ref('userPresence')]
  ];
  const subscriptions = [];
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    subscriptions.forEach(({ ref, callback }) => ref.off('value', callback));
  };
  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded) res.write(': keep-alive\n\n');
  }, 20000);

  res.on('close', cleanup);
  req.on('aborted', cleanup);
  send('ready');
  sources.forEach(([type, ref]) => {
    const callback = () => send(type);
    subscriptions.push({ ref, callback });
    ref.on('value', callback, error => {
      console.error('Admin realtime listener failed:', type, error);
      send('stream_error');
    });
  });
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, 'http://localhost');
  const pathname = decodeURIComponent(requestUrl.pathname);
const ALLOWED_TOOLS = new Set(['tx.html', 'txmd5.html', 'xocdia.html']);
if (pathname.startsWith('/tools/') && (req.method === 'GET' || req.method === 'HEAD')) {
  const fileName = path.basename(pathname);
  if (!ALLOWED_TOOLS.has(fileName)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
  const filePath = path.join(TOOLS_DIR, fileName);
  return fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Tool file missing');
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    return res.end(req.method === 'HEAD' ? undefined : content);
  });
}
  if (pathname === '/healthz') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('ok');
  }

  if ((pathname === '/admin' || pathname === '/admin.html') && req.method === 'GET') {
    return serveHtmlFile(res, 'admin.html');
  }

  if (pathname === '/admin/login' && req.method === 'POST') {
    try {
      const body = await parseBody(req);
      if (!ADMIN_PASS) return sendJson(res, 500, { error: 'Chưa đặt ADMIN_PASS' });
      if (body?.password !== ADMIN_PASS) return sendJson(res, 401, { error: 'Sai mật khẩu' });
      const maxAge = 60 * 60 * 24 * 7;
      const token = signBcrToken({ role: 'admin', exp: Date.now() + maxAge * 1000 });
      res.setHeader(
        'Set-Cookie',
        `${BCR_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`
      );
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Body không hợp lệ' });
    }
  }

  if (pathname === '/admin/config' && req.method === 'GET') {
    if (!isBcrAdmin(req)) return sendJson(res, 401, { error: 'Unauthorized' });
    const cfg = loadBcrConfig();
    return sendJson(res, 200, {
      enabled: cfg.enabled,
      upstreamUrl: cfg.upstreamUrl,
      fallbackUrl: cfg.fallbackUrl,
      timeoutMs: cfg.timeoutMs,
      hasToken: Boolean(cfg.upstreamToken),
      primaryTest: bcrPrimaryTestState
    });
  }

  if (pathname === '/admin/config' && req.method === 'POST') {
    if (!isBcrAdmin(req)) return sendJson(res, 401, { error: 'Unauthorized' });
    try {
      const body = await parseBody(req);
      const current = loadBcrConfig();
      const next = {
        enabled: body?.enabled !== false,
        upstreamUrl: typeof body?.upstreamUrl === 'string' ? body.upstreamUrl.trim() : current.upstreamUrl,
        fallbackUrl: typeof body?.fallbackUrl === 'string' ? body.fallbackUrl.trim() : current.fallbackUrl,
        upstreamToken:
          typeof body?.upstreamToken === 'string' && body.upstreamToken.trim()
            ? body.upstreamToken.trim()
            : current.upstreamToken,
        timeoutMs: Math.min(15000, Math.max(1500, Number(body?.timeoutMs) || current.timeoutMs || 5000))
      };
      saveBcrConfig(next);
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Body không hợp lệ' });
    }
  }

  if (pathname === '/admin/config/test' && req.method === 'POST') {
    if (!isBcrAdmin(req)) return sendJson(res, 401, { error: 'Unauthorized' });
    try {
      const body = await parseBody(req);
      const cfg = loadBcrConfig();
      const targetUrl = String(body?.url || cfg.upstreamUrl || '').trim();
      if (!/^https?:\/\//i.test(targetUrl)) {
        return sendJson(res, 400, { ok: false, error: 'URL không hợp lệ' });
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
      const started = Date.now();
      try {
        const headers = { Accept: 'application/json' };
        const token = String(body?.token || cfg.upstreamToken || '').trim();
        if (token) headers.Authorization = `Bearer ${token}`;
        const r = await fetch(targetUrl, { headers, signal: controller.signal, cache: 'no-store' });
        return sendJson(res, 200, { ok: r.ok, status: r.status, latencyMs: Date.now() - started });
      } catch (err) {
        return sendJson(res, 200, { ok: false, status: 502, latencyMs: Date.now() - started, error: err.message });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Body không hợp lệ' });
    }
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return handleApi(req, res, pathname, requestUrl.searchParams);
  }

  if (pathname === '/favicon.svg') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return fs.createReadStream(path.join(ROOT, 'favicon.svg')).pipe(res);
  }

  if (pathname === '/tool' || pathname === '/tool.html' || pathname === '/bcr-client.html') {
    return serveHtmlFile(res, 'tool.html');
  }

  if (pathname === '/' || pathname === '/index.html') {
    const indexFile = path.join(ROOT, 'index.html');
    return fs.readFile(indexFile, (error, data) => {
      if (error) return sendJson(res, 500, { error: 'Không tải được giao diện.' });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(data);
    });
  }

  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end('Not found');
});

pollPredictApi();
setInterval(pollPredictApi, 2500);
// Tự động kiểm tra API BCR Primary khi khởi động và lặp lại mỗi 60 phút.
testBcrPrimary();
setInterval(testBcrPrimary, 60 * 60 * 1000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('HYGANGZ TOOL listening on port ' + PORT);
  startTelegramPolling().catch(error => console.error('[telegram] Bot startup failed:', error));
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
