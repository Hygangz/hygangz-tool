const LIVE_API_URL =
  process.env.LIVE_API_URL ||
  'https://context-builder-trace-soup.trycloudflare.com/api/tx';
const HISTORY_API_URL =
  process.env.HISTORY_API_URL ||
  'https://context-builder-trace-soup.trycloudflare.com/api/tx/history';

const state = {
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

let pollerStarted = false;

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

  // 1. Cầu Bệt (>= 3 phiên liên tiếp)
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

  // 2. Cầu 1-1
  if (r1 !== r2 && r2 !== r3 && r3 !== r4) {
    return {
      prediction: r1 === 'T' ? 'XỈU' : 'TÀI',
      confidence: 67,
      pattern: 'Cầu 1-1 (Đảo chiều)'
    };
  }

  // 3. Cầu 2-2
  if (r1 === r2 && r2 !== r3 && r3 === r4) {
    return {
      prediction: r1 === 'T' ? 'XỈU' : 'TÀI',
      confidence: 65,
      pattern: 'Cầu 2-2'
    };
  }

  // 4. Markov bậc 1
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

async function pollApi() {
  try {
    let list = [];
    try {
      const histData = await fetchJson(HISTORY_API_URL);
      if (Array.isArray(histData)) list = histData;
      else if (Array.isArray(histData?.data)) list = histData.data;
      else if (Array.isArray(histData?.history)) list = histData.history;
    } catch (_) {
      // Nếu /history chưa trả mảng thì vẫn dùng /api/tx để gom dần
    }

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

    if (currentPhien !== state.lastSession || series.length !== state.history.length) {
      const analysis = analyzeSeries(series);
      state.lastSession = currentPhien;
      state.latestRecord = topRecord;
      state.records = sortedRecords.slice(-20);
      state.history = series.slice(-30);
      state.prediction = analysis.prediction;
      state.confidence = analysis.confidence;
      state.pattern = analysis.pattern;
      state.updatedAt = new Date().toISOString();
      state.error = null;
    }
  } catch (err) {
    state.error = err.message || 'Lỗi kết nối API nguồn';
  }
}

function startPoller() {
  if (pollerStarted) return;
  pollerStarted = true;
  pollApi();
  setInterval(pollApi, 2500);
}

async function handler(req, res) {
  startPoller();
  res.status(200).json(state);
}

handler.startPoller = startPoller;
module.exports = handler;
