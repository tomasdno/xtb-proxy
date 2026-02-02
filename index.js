import { WebSocket } from 'ws';
import { createServer } from 'http';

const PORT = process.env.PORT || 3000;
const XTB_ACCOUNT_ID = process.env.XTB_ACCOUNT_ID;
const XTB_PASSWORD = process.env.XTB_PASSWORD;
const PROXY_SECRET = process.env.PROXY_SECRET;
const XTB_WS_URL = process.env.XTB_WS_URL || 'wss://ws.xtb.com/demo';

if (!XTB_ACCOUNT_ID || !XTB_PASSWORD || !PROXY_SECRET) {
  console.error('Missing required environment variables');
  process.exit(1);
}

async function fetchXTBData() {
  return new Promise((resolve, reject) => {
    let trades = [], balance = null, step = 'login', resolved = false;
    
    const timeout = setTimeout(() => {
      if (!resolved) { resolved = true; try { ws?.close(); } catch (_) {} reject(new Error('Timeout')); }
    }, 25000);

    const cleanup = () => { clearTimeout(timeout); if (!resolved) { resolved = true; resolve({ trades, balance }); } };
    const sendCommand = (command, args) => { const p = { command }; if (args) p.arguments = args; ws.send(JSON.stringify(p)); };

    let ws;
    try { ws = new WebSocket(XTB_WS_URL); } catch (e) { clearTimeout(timeout); reject(e); return; }

    ws.on('open', () => sendCommand('login', { userId: XTB_ACCOUNT_ID, password: XTB_PASSWORD }));
    ws.on('message', (data) => {
      try {
        const r = JSON.parse(data.toString());
        if (step === 'login') {
          if (r.status) { step = 'getTrades'; sendCommand('getTrades', { openedOnly: true }); }
          else { cleanup(); ws.close(); reject(new Error('Login failed')); }
        } else if (step === 'getTrades') {
          if (r.status && r.returnData) trades = r.returnData.map(t => ({ symbol: t.symbol, type: t.cmd === 0 ? 'BUY' : 'SELL', volume: t.volume, openPrice: t.open_price, profit: t.profit, order: t.order }));
          step = 'getBalance'; sendCommand('getMarginLevel');
        } else if (step === 'getBalance') {
          if (r.status && r.returnData) balance = { balance: r.returnData.balance, equity: r.returnData.equity, margin: r.returnData.margin, currency: r.returnData.currency };
          sendCommand('logout'); cleanup(); try { ws.close(); } catch (_) {}
        }
      } catch (_) {}
    });
    ws.on('error', (e) => { if (!resolved) { resolved = true; clearTimeout(timeout); reject(e); } });
    ws.on('close', cleanup);
  });
}

createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Proxy-Secret');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.url === '/health') { res.writeHead(200); res.end(JSON.stringify({ status: 'ok' })); return; }
  if (req.url === '/sync' && req.method === 'POST') {
    if (req.headers['x-proxy-secret'] !== PROXY_SECRET) { res.writeHead(401); res.end(JSON.stringify({ error: 'Unauthorized' })); return; }
    try {
      const data = await fetchXTBData();
      res.writeHead(200); res.end(JSON.stringify({ success: true, data: { trades: data.trades, balance: data.balance, timestamp: Date.now() } }));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: e.message })); }
    return;
  }
  res.writeHead(404); res.end(JSON.stringify({ error: 'Not found' }));
}).listen(PORT, () => console.log(`Proxy running on port ${PORT}`));
