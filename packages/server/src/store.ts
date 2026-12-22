import { EventEmitter } from 'node:events';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_PALETTE,
  FORMATS,
  JAVA_ROTATION_ANGLES,
  isRotated,
  resolveColor,
  type Bone,
  type Cube,
  type Project,
  type ProjectType,
  type Target,
  type Vec3,
} from '@barm3/shared';
import { boxContains, boxesOverlap, normalizeBox } from './geometry/boxes.js';
import { paintErrors } from './texture/paint.js';
import { greedyMerge, isVoxelCompatible, MAX_VOXELS_PER_OP, rasterizeCube, vkey, type VoxelMap } from './geometry/voxels.js';

export class UserError extends Error {}

const HISTORY_LIMIT = 200;

export interface ChangeInfo {
  label: string;
  changed: string[];
}

export class ProjectStore extends EventEmitter {
  private _project: Project | null = null;
  private undoStack: Array<{ label: string; snapshot: string }> = [];
  private redoStack: Array<{ label: string; snapshot: string }> = [];
  private saveTimer: NodeJS.Timeout | null = null;
  private saveSeq = 0;
  revision = 0;

  constructor(readonly workspaceDir: string) {
    super();
  }

  get projectsDir() {
    return path.join(this.workspaceDir, 'projects');
  }

  get exportsDir() {
    return path.join(this.workspaceDir, 'exports');
  }

  get project(): Project {
    if (!this._project) throw new UserError('Açık proje yok. Önce new_model veya open_project kullan.');
    return this._project;
  }

  get hasProject() {
    return this._project !== null;
  }

  // ---- proje yaşam döngüsü ----

  create(name: string, type: ProjectType, namespace: string): Project {
    const project: Project = {
      version: 1,
      name,
      type,
      namespace,
      palette: { ...DEFAULT_PALETTE },
      bones: [],
      cubes: [],
      nextId: 1,
    };
    if (FORMATS[type].requiresBone) project.bones.push({ name: 'root', parent: null, pivot: [0, 0, 0], rotation: [0, 0, 0] });
    this.setProject(project);
    return project;
  }

  setProject(project: Project) {
    this.flushSave();
    this._project = project;
    this.undoStack = [];
    this.redoStack = [];
    this.revision++;
    this.emitChange({ label: 'open', changed: [] });
    this.scheduleSave();
  }

  async listProjects(): Promise<string[]> {
    try {
      const files = await readdir(this.projectsDir);
      return files.filter((f) => f.endsWith('.barm3.json')).map((f) => f.replace(/\.barm3\.json$/, ''));
    } catch {
      return [];
    }
  }

  async open(name: string): Promise<Project> {
    const file = path.join(this.projectsDir, `${name}.barm3.json`);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      throw new UserError(`Proje bulunamadı: ${name}`);
    }
    const project = JSON.parse(text) as Project;
    this.setProject(project);
    return project;
  }

  async save(): Promise<string | null> {
    if (!this._project) return null;
    await mkdir(this.projectsDir, { recursive: true });
    const file = path.join(this.projectsDir, `${this._project.name}.barm3.json`);
    // Önce geçici dosyaya yaz, sonra adını değiştir: süreç yazma sırasında kapanırsa (ör. oturum kapanırken)
    // proje dosyası boş kalmaz. Aynı anda iki kayıt çakışmasın diye geçici ad her kayıtta farklıdır.
    const tmp = `${file}.${process.pid}.${++this.saveSeq}.tmp`;
    await writeFile(tmp, JSON.stringify(this._project, null, 1));
    await rename(tmp, file);
    return file;
  }

  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save().catch((e) => console.error('[barm3] otomatik kayıt hatası:', e));
    }, 300);
  }

  flushSave() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      void this.save();
    }
  }

  private emitChange(info: ChangeInfo) {
    this.emit('change', info);
  }

  // ---- değişiklik + geçmiş ----

  /**
   * Tüm değişiklikler buradan geçer: anlık görüntü alınır, fn çalışır, format kuralları doğrulanır.
   * Hata olursa proje eski haline döner.
   */
  mutate<T>(label: string, fn: (p: Project) => T, changed: (result: T) => string[] = () => []): T {
    const project = this.project;
    const snapshot = JSON.stringify(project);
    try {
      const result = fn(project);
      for (const cube of project.cubes) if (cube.voxel && !isVoxelCompatible(cube)) cube.voxel = false;
      const errors = validateProject(project);
      if (errors.length) throw new UserError(errors.slice(0, 8).join('\n'));
      this.undoStack.push({ label, snapshot });
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
      this.redoStack = [];
      this.revision++;
      this.emitChange({ label, changed: changed(result) });
      this.scheduleSave();
      return result;
    } catch (e) {
      this._project = JSON.parse(snapshot) as Project;
      throw e;
    }
  }

  undo(steps = 1): string[] {
    const labels: string[] = [];
    for (let i = 0; i < steps && this.undoStack.length; i++) {
      const entry = this.undoStack.pop()!;
      this.redoStack.push({ label: entry.label, snapshot: JSON.stringify(this.project) });
      this._project = JSON.parse(entry.snapshot);
      labels.push(entry.label);
    }
    if (labels.length) this.afterHistoryMove();
    return labels;
  }

  redo(steps = 1): string[] {
    const labels: string[] = [];
    for (let i = 0; i < steps && this.redoStack.length; i++) {
      const entry = this.redoStack.pop()!;
      this.undoStack.push({ label: entry.label, snapshot: JSON.stringify(this.project) });
      this._project = JSON.parse(entry.snapshot);
      labels.push(entry.label);
    }
    if (labels.length) this.afterHistoryMove();
    return labels;
  }

  historyInfo() {
    return { undo: this.undoStack.map((e) => e.label), redo: this.redoStack.map((e) => e.label) };
  }

  private afterHistoryMove() {
    this.revision++;
    this.emitChange({ label: 'history', changed: [] });
    this.scheduleSave();
  }
}

// ---- yardımcılar (proje üzerinde saf fonksiyonlar) ----

export function getBone(p: Project, name: string): Bone {
  const bone = p.bones.find((b) => b.name === name);
  if (!bone) throw new UserError(`Kemik yok: "${name}". Mevcut: ${p.bones.map((b) => b.name).join(', ') || '(yok)'}`);
  return bone;
}

/** Küp eklerken kemik çözümleme: verilmezse GeckoLib'de 'root' (yoksa ilk kemik), Java'da null. */
export function resolveBone(p: Project, bone: string | null | undefined): string | null {
  if (bone) return getBone(p, bone).name;
  if (FORMATS[p.type].requiresBone) {
    if (!p.bones.length) throw new UserError('Bu formatta küpler bir kemiğe ait olmalı; önce create_bone kullan.');
    return (p.bones.find((b) => b.name === 'root') ?? p.bones[0]).name;
  }
  return null;
}

export function boneDescendants(p: Project, name: string): Set<string> {
  const set = new Set([name]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const b of p.bones)
      if (b.parent && set.has(b.parent) && !set.has(b.name)) {
        set.add(b.name);
        grew = true;
      }
  }
  return set;
}

export function checkColor(p: Project, color: string): string {
  if (!resolveColor(p.palette, color))
    throw new UserError(`Bilinmeyen renk "${color}". Paletteki bir isim veya #rrggbb kullan (define_colors ile isim ekleyebilirsin).`);
  return color;
}

export function newCubeId(p: Project): string {
  return `c${p.nextId++}`;
}

export function selectCubes(p: Project, target: Target): Cube[] {
  const keys = Object.keys(target).filter((k) => (target as Record<string, unknown>)[k] !== undefined);
  if (!keys.length || (keys.length === 1 && keys[0] === 'boxMode'))
    throw new UserError('Boş seçici. Tüm modeli seçmek için {"all": true} ver.');
  let cubes = p.cubes;
  if (target.ids) {
    const missing = target.ids.filter((id) => !p.cubes.some((c) => c.id === id));
    if (missing.length) throw new UserError(`Bulunamayan küp id'leri: ${missing.join(', ')}`);
    const ids = new Set(target.ids);
    cubes = cubes.filter((c) => ids.has(c.id));
  }
  if (target.bone !== undefined) {
    getBone(p, target.bone);
    cubes = cubes.filter((c) => c.bone === target.bone);
  }
  if (target.boneTree !== undefined) {
    getBone(p, target.boneTree);
    const tree = boneDescendants(p, target.boneTree);
    cubes = cubes.filter((c) => c.bone !== null && tree.has(c.bone));
  }
  if (target.color !== undefined) cubes = cubes.filter((c) => c.color === target.color);
  if (target.box) {
    const box = normalizeBox(target.box.from, target.box.to);
    const mode = target.boxMode ?? 'intersect';
    cubes = cubes.filter((c) => {
      const cb = normalizeBox(c.from, c.to);
      return mode === 'inside' ? boxContains(box, cb) : boxesOverlap(box, cb);
    });
  }
  return cubes;
}

/**
 * Bir kemikteki voxel küplerini ızgaraya çevirir, edit uygular, yeniden birleştirir.
 * Elle eklenmiş (voxel=false) küplere dokunmaz.
 */
export function voxelEdit(
  p: Project,
  bone: string | null,
  edit: (grid: VoxelMap) => void,
): { added: string[]; removed: number; voxelCount: number } {
  const grid: VoxelMap = new Map();
  const keep: Cube[] = [];
  let removed = 0;
  for (const cube of p.cubes) {
    if (cube.voxel && cube.bone === bone) {
      rasterizeCube(cube, grid);
      removed++;
    } else keep.push(cube);
  }
  edit(grid);
  if (grid.size > MAX_VOXELS_PER_OP * 4) throw new UserError(`Kemikte çok fazla voxel (${grid.size}).`);
  const merged = greedyMerge(grid);
  const added: string[] = [];
  p.cubes = keep;
  for (const m of merged) {
    const id = newCubeId(p);
    added.push(id);
    p.cubes.push({ id, name: 'voxel', bone, from: m.from, to: m.to, color: m.color, voxel: true });
  }
  return { added, removed, voxelCount: grid.size };
}

export function applyCells(grid: VoxelMap, cells: Array<Vec3>, color: string | null, mode: 'overwrite' | 'empty_only' | 'existing_only') {
  if (cells.length > MAX_VOXELS_PER_OP) throw new UserError(`Tek işlemde en fazla ${MAX_VOXELS_PER_OP} voxel (istenen: ${cells.length}).`);
  for (const c of cells) {
    const k = vkey(c[0], c[1], c[2]);
    if (mode === 'empty_only' && grid.has(k)) continue;
    if (mode === 'existing_only' && !grid.has(k)) continue;
    if (color === null) grid.delete(k);
    else grid.set(k, color);
  }
}

// ---- format doğrulama ----

export function validateProject(p: Project): string[] {
  const rules = FORMATS[p.type];
  const errors: string[] = [];
  const boneNames = new Set(p.bones.map((b) => b.name));
  for (const cube of p.cubes) {
    if (rules.requiresBone && !cube.bone) errors.push(`${cube.id}: ${rules.label} formatında küp bir kemiğe ait olmalı.`);
    if (cube.bone && !boneNames.has(cube.bone)) errors.push(`${cube.id}: kemik "${cube.bone}" yok.`);
    errors.push(...paintErrors(cube));
    if (rules.bounds) {
      const [lo, hi] = rules.bounds;
      const inf = cube.inflate ?? 0;
      if ([...cube.from, ...cube.to].some((v) => v - inf < lo || v + inf > hi))
        errors.push(`${cube.id}: Java modellerinde koordinatlar ${lo}..${hi} aralığında olmalı (from ${fmt(cube.from)} to ${fmt(cube.to)}).`);
    }
    if (rules.restrictedRotation && isRotated(cube.rotation)) {
      const nonZero = cube.rotation!.filter((v) => v !== 0);
      if (nonZero.length > 1) errors.push(`${cube.id}: Java'da küp sadece tek eksende dönebilir.`);
      else if (!JAVA_ROTATION_ANGLES.includes(nonZero[0]))
        errors.push(`${cube.id}: Java'da dönüş açısı ${JAVA_ROTATION_ANGLES.join(', ')} olmalı (verilen ${nonZero[0]}).`);
    }
  }
  for (const bone of p.bones) {
    if (!rules.boneTransforms && isRotated(bone.rotation))
      errors.push(`Kemik "${bone.name}": Java formatlarında kemik (grup) döndürülemez; küp dönüşü kullan.`);
    if (bone.parent && !boneNames.has(bone.parent)) errors.push(`Kemik "${bone.name}": üst kemik "${bone.parent}" yok.`);
  }
  for (const anim of p.animations ?? []) {
    if (!rules.boneTransforms) errors.push(`Animasyon "${anim.name}": bu formatta animasyon desteklenmez.`);
    for (const [bone, track] of Object.entries(anim.tracks)) {
      if (!boneNames.has(bone)) errors.push(`Animasyon "${anim.name}": kemik "${bone}" yok.`);
      for (const keys of Object.values(track))
        for (const k of keys ?? [])
          if (k.time < 0 || k.time > anim.length + 1e-6 || k.value.some((v) => !Number.isFinite(v)))
            errors.push(`Animasyon "${anim.name}" ${bone}: geçersiz kare (${k.time}s).`);
    }
  }
  // döngü kontrolü
  for (const bone of p.bones) {
    let cur: Bone | undefined = bone;
    const seen = new Set<string>();
    while (cur?.parent) {
      if (seen.has(cur.name)) {
        errors.push(`Kemik "${bone.name}": üst kemik zinciri döngü oluşturuyor.`);
        break;
      }
      seen.add(cur.name);
      cur = p.bones.find((b) => b.name === cur!.parent);
    }
  }
  return errors;
}

export function fmt(v: Vec3 | number[]): string {
  return `[${v.map((n) => +n.toFixed(3)).join(',')}]`;
}
