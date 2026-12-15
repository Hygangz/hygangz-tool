const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const predictHandler = require('./api/predict');

const ROOT = __dirname;
const API_ROOT = path.join(ROOT, 'api');
const PORT = Number(process.env.PORT || 10000);
const MAX_BODY_BYTES = 1024 * 1024;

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

  // The app is a single-page interface; do not expose server or API source files.
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end('Not found');
});

if (typeof predictHandler.startPoller === 'function') {
  predictHandler.startPoller();
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('HYGANGZ TOOL listening on port ' + PORT);
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
