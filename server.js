const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const ROOT = __dirname;
const API_ROOT = path.join(ROOT, 'api');
const PORT = Number(process.env.PORT || 10000);
const MAX_BODY_BYTES = 1024 * 1024;

const LIVE_API_URL =
  process.env.LIVE_API_URL ||
  'https://context-builder-trace-soup.trycloudflare.com/api/tx';
const HISTORY_API_URL =
  process.env.HISTORY_API_URL ||
  'https://context-builder-trace-soup.trycloudflare.com/api/tx/history';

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

function normalizeResult(item) {
  if (!item || typeof item !== 'object') return null;
  const raw = String(item.ket_qua || '').trim().toLowerCase();
  if (raw.includes('tài') || raw === 'tai' || raw === 't') return 'T';
  if (raw.includes('xỉu') || raw === 'xiu' || raw === 'x') return 'X';
  if (typeof item.tong === 'number') return item.tong >= 11 ? 'T' : 'X';
  return null;
}

function analyzeSeries(series) {
  if (series.length < 5) {
    return {
      prediction: 'CHỜ',
      confidence: 50,
      pattern: `Chưa đủ mẫu (${series.length}/5 phiên)`
    };
  }

  const recent = series.slice(-20);
  const n = recent.length;
  const r1 = recent[n - 1];
  const r2 = recent[n - 2];
  const r3 = recent[n - 3];
  const r4 = recent[n - 4];

  if (r1 === r2 && r2 === r3) {
    let streak = 3;
    for (let i = n - 4; i >= 0; i--) {
      if (recent[i] === r1) streak++;
      else break;
    }
    return {
      prediction: r1 === 'T' ? 'TÀI' : 'XỈU',
      confidence: Math.min(62 + streak * 4, 84),
      pattern: `Cầu Bệt (${streak} phiên ${r1 === 'T' ? 'Tài' : 'Xỉu'})`
    };
  }

  if (r1 !== r2 && r2 !== r3 && r3 !== r4) {
    return {
      prediction: r1 === 'T' ? 'XỈU' : 'TÀI',
      confidence: 67,
      pattern: 'Cầu 1-1 (Đảo chiều)'
    };
  }

  if (r1 === r2 && r2 !== r3 && r3 === r4) {
    return {
      prediction: r1 === 'T' ? 'XỈU' : 'TÀI',
      confidence: 65,
      pattern: 'Cầu 2-2'
    };
  }

  let follow = 0;
  let flip = 0;
  for (let i = 0; i < recent.length - 1; i++) {
    if (recent[i] === r1) {
      if (recent[i + 1] === r1) follow++;
      else flip++;
    }
  }
  const total = follow + flip || 1;
  if (follow >= flip) {
    return {
      prediction: r1 === 'T' ? 'TÀI' : 'XỈU',
      confidence: Math.min(Math.max(Math.round((follow / total) * 100), 52), 78),
      pattern: 'Markov (Theo xu hướng)'
    };
  }

  return {
    prediction: r1 === 'T' ? 'XỈU' : 'TÀI',
    confidence: Math.min(Math.max(Math.round((flip / total) * 100), 52), 78),
    pattern: 'Markov (Đảo chiều)'
  };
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
    try {
      const histData = await fetchJson(HISTORY_API_URL);
      if (Array.isArray(histData)) list = histData;
      else if (Array.isArray(histData?.data)) list = histData.data;
      else if (Array.isArray(histData?.history)) list = histData.history;
    } catch (_) {}

    const liveData = await fetchJson(LIVE_API_URL);
    const latestItem = liveData?.data || liveData;

    if (latestItem && latestItem.phien !== undefined) {
      const exists = list.some(item => String(item.phien) === String(latestItem.phien));
      if (!exists) list = [...list, latestItem];
    }

    const uniqueMap = new Map();
    for (const item of list) {
      if (item && item.phien !== undefined) {
        uniqueMap.set(String(item.phien), item);
      }
    }

    const sortedRecords = Array.from(uniqueMap.values())
      .sort((a, b) => Number(a.phien) - Number(b.phien))
      .slice(-50);

    const series = sortedRecords.map(normalizeResult).filter(Boolean);
    const topRecord = sortedRecords[sortedRecords.length - 1] || latestItem || null;
    const currentPhien = topRecord?.phien ?? null;

    if (currentPhien !== predictState.lastSession || series.length !== predictState.history.length) {
      const analysis = analyzeSeries(series);
      predictState.lastSession = currentPhien;
      predictState.latestRecord = topRecord;
      predictState.records = sortedRecords.slice(-20);
      predictState.history = series.slice(-30);
      predictState.prediction = analysis.prediction;
      predictState.confidence = analysis.confidence;
      predictState.pattern = analysis.pattern;
      predictState.updatedAt = new Date().toISOString();
      predictState.error = null;
    }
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

function serveIndex(res) {
  const file = path.join(ROOT, 'index.html');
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

async function handleApi(req, res, pathname, searchParams) {
  if (pathname === '/api/predict') {
    return sendJson(res, 200, predictState);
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

  if (pathname === '/healthz') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('ok');
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return handleApi(req, res, pathname, requestUrl.searchParams);
  }

  if (pathname === '/' || pathname === '/index.html') {
    return serveIndex(res);
  }

  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end('Not found');
});

pollPredictApi();
setInterval(pollPredictApi, 2500);

server.listen(PORT, '0.0.0.0', () => {
  console.log('HYGANGZ TOOL listening on port ' + PORT);
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
