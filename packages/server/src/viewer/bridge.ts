import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ActivityEntry, ClientMessage, RenderRequest, ServerMessage, TextureInfo } from '@barm3/shared';
import { UserError, type ProjectStore } from '../store.js';
import { buildAtlas } from '../texture/atlas.js';
import { encodePng } from '../texture/png.js';
import { HeadlessViewer } from './headless.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

interface Client {
  ws: WebSocket;
  role: 'viewer' | 'headless' | 'unknown';
}

/** İzleme arayüzünü sunar, WebSocket ile canlı durum yayınlar ve ekran görüntüsü ister. */
export class ViewerBridge {
  private server: Server | null = null;
  private clients = new Set<Client>();
  private pending = new Map<string, { resolve: (dataUrl: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private activity: ActivityEntry[] = [];
  private headless: HeadlessViewer;
  private textureCache: { revision: number; texture: TextureInfo | null } | null = null;
  port = 0;

  constructor(
    private store: ProjectStore,
    private webDir: string,
  ) {
    this.headless = new HeadlessViewer(() => this.url);
    store.on('change', () => this.broadcastState());
  }

  get url() {
    return `http://localhost:${this.port}/`;
  }

  async start(preferredPort: number): Promise<number> {
    for (let port = preferredPort; port < preferredPort + 20; port++) {
      try {
        await this.listen(port);
        this.port = port;
        return port;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
      }
    }
    throw new Error(`${preferredPort}-${preferredPort + 19} aralığında boş port yok`);
  }

  private listen(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
        let file = path.join(this.webDir, urlPath === '/' ? 'index.html' : urlPath);
        if (!file.startsWith(this.webDir) || !existsSync(file) || statSync(file).isDirectory()) file = path.join(this.webDir, 'index.html');
        if (!existsSync(file)) {
          res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('BARM3 arayüzü derlenmemiş. Proje kökünde `npm run build` çalıştır.');
          return;
        }
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        createReadStream(file).pipe(res);
      });
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        this.server = server;
        const wss = new WebSocketServer({ server });
        wss.on('connection', (ws) => this.onConnection(ws));
        resolve();
      });
    });
  }

  private onConnection(ws: WebSocket) {
    const client: Client = { ws, role: 'unknown' };
    this.clients.add(client);
    ws.on('close', () => this.clients.delete(client));
    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        client.role = msg.role;
        this.sendTo(client, { type: 'history', entries: this.activity });
        const state = this.stateMessage();
        if (state) this.sendTo(client, state);
      } else if (msg.type === 'render_result') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.dataUrl) p.resolve(msg.dataUrl);
        else p.reject(new Error(msg.error ?? 'render başarısız'));
      }
    });
  }

  private sendTo(client: Client, msg: ServerMessage) {
    if (client.ws.readyState === client.ws.OPEN) client.ws.send(JSON.stringify(msg));
  }

  private broadcast(msg: ServerMessage) {
    for (const c of this.clients) if (c.role !== 'unknown') this.sendTo(c, msg);
  }

  /** İzleyiciye gönderilen durum: proje + dışa aktarılacak doku atlasının aynısı. */
  private stateMessage(): ServerMessage | null {
    if (!this.store.hasProject) return null;
    const { project, revision } = this.store;
    if (this.textureCache?.revision !== revision) {
      let texture: TextureInfo | null = null;
      if (project.cubes.length) {
        const atlas = buildAtlas(project);
        texture = {
          width: atlas.width,
          height: atlas.height,
          png: encodePng(atlas.width, atlas.height, atlas.rgba).toString('base64'),
          uv: Object.fromEntries([...atlas.cubes].map(([id, c]) => [id, c.faces])),
        };
      }
      this.textureCache = { revision, texture };
    }
    return { type: 'state', project, revision, texture: this.textureCache.texture };
  }

  broadcastState() {
    if (!this.hasListeners()) return;
    const state = this.stateMessage();
    if (state) this.broadcast(state);
  }

  private hasListeners() {
    return [...this.clients].some((c) => c.role !== 'unknown');
  }

  logActivity(entry: ActivityEntry, changed?: string[]) {
    this.activity.push(entry);
    if (this.activity.length > 200) this.activity.shift();
    this.broadcast({ type: 'activity', entry, changed });
  }

  get viewerCount() {
    return [...this.clients].filter((c) => c.role === 'viewer').length;
  }

  /** PNG (base64, data URL öneki olmadan) döndürür. Açık tarayıcı yoksa headless tarayıcı başlatır. */
  async render(request: RenderRequest): Promise<string> {
    // Yeni açılan bir sekme henüz bağlanıyor olabilir; headless başlatmadan önce kısa süre bekle.
    let client = this.pickRenderer() ?? (await this.waitForRenderer(2500).catch(() => undefined));
    if (!client) {
      try {
        await this.headless.ensure();
      } catch (e) {
        throw new UserError((e as Error).message);
      }
      client = await this.waitForRenderer(15000);
    }
    const id = randomUUID();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Render zaman aşımı (20 sn).'));
      }, 20000);
      this.pending.set(id, { resolve, reject, timer });
      this.sendTo(client!, { type: 'render', id, request });
    });
    return dataUrl.replace(/^data:image\/png;base64,/, '');
  }

  private pickRenderer(): Client | undefined {
    const ready = [...this.clients].filter((c) => c.role !== 'unknown' && c.ws.readyState === c.ws.OPEN);
    // Arka plan sekmeleri requestAnimationFrame'i durdurabilir; headless varsa onu tercih etme sebebi yok,
    // render isteği rAF'e bağlı değil. Gerçek izleyiciyi tercih et.
    return ready.find((c) => c.role === 'viewer') ?? ready.find((c) => c.role === 'headless');
  }

  private async waitForRenderer(timeoutMs: number): Promise<Client> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const c = this.pickRenderer();
      if (c) return c;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Render için izleyici bağlanamadı.');
  }

  async close() {
    await this.headless.close();
    for (const c of this.clients) c.ws.close();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
