// Proxy API kết quả Tài Xỉu của nhà cung cấp; chạy server-side để tránh CORS trên trình duyệt.
const TX_URL = process.env.PROVIDER_TX_URL || 'https://exceptions-configurations-cycle-directory.trycloudflare.com/api/tx';
const TX_HISTORY_URL = process.env.PROVIDER_TX_HISTORY_URL || 'https://exceptions-configurations-cycle-directory.trycloudflare.com/api/tx/history';

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error('Nhà cung cấp trả về HTTP ' + response.status);
    return await response.json();
  } finally { clearTimeout(timer); }
}

function normalizeRow(row) {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.phien ?? '').trim();
  const dice = [row.xuc_xac_1, row.xuc_xac_2, row.xuc_xac_3].map(Number);
  const sum = Number(row.tong);
  const label = String(row.ket_qua || '').trim().toLocaleUpperCase('vi-VN');
  const result = label.includes('TÀI') ? 'Tài' : label.includes('XỈU') ? 'Xỉu' : '';
  if (!id || !result || dice.some(n => !Number.isInteger(n) || n < 1 || n > 6) ||
      !Number.isInteger(sum) || sum < 3 || sum > 18 || dice.reduce((a,b) => a+b,0) !== sum) return null;
  return { phien: id, ket_qua: result, thoi_gian: String(row.thoi_gian || ''), tong: sum,
    xuc_xac_1: dice[0], xuc_xac_2: dice[1], xuc_xac_3: dice[2] };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  try {
    const [currentResponse, historyRaw] = await Promise.all([fetchJson(TX_URL), fetchJson(TX_HISTORY_URL)]);
    const currentRaw = currentResponse?.data || currentResponse?.result || currentResponse;
    const current = normalizeRow(currentRaw);
    let historySource = [];
    if (Array.isArray(historyRaw)) historySource = historyRaw;
    else if (Array.isArray(historyRaw?.data)) historySource = historyRaw.data;
    else if (Array.isArray(historyRaw?.history)) historySource = historyRaw.history;
    else if (Array.isArray(historyRaw?.records)) historySource = historyRaw.records;
    else if (Array.isArray(historyRaw?.result)) historySource = historyRaw.result;
    const history = historySource.map(normalizeRow).filter(Boolean);
    if (!current && !history.length) throw new Error('API không trả về kết quả hợp lệ.');
    const merged = new Map();
    history.forEach(item => merged.set(item.phien, item));
    if (current) merged.set(current.phien, current);
    const rows = Array.from(merged.values()).sort((a,b) => Number(b.phien)-Number(a.phien));
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(200).json({ current, history: rows, fetchedAt: new Date().toISOString() });
  } catch (error) {
    console.error('Provider results API:', error.message);
    return res.status(502).json({ error: error.name === 'AbortError' ? 'Kết nối API nhà cung cấp quá thời gian chờ.' : (error.message || 'Không thể kết nối API nhà cung cấp.') });
  }
};
