import * as http from 'http';
import * as os from 'os';
import QRCode from 'qrcode';
import { DatabaseService } from '../core/db';
import { TaskQueue } from '../core/queue';
import { SafetyController } from '../security/safety';

function getLocalIp(): string {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

const MOBILE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>AgentDesk Remote</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f5f5f7;color:#1d1d1f;margin:0;padding:16px}.card{background:rgba(255,255,255,.88);border:1px solid rgba(0,0,0,.07);border-radius:18px;padding:16px;margin-bottom:14px}textarea{width:100%;box-sizing:border-box;border:1px solid #d2d2d7;border-radius:12px;padding:10px;font-size:14px;min-height:80px}button{border:0;border-radius:12px;padding:10px 14px;font-size:14px;font-weight:600;cursor:pointer}.primary{background:#1d1d1f;color:#fff;width:100%;margin-top:8px}.danger{background:#fff;color:#d70015;border:1px solid #f5c2c7;width:100%}.approve{background:#1d1d1f;color:#fff;margin-right:8px}.reject{background:#f2f2f7;color:#1d1d1f}.item{border-top:1px solid #eee;padding-top:10px;margin-top:10px;font-size:13px}.badge{display:inline-block;font-size:11px;padding:2px 8px;border-radius:99px;background:#ececef;margin-left:6px}pre{white-space:pre-wrap;font-size:12px;color:#444;margin:6px 0 0}</style></head>
<body>
<div class="card"><h1 style="margin:0;font-size:20px">AgentDesk</h1><div style="font-size:12px;color:#6e6e73;margin:4px 0 12px">Remote Task Control</div>
<textarea id="prompt" placeholder="Send a task..."></textarea><button class="primary" onclick="sendTask()">Send Task</button></div>
<div class="card"><button class="danger" onclick="emergencyStop()">Emergency Stop</button></div>
<div id="approvals"></div><div class="card"><strong>Tasks</strong><div id="tasks">Loading...</div></div>
<script>
const token=new URLSearchParams(location.search).get('token')||'';
const api=(p,o={})=>fetch(p+(p.includes('?')?'&':'?')+'token='+encodeURIComponent(token),{headers:{'Content-Type':'application/json'},...o}).then(r=>r.json());
async function sendTask(){const e=document.getElementById('prompt');if(!e.value.trim())return;await api('/api/tasks',{method:'POST',body:JSON.stringify({prompt:e.value.trim()})});e.value='';refresh();}
async function emergencyStop(){if(confirm('Stop ALL tasks?')){await api('/api/stop',{method:'POST'});refresh();}}
async function decide(id,ok){await api('/api/approvals',{method:'POST',body:JSON.stringify({id,approved:ok})});refresh();}
function esc(s){return String(s||'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));}
async function refresh(){
  const d=await api('/api/state');if(d.error){document.getElementById('tasks').textContent=d.error;return;}
  document.getElementById('approvals').innerHTML=(d.approvals||[]).map(a=>'<div class="card"><strong>Approval: '+esc(a.title)+'</strong><pre>'+esc(a.description)+'</pre><div style="margin-top:8px"><button class="approve" onclick="decide(\\''+a.id+'\\',true)">Approve</button><button class="reject" onclick="decide(\\''+a.id+'\\',false)">Reject</button></div></div>').join('');
  document.getElementById('tasks').innerHTML=(d.tasks||[]).slice(0,15).map(t=>'<div class="item"><strong>'+esc(t.prompt)+'</strong><span class="badge">'+esc(t.status)+'</span><div style="color:#6e6e73;font-size:12px">'+esc(t.currentStep)+'</div>'+(t.result?'<pre>'+esc(t.result.slice(0,500))+'</pre>':'')+(t.error?'<pre style="color:#c00">'+esc(t.error)+'</pre>':'')+'</div>').join('')||'No tasks yet.';
}
refresh();setInterval(refresh,2500);
</script></body></html>`;

export class RemoteWebServer {
  private server: http.Server | null = null;
  private activePort = 0;

  constructor(private readonly db: DatabaseService, private readonly queue: TaskQueue, private readonly safety: SafetyController) {}

  sync(): void {
    const s = this.db.getSettings();
    if (!s.webEnabled) { this.stop(); return; }
    if (this.server && this.activePort === s.webPort) return;
    this.stop();
    this.start(s.webPort);
  }

  private start(port: number): void {
    this.server = http.createServer((req, res) => {
      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const token = urlObj.searchParams.get('token') || '';
      const validCode = this.db.getSettings().pairingCode;
      if (urlObj.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(MOBILE_HTML); return; }
      if (token !== validCode) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Invalid pairing code.' })); return; }
      const sendJson = (obj: unknown, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (urlObj.pathname === '/api/state' && req.method === 'GET') return sendJson({ tasks: this.db.listTasks().slice(0, 20), approvals: this.safety.listPendingApprovals() });
      if (req.method === 'POST') {
        let raw = '';
        req.on('data', (d) => (raw += d.toString()));
        req.on('end', () => {
          let body: Record<string, unknown> = {};
          try { body = JSON.parse(raw || '{}'); } catch {}
          if (urlObj.pathname === '/api/tasks') {
            const prompt = String(body.prompt || '').trim();
            if (!prompt) return sendJson({ error: 'Prompt required' }, 400);
            return sendJson({ ok: true, task: this.queue.enqueue(prompt, 'web') });
          }
          if (urlObj.pathname === '/api/approvals') return sendJson({ ok: this.safety.resolveApproval(String(body.id || ''), Boolean(body.approved)) });
          if (urlObj.pathname === '/api/stop') { this.safety.emergencyStop(); return sendJson({ ok: true }); }
          sendJson({ error: 'Not found' }, 404);
        });
        return;
      }
      sendJson({ error: 'Not found' }, 404);
    });
    this.server.listen(port, '0.0.0.0', () => { this.activePort = port; });
    this.server.on('error', () => { this.activePort = 0; });
  }

  stop(): void { if (this.server) { this.server.close(); this.server = null; this.activePort = 0; } }

  async getPairingInfo() {
    const s = this.db.getSettings();
    const localBase = `http://${getLocalIp()}:${s.webPort}`;
    const base = s.tunnelUrl.trim() ? s.tunnelUrl.trim().replace(/\/+$/, '') : localBase;
    const url = `${base}/?token=${encodeURIComponent(s.pairingCode)}`;
    const qrDataUrl = await QRCode.toDataURL(url, { width: 220, margin: 1 });
    return { running: Boolean(this.server), url, localUrl: `${localBase}/?token=${encodeURIComponent(s.pairingCode)}`, pairingCode: s.pairingCode, qrDataUrl };
  }
}