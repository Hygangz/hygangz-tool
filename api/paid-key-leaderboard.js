const admin = require('firebase-admin');

function getApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing Firebase service account configuration.');
  return admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://hygangz-tool-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}

function maskUsername(value) {
  const name = String(value || 'Khach hang').trim().replace(/[<>"'&]/g, '');
  if (name.length <= 2) return name.charAt(0) + '*';
  return name.charAt(0) + '*'.repeat(Math.min(name.length - 2, 6)) + name.charAt(name.length - 1);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    const snapshot = await getApp().database().ref('orders').once('value');
    const totals = new Map();
    snapshot.forEach(child => {
      const order = child.val() || {};
      if (order.status !== 'approved' || !order.uid) return;
      const current = totals.get(order.uid) || {
        username: order.username || 'Khach hang',
        totalPaid: 0,
        orderCount: 0
      };
      current.totalPaid += Math.max(0, Number(order.amount) || 0);
      current.orderCount += 1;
      if (!current.username || current.username === 'Khach hang') {
        current.username = order.username || order.email || 'Khach hang';
      }
      totals.set(order.uid, current);
    });
    const top = Array.from(totals.values())
      .sort((a, b) => b.totalPaid - a.totalPaid || b.orderCount - a.orderCount)
      .slice(0, 3)
      .map(item => ({
        username: maskUsername(item.username),
        totalPaid: item.totalPaid,
        orderCount: item.orderCount
      }));
    return res.status(200).json({ top });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to load paid customer leaderboard.' });
  }
};
