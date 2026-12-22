import * as THREE from 'three';
import {
  cubeMatrix,
  FACE_CORNERS,
  FACES,
  FORMATS,
  resolveColor,
  type Cube,
  type FaceName,
  type Pose,
  type Project,
  type TextureInfo,
  type Vec3,
  type ViewName,
} from '@barm3/shared';

// BoxGeometry malzeme grup sırası: +x, -x, +y, -y, +z, -z
const BOX_FACE_ORDER: FaceName[] = ['east', 'west', 'up', 'down', 'south', 'north'];

const materialCache = new Map<string, THREE.MeshLambertMaterial>();
function material(hex: string) {
  let m = materialCache.get(hex);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color: new THREE.Color(hex) });
    materialCache.set(hex, m);
  }
  return m;
}

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const unitEdges = new THREE.EdgesGeometry(unitBox);
const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 });
const highlightMaterial = new THREE.LineBasicMaterial({ color: 0xff8a00, depthTest: false, transparent: true });

export interface Atlas {
  info: TextureInfo;
  material: THREE.MeshLambertMaterial;
}

export interface BuildOptions {
  edges: boolean;
  bones: boolean;
  highlight?: Set<string>;
  /** Varsa küpler dışa aktarılacak doku atlasıyla çizilir; yoksa düz yüz renkleri. */
  atlas?: Atlas | null;
  /** Animasyon pozu */
  pose?: Pose;
}

/** Sunucunun ürettiği atlas PNG'sini Three.js dokusuna çevirir. */
export async function loadAtlas(info: TextureInfo): Promise<Atlas> {
  const img = new Image();
  img.src = `data:image/png;base64,${info.png}`;
  await img.decode();
  const tex = new THREE.Texture(img);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return { info, material: new THREE.MeshLambertMaterial({ map: tex }) };
}

/** Küp geometrisi: her yüz Blockbench UV semantiğiyle ([u1,v1] = yüzün sol-üst köşesi). */
function texturedGeometry(cube: Cube, atlas: Atlas): THREE.BufferGeometry | null {
  const uvs = atlas.info.uv[cube.id];
  if (!uvs) return null;
  const inf = cube.inflate ?? 0;
  const pt = (c: Vec3) => [0, 1, 2].map((i) => (c[i] ? cube.to[i] + inf : cube.from[i] - inf));
  const W = atlas.info.width;
  const H = atlas.info.height;
  const positions: number[] = [];
  const uvArr: number[] = [];
  for (const face of FACES) {
    const uv = uvs[face];
    if (!uv) continue;
    const { tl, tr, bl } = FACE_CORNERS[face];
    const br: Vec3 = [tr[0] + bl[0] - tl[0], tr[1] + bl[1] - tl[1], tr[2] + bl[2] - tl[2]];
    const P = { tl: pt(tl), tr: pt(tr), bl: pt(bl), br: pt(br) };
    const T = { tl: [uv[0], uv[1]], tr: [uv[2], uv[1]], bl: [uv[0], uv[3]], br: [uv[2], uv[3]] };
    for (const k of ['tl', 'bl', 'tr', 'tr', 'bl', 'br'] as const) {
      positions.push(...P[k]);
      uvArr.push(T[k][0] / W, 1 - T[k][1] / H);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  g.computeVertexNormals();
  return g;
}

function cubeObject(project: Project, cube: Cube, opts: BuildOptions): THREE.Object3D {
  const inf = cube.inflate ?? 0;
  const size = [0, 1, 2].map((i) => Math.max(Math.abs(cube.to[i] - cube.from[i]) + inf * 2, 0.001));
  const center = [0, 1, 2].map((i) => (cube.from[i] + cube.to[i]) / 2);
  const toBox = new THREE.Matrix4()
    .makeTranslation(center[0], center[1], center[2])
    .multiply(new THREE.Matrix4().makeScale(size[0], size[1], size[2]));
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  group.matrix.copy(cubeMatrix(project, cube, true, opts.pose));
  group.userData.cubeId = cube.id;

  const geo = opts.atlas ? texturedGeometry(cube, opts.atlas) : null;
  if (geo) {
    group.add(new THREE.Mesh(geo, opts.atlas!.material));
  } else {
    const mats = BOX_FACE_ORDER.map((f) => material(resolveColor(project.palette, cube.faceColors?.[f] ?? cube.color) ?? '#ff00ff'));
    const mesh = new THREE.Mesh(unitBox, mats);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(toBox);
    group.add(mesh);
  }
  const addLines = (mat: THREE.LineBasicMaterial, grow: number) => {
    const l = new THREE.LineSegments(unitEdges, mat);
    l.matrixAutoUpdate = false;
    l.matrix.copy(toBox).multiply(new THREE.Matrix4().makeScale(grow, grow, grow));
    return l;
  };
  if (opts.edges) group.add(addLines(edgeMaterial, 1));
  if (opts.highlight?.has(cube.id)) {
    const hl = addLines(highlightMaterial, 1.02);
    hl.renderOrder = 10;
    group.add(hl);
  }
  return group;
}

/** Modeli yeniden kurmadan küplerin dönüşümlerini verilen poza göre günceller (animasyon oynatma). */
export function applyPose(root: THREE.Object3D, project: Project, pose: Pose | undefined) {
  const byId = new Map(project.cubes.map((c) => [c.id, c]));
  for (const child of root.children) {
    const cube = byId.get(child.userData.cubeId);
    if (cube) child.matrix.copy(cubeMatrix(project, cube, true, pose));
  }
  root.updateMatrixWorld(true);
}

/** Model nesnesinin kendine ait geometrilerini serbest bırakır (paylaşılan birim kutu hariç). */
export function disposeModel(root: THREE.Object3D) {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && o.geometry !== unitBox) o.geometry.dispose();
  });
}

export function buildModel(project: Project, opts: BuildOptions): THREE.Group {
  const root = new THREE.Group();
  for (const cube of project.cubes) root.add(cubeObject(project, cube, opts));
  if (opts.bones) {
    const dot = new THREE.SphereGeometry(0.5, 8, 6);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x3ab3da, depthTest: false });
    const lineMat = new THREE.LineBasicMaterial({ color: 0x3ab3da, depthTest: false });
    for (const bone of project.bones) {
      const s = new THREE.Mesh(dot, dotMat);
      s.position.set(...bone.pivot);
      s.renderOrder = 20;
      root.add(s);
      const parent = project.bones.find((b) => b.name === bone.parent);
      if (parent) {
        const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...bone.pivot), new THREE.Vector3(...parent.pivot)]);
        const l = new THREE.Line(g, lineMat);
        l.renderOrder = 20;
        root.add(l);
      }
    }
  }
  root.updateMatrixWorld(true);
  return root;
}

/** Zemin ızgarası: 1 birim ince, 16 birim (blok) kalın çizgi + blok ölçeği kutusu. */
export function buildGrid(project: Project | null, bounds: THREE.Box3 | null): THREE.Group {
  const g = new THREE.Group();
  const javaLike = project ? !FORMATS[project.type].requiresBone : false;
  let minX = javaLike ? 0 : -8;
  let maxX = javaLike ? 16 : 8;
  let minZ = minX;
  let maxZ = maxX;
  if (bounds && !bounds.isEmpty()) {
    minX = Math.min(minX, Math.floor(bounds.min.x / 16) * 16 - (javaLike ? 0 : 8));
    maxX = Math.max(maxX, Math.ceil(bounds.max.x / 16) * 16 + (javaLike ? 0 : 8));
    minZ = Math.min(minZ, Math.floor(bounds.min.z / 16) * 16 - (javaLike ? 0 : 8));
    maxZ = Math.max(maxZ, Math.ceil(bounds.max.z / 16) * 16 + (javaLike ? 0 : 8));
  }
  const thin: number[] = [];
  const thick: number[] = [];
  const blockLine = (v: number) => ((v - (javaLike ? 0 : 8)) % 16 === 0);
  for (let x = minX; x <= maxX; x++) (blockLine(x) ? thick : thin).push(x, 0, minZ, x, 0, maxZ);
  for (let z = minZ; z <= maxZ; z++) (blockLine(z) ? thick : thin).push(minX, 0, z, maxX, 0, z);
  const mk = (arr: number[], color: number, opacity: number) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  };
  g.add(mk(thin, 0xffffff, 0.07));
  g.add(mk(thick, 0xffffff, 0.25));
  // north (-Z) yönünü gösteren işaret
  const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3((minX + maxX) / 2, 0.01, minZ), 4, 0x3ab3da, 1.5, 1.2);
  g.add(arrow);
  // 1 blok ölçek kutusu
  const blockBox = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(16, 16, 16)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12 }),
  );
  blockBox.position.set(javaLike ? 8 : 0, 8, javaLike ? 8 : 0);
  g.add(blockBox);
  return g;
}

export function addLights(scene: THREE.Scene) {
  scene.add(new THREE.AmbientLight(0xffffff, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-0.5, 1, -0.75);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffffff, 0.5);
  fill.position.set(0.6, 0.3, 0.8);
  scene.add(fill);
}

// ---- sabit görüş açıları ----

interface ViewDef {
  dir: THREE.Vector3; // kameranın hedefe göre konumu
  up: THREE.Vector3;
  label: string;
}

export const VIEW_DEFS: Record<Exclude<ViewName, 'overview'>, ViewDef> = {
  front: { dir: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, 1, 0), label: 'ÖN (north, -Z) — solda +X, sağda -X' },
  back: { dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), label: 'ARKA (south, +Z) — solda -X, sağda +X' },
  right: { dir: new THREE.Vector3(-1, 0, 0), up: new THREE.Vector3(0, 1, 0), label: 'SAĞ YAN (-X tarafı) — solda -Z (ön), sağda +Z' },
  left: { dir: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), label: 'SOL YAN (+X tarafı) — solda +Z, sağda -Z (ön)' },
  top: { dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, -1), label: 'ÜST — yukarı north (-Z), sağ +X' },
  bottom: { dir: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1), label: 'ALT — yukarı south (+Z), sağ +X' },
  iso: { dir: new THREE.Vector3(-1, 0.85, -1).normalize(), up: new THREE.Vector3(0, 1, 0), label: 'İZOMETRİK (ön-sağ-üst)' },
  iso_back: { dir: new THREE.Vector3(1, 0.85, 1).normalize(), up: new THREE.Vector3(0, 1, 0), label: 'İZOMETRİK (arka-sol-üst)' },
};

/** Ortografik kamerayı kutuya sığdırır (kare görüntü alanı için). */
export function fitOrthoCamera(cam: THREE.OrthographicCamera, view: ViewDef, box: THREE.Box3, aspect: number) {
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 4);
  cam.up.copy(view.up);
  cam.position.copy(center).addScaledVector(view.dir, radius * 4);
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  const inv = cam.matrixWorldInverse;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(inv);
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const margin = 1.12;
  let halfW = ((maxX - minX) / 2) * margin;
  let halfH = ((maxY - minY) / 2) * margin;
  if (halfW / halfH > aspect) halfH = halfW / aspect;
  else halfW = halfH * aspect;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  cam.left = cx - halfW;
  cam.right = cx + halfW;
  cam.top = cy + halfH;
  cam.bottom = cy - halfH;
  cam.near = 0.1;
  cam.far = radius * 10;
  cam.updateProjectionMatrix();
}
