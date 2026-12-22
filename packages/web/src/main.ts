import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  evaluatePose,
  frameGrid,
  FORMATS,
  type ActivityEntry,
  type Animation,
  type ClientMessage,
  type Pose,
  type Project,
  type RenderRequest,
  type ServerMessage,
  type TextureInfo,
  type ViewName,
} from '@barm3/shared';
import { addLights, applyPose, buildGrid, buildModel, disposeModel, fitOrthoCamera, loadAtlas, VIEW_DEFS, type Atlas } from './scene';

const headless = new URLSearchParams(location.search).has('headless');
if (headless) document.body.classList.add('headless');

const BG = 0x2a2d33;
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

let project: Project | null = null;
let atlas: Atlas | null = null;
/** Son durumun dokusu yüklenene kadar bekleyen söz (render_view bunu bekler). */
let atlasReady: Promise<void> = Promise.resolve();
let stateSeq = 0;
let highlight = new Set<string>();
let highlightTimer: number | undefined;
let framed = false;

// animasyon önizlemesi
let animName: string | null = null;
let animTime = 0;
let playing = true;

function currentAnimation(): Animation | undefined {
  return animName ? project?.animations?.find((a) => a.name === animName) : undefined;
}

function currentPose(): Pose | undefined {
  const anim = currentAnimation();
  return anim ? evaluatePose(anim, animTime) : undefined;
}

// ---------------- canlı görünüm ----------------

const viewport = $('#viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(BG);
addLights(scene);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
camera.position.set(-40, 36, -40);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 8, 0);
controls.enableDamping = true;

let modelObj: THREE.Group | null = null;
let gridObj: THREE.Group | null = null;

const opt = {
  edges: $<HTMLInputElement>('#opt-edges'),
  grid: $<HTMLInputElement>('#opt-grid'),
  bones: $<HTMLInputElement>('#opt-bones'),
  follow: $<HTMLInputElement>('#opt-follow'),
};

function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    if (o instanceof THREE.LineSegments && o.geometry.type === 'BufferGeometry') o.geometry.dispose();
  });
}

/** Modelin (ya da focus verilirse sadece o küplerin) sınır kutusu. */
function modelBox(obj: THREE.Object3D | null, focus?: Set<string>): THREE.Box3 {
  const box = new THREE.Box3();
  if (obj && focus) for (const child of obj.children) {
    if (focus.has(child.userData.cubeId)) box.expandByObject(child);
  }
  else if (obj) box.setFromObject(obj);
  if (box.isEmpty()) box.set(new THREE.Vector3(-8, 0, -8), new THREE.Vector3(8, 16, 8));
  return box;
}

function rebuild() {
  if (modelObj) {
    scene.remove(modelObj);
    disposeModel(modelObj);
  }
  if (gridObj) {
    scene.remove(gridObj);
    disposeGroup(gridObj);
  }
  modelObj = null;
  gridObj = null;
  if (!project) return;
  modelObj = buildModel(project, { edges: opt.edges.checked, bones: opt.bones.checked, highlight, atlas, pose: currentPose() });
  scene.add(modelObj);
  if (opt.grid.checked) {
    gridObj = buildGrid(project, project.cubes.length ? new THREE.Box3().setFromObject(modelObj) : null);
    scene.add(gridObj);
  }
  if (!framed && project.cubes.length) {
    frameView('iso');
    framed = true;
  }
}

function frameView(view: Exclude<ViewName, 'overview'>) {
  const box = modelBox(modelObj);
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 8);
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
  const def = VIEW_DEFS[view];
  camera.up.copy(def.up);
  camera.position.copy(center).addScaledVector(def.dir, dist);
  controls.target.copy(center);
  controls.update();
  camera.up.set(0, 1, 0);
}

function resize() {
  const w = viewport.clientWidth || window.innerWidth;
  const h = viewport.clientHeight || window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

const animUi = {
  select: $<HTMLSelectElement>('#anim-select'),
  play: $<HTMLButtonElement>('#anim-play'),
  time: $<HTMLInputElement>('#anim-time'),
  label: $('#anim-label'),
};

function updateAnimationUi() {
  const anim = currentAnimation();
  animUi.play.textContent = playing ? '❚❚' : '▶';
  animUi.play.disabled = !anim;
  animUi.time.disabled = !anim;
  if (anim) {
    animUi.time.max = String(anim.length);
    animUi.time.value = String(animTime);
    animUi.label.textContent = `${animTime.toFixed(2)} / ${anim.length}s`;
  } else animUi.label.textContent = '';
}

/** Durum değişince seçim listesini günceller; seçili animasyon silindiyse ilkine geçer. */
function syncAnimationList() {
  const anims = project?.animations ?? [];
  if (animName && !anims.some((a) => a.name === animName)) animName = null;
  if (!animName && anims.length) animName = anims[0].name;
  animUi.select.innerHTML = '';
  const none = new Option('— poz yok —', '');
  animUi.select.add(none);
  for (const a of anims) animUi.select.add(new Option(`${a.name} (${a.length}s)`, a.name));
  animUi.select.value = animName ?? '';
  updateAnimationUi();
}

animUi.select.addEventListener('change', () => {
  animName = animUi.select.value || null;
  animTime = 0;
  rebuild();
  updateAnimationUi();
});
animUi.play.addEventListener('click', () => {
  playing = !playing;
  updateAnimationUi();
});
animUi.time.addEventListener('input', () => {
  playing = false;
  animTime = Number(animUi.time.value);
  if (modelObj && project) applyPose(modelObj, project, currentPose());
  updateAnimationUi();
});

let lastFrame = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  const anim = currentAnimation();
  if (anim && playing && modelObj && project) {
    animTime += dt;
    if (anim.loop === 'loop') animTime %= anim.length;
    else if (animTime > anim.length + 0.6) animTime = 0; // once/hold: kısa bekleyip baştan
    applyPose(modelObj, project, evaluatePose(anim, animTime));
    updateAnimationUi();
  }
  controls.update();
  renderer.render(scene, camera);
});

for (const b of document.querySelectorAll<HTMLButtonElement>('#views button'))
  b.addEventListener('click', () => frameView(b.dataset.view as Exclude<ViewName, 'overview'>));
for (const el of [opt.edges, opt.grid, opt.bones]) el.addEventListener('change', rebuild);

// ---------------- üst bilgi + aktivite ----------------

function updateInfo() {
  const info = $('#project-info');
  if (!project) return;
  info.innerHTML = '';
  const b = document.createElement('b');
  b.textContent = project.name;
  info.append(b, ` · ${FORMATS[project.type].label} · ${project.cubes.length} küp · ${project.bones.length} kemik · ${project.namespace}`);
}

const activityList = $('#activity');
function addActivity(entry: ActivityEntry, fresh: boolean) {
  const li = document.createElement('li');
  if (!entry.ok) li.classList.add('err');
  if (fresh) li.classList.add('fresh');
  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = new Date(entry.time).toLocaleTimeString();
  const tool = document.createElement('div');
  tool.className = 'tool';
  tool.textContent = entry.tool;
  const summary = document.createElement('div');
  summary.className = 'summary';
  summary.textContent = entry.summary;
  li.append(time, tool, summary);
  activityList.prepend(li);
  while (activityList.children.length > 200) activityList.lastChild?.remove();
}

function updateTexturePanel(texture: TextureInfo | null) {
  const img = $<HTMLImageElement>('#atlas');
  const label = $('#atlas-size');
  if (!texture) {
    img.removeAttribute('src');
    label.textContent = '';
    return;
  }
  img.src = `data:image/png;base64,${texture.png}`;
  label.textContent = `${texture.width}×${texture.height}`;
}

function setConnected(on: boolean) {
  const c = $('#conn');
  c.classList.toggle('on', on);
  c.classList.toggle('off', !on);
  c.querySelector('b')!.textContent = on ? 'bağlı' : 'bağlantı yok';
}

// ---------------- ekran görüntüsü (render_view) ----------------

let shotRenderer: THREE.WebGLRenderer | null = null;

async function renderImage(req: RenderRequest): Promise<string> {
  await atlasReady;
  if (!project) throw new Error('Açık proje yok');
  shotRenderer ??= new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  const r = shotRenderer;
  r.setPixelRatio(1);
  r.setSize(req.width, req.height, false);
  r.setScissorTest(true);

  const s = new THREE.Scene();
  s.background = new THREE.Color(BG);
  addLights(s);
  // Her hücre: bir görüş açısı + (animasyon varsa) bir an
  const anim = req.animation ? project.animations?.find((a) => a.name === req.animation) : undefined;
  if (req.animation && !anim) throw new Error(`Animasyon yok: ${req.animation}`);
  type Cell = { view: Exclude<ViewName, 'overview'>; time?: number };
  let cells: Cell[];
  if (anim && req.frames && req.frames > 1) {
    const n = req.frames;
    // döngüde son kare ilk kareyle aynıdır; tekrar çizme
    const step = anim.loop === 'loop' ? anim.length / n : anim.length / (n - 1);
    const view = req.view === 'overview' ? 'right' : req.view;
    cells = Array.from({ length: n }, (_, i) => ({ view, time: +(i * step).toFixed(4) }));
  } else {
    const views: Exclude<ViewName, 'overview'>[] = req.view === 'overview' ? ['front', 'right', 'top', 'iso'] : [req.view];
    cells = views.map((view) => ({ view, time: anim ? (req.time ?? 0) : undefined }));
  }
  const poseAt = (t: number | undefined) => (anim && t !== undefined ? evaluatePose(anim, t) : undefined);

  const model = buildModel(project, {
    edges: req.edges !== false,
    bones: !!req.showBones,
    highlight: new Set(req.highlight ?? []),
    atlas,
    pose: poseAt(cells[0].time),
  });
  s.add(model);
  // Kamera tüm karelerdeki pozları kapsasın, böylece kareler aynı ölçekte olur
  const focus = req.focus?.length ? new Set(req.focus) : undefined;
  const box = modelBox(model, focus);
  for (const c of cells.slice(1)) {
    applyPose(model, project, poseAt(c.time));
    box.union(modelBox(model, focus));
  }
  const fullBox = focus ? modelBox(model) : box;
  let grid: THREE.Group | null = null;
  if (req.showGrid !== false) {
    grid = buildGrid(project, project.cubes.length ? fullBox : null);
    s.add(grid);
  }

  const strip = !!(anim && req.frames && req.frames > 1);
  const { cols, rows } = strip ? frameGrid(cells.length) : cells.length > 1 ? { cols: 2, rows: 2 } : { cols: 1, rows: 1 };
  const cw = Math.floor(req.width / cols);
  const ch = Math.floor(req.height / rows);
  const cam = new THREE.OrthographicCamera();
  cells.forEach((c, i) => {
    applyPose(model, project!, poseAt(c.time));
    const x = (i % cols) * cw;
    const yTop = Math.floor(i / cols) * ch;
    const y = req.height - yTop - ch; // WebGL alt-sol orijin
    r.setViewport(x, y, cw, ch);
    r.setScissor(x, y, cw, ch);
    fitOrthoCamera(cam, VIEW_DEFS[c.view], box, cw / ch);
    r.render(s, cam);
  });
  r.setScissorTest(false);
  const views = cells.map((c) => c.view);

  const out = document.createElement('canvas');
  out.width = req.width;
  out.height = req.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(r.domElement, 0, 0);
  ctx.font = '600 13px system-ui, sans-serif';
  views.forEach((v, i) => {
    const x = (i % cols) * cw;
    const y = Math.floor(i / cols) * ch;
    const t = cells[i].time;
    const label = strip ? `t=${t}s` : t === undefined ? VIEW_DEFS[v].label : `${VIEW_DEFS[v].label} · ${anim!.name} t=${t}s`;
    const w = ctx.measureText(label).width + 12;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x + 6, y + 6, w, 20);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, x + 12, y + 21);
    if (cols > 1) {
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
    }
  });
  const size = box.getSize(new THREE.Vector3());
  const footer = strip
    ? `${project.name} · ${anim!.name} (${anim!.length}s, ${anim!.loop}) · ${VIEW_DEFS[cells[0].view].label}`
    : project.cubes.length
      ? `${project.name}: ${project.cubes.length} küp, boyut ${+size.x.toFixed(2)}×${+size.y.toFixed(2)}×${+size.z.toFixed(2)} birim (16 = 1 blok)`
      : `${project.name}: boş`;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, req.height - 22, ctx.measureText(footer).width + 16, 22);
  ctx.fillStyle = '#d8d8d8';
  ctx.fillText(footer, 8, req.height - 7);

  if (grid) disposeGroup(grid);
  disposeModel(model);
  return out.toDataURL('image/png');
}

// ---------------- WebSocket ----------------

let ws: WebSocket | null = null;

function send(msg: ClientMessage) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    setConnected(true);
    send({ type: 'hello', role: headless ? 'headless' : 'viewer' });
  };
  ws.onclose = () => {
    setConnected(false);
    setTimeout(connect, 1000);
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data) as ServerMessage;
    switch (msg.type) {
      case 'state': {
        const switched = project?.name !== msg.project.name;
        const seq = ++stateSeq;
        project = msg.project;
        if (switched) {
          framed = false;
          animName = null;
          animTime = 0;
        }
        syncAnimationList();
        updateInfo();
        updateTexturePanel(msg.texture);
        atlasReady = (msg.texture ? loadAtlas(msg.texture) : Promise.resolve(null)).then(
          (a) => {
            if (seq !== stateSeq) return; // daha yeni bir durum geldi
            atlas?.material.map?.dispose();
            atlas?.material.dispose();
            atlas = a;
            rebuild();
          },
          (e) => console.error('doku yüklenemedi', e),
        );
        break;
      }
      case 'history':
        activityList.innerHTML = '';
        for (const e of msg.entries) addActivity(e, false);
        break;
      case 'activity':
        addActivity(msg.entry, true);
        if (msg.changed?.length && opt.follow.checked) {
          highlight = new Set(msg.changed);
          rebuild();
          clearTimeout(highlightTimer);
          highlightTimer = window.setTimeout(() => {
            highlight = new Set();
            rebuild();
          }, 2500);
        }
        break;
      case 'render':
        renderImage(msg.request).then(
          (dataUrl) => send({ type: 'render_result', id: msg.id, dataUrl }),
          (e) => send({ type: 'render_result', id: msg.id, error: String((e as Error).message ?? e) }),
        );
        break;
    }
  };
}
connect();
