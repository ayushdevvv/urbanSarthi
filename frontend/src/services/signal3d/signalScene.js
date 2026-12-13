import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { signalStateAt, nextGreenStart } from '../trafficSignalMotion.js';

// A control room style 3D junction made only for the Signal Plans page.
// Dark glass roads with neon edges, light pod vehicles with trails, oversized signal heads,
// and a phase ring in the middle of the junction that shows the whole cycle at a glance.

const HALF = 22;
const ARM = 480;
const STOP = 29;
const LANES = [7.5, 16.5];
const BRAKE = 34;
const ACCEL = 20;
const GAP = 3.4;
const COLORS = { red: 0xff3b30, yellow: 0xffb800, green: 0x22e57a };
const CSS = { red: '#ff4a3d', yellow: '#ffc233', green: '#35f08a' };

const APPROACHES = [
  { key: 'N', axis: 'NS', d: [0, 1], perp: [1, 0] },
  { key: 'S', axis: 'NS', d: [0, -1], perp: [-1, 0] },
  { key: 'W', axis: 'EW', d: [1, 0], perp: [0, -1] },
  { key: 'E', axis: 'EW', d: [-1, 0], perp: [0, 1] },
];

const POD_TYPES = [
  { key: 'car', len: 4.6, w: 2.1, share: 0.58, v0: [24, 30] },
  { key: 'suv', len: 5.1, w: 2.3, share: 0.16, v0: [22, 27] },
  { key: 'auto', len: 3.1, w: 1.7, share: 0.12, v0: [18, 23] },
  { key: 'bus', len: 11, w: 2.7, share: 0.08, v0: [16, 20] },
  { key: 'van', len: 5.6, w: 2.3, share: 0.06, v0: [20, 25] },
];
const ACCENTS = [0x267a39, 0x315f9a, 0xffffff, 0xe6b92e, 0x9b3030, 0x777d83];

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function smooth(t) { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); }

function makeRandom(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pointOn(ap, s, lane) {
  return [ap.d[0] * s + ap.perp[0] * lane, ap.d[1] * s + ap.perp[1] * lane];
}

function radialTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.4)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function trailTexture() {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 64, 0, 0);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 8, 64);
  return new THREE.CanvasTexture(c);
}

function windowTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const g = c.getContext('2d');
  const rand = makeRandom(11);
  g.fillStyle = '#000';
  g.fillRect(0, 0, 128, 256);
  for (let y = 6; y < 250; y += 12) {
    for (let x = 6; x < 122; x += 12) {
      if (rand() > 0.58) {
        g.fillStyle = rand() > 0.8 ? '#ffd9a0' : '#8fd8ff';
        g.fillRect(x, y, 6, 6);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createSignalScene(container, options = {}) {
  const small = window.matchMedia && window.matchMedia('(max-width: 760px)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'sp3-canvas';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdceaf3);
  scene.fog = new THREE.Fog(0xdceaf3, 380, 1100);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTexture;
  scene.environmentIntensity = 0.28;

  const camera = new THREE.PerspectiveCamera(38, 1.9, 2, 3000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = false;
  controls.minDistance = 40;
  controls.maxDistance = 700;
  controls.maxPolarAngle = 1.48;
  controls.autoRotateSpeed = 0.55;

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), small ? 0.55 : 0.8, 0.6, 0.78);
  // Daylight view: no bloom.
  composer.addPass(new OutputPass());

  const disposables = [];
  const root = new THREE.Group();
  scene.add(root);
  function track(item) { disposables.push(item); return item; }

  // Lights.
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb4a58a, 1.7));
  const moon = new THREE.DirectionalLight(0xfff4db, 2.0);
  moon.position.set(-200, 320, 160);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  Object.assign(moon.shadow.camera, {left:-180,right:180,top:180,bottom:-180,near:1,far:800});
  moon.shadow.bias = -0.0004;
  scene.add(moon);

  // Ground, roads and sidewalks.
  const floor = new THREE.Mesh(new THREE.CircleGeometry(2400, 48), track(new THREE.MeshStandardMaterial({ color: 0xc8c6b3, roughness: 0.9 })));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.4;
  root.add(floor);
  track(floor.geometry);

  const asphalt = document.createElement('canvas'); asphalt.width = asphalt.height = 256;
  const ctx = asphalt.getContext('2d'); const pixels = ctx.createImageData(256,256); const noise = makeRandom(81);
  for(let i=0;i<pixels.data.length;i+=4){ const v=105+Math.floor(noise()*55); pixels.data.set([v,v,v-3,255],i); }
  ctx.putImageData(pixels,0,0);
  const asphaltTex = track(new THREE.CanvasTexture(asphalt)); asphaltTex.wrapS=asphaltTex.wrapT=THREE.RepeatWrapping; asphaltTex.repeat.set(100,5); asphaltTex.colorSpace=THREE.SRGBColorSpace;
  const roadMat = track(new THREE.MeshStandardMaterial({ color: 0x9b9b9b, map: asphaltTex, roughness: 0.95, metalness: 0.0, envMapIntensity: 0.45 }));
  const roadA = new THREE.Mesh(track(new THREE.BoxGeometry(ARM * 2, 1, HALF * 2)), roadMat);
  roadA.position.y = 0;
  const roadB = new THREE.Mesh(track(new THREE.BoxGeometry(HALF * 2, 1, ARM * 2)), roadMat);
  roadB.position.y = 0.01;
  roadA.receiveShadow = roadB.receiveShadow = true;
  const crossTexture = track(asphaltTex.clone()); crossTexture.repeat.set(5,100); crossTexture.needsUpdate=true;
  roadB.material=track(roadMat.clone()); roadB.material.map=crossTexture;
  root.add(roadA, roadB);

  const walkMat = track(new THREE.MeshStandardMaterial({ color: 0xc8bba8, roughness: 0.85, metalness: 0.05, envMapIntensity: 0.3 }));
  const walkEdgeMat = track(new THREE.MeshBasicMaterial({ color: 0xeeeeee, toneMapped: false }));
  [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(function quadrant(q) {
    const w = ARM - HALF;
    const slab = new THREE.Mesh(track(new THREE.BoxGeometry(w, 1.6, w)), walkMat);
    slab.position.set(q[0] * (HALF + w / 2), 0.3, q[1] * (HALF + w / 2));
    root.add(slab);
  });

  // Neon edge lines and lane dashes.
  const edgeGeoLong = track(new THREE.BoxGeometry(ARM - HALF, 0.16, 0.45));
  const edgeGeoTall = track(new THREE.BoxGeometry(0.45, 0.16, ARM - HALF));
  const edgeMat = track(new THREE.MeshBasicMaterial({ color: 0xf4f4ed, toneMapped: false }));
  [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(function corner(q) {
    const along = q[0] * (HALF + (ARM - HALF) / 2);
    const side = q[1] * (HALF - 0.2);
    const horizontal = new THREE.Mesh(edgeGeoLong, edgeMat);
    horizontal.position.set(along, 0.58, side);
    const vertical = new THREE.Mesh(edgeGeoTall, edgeMat);
    vertical.position.set(side, 0.59, along);
    root.add(horizontal, vertical);
  });
  const centerMat = track(new THREE.MeshBasicMaterial({ color: 0xf5e6a4, toneMapped: false }));
  APPROACHES.forEach(function line(ap) {
    [-0.35, 0.35].forEach(function offset(o) {
      const length = ARM - HALF;
      const mid = -(HALF + length / 2);
      const geo = ap.d[0] === 0 ? new THREE.BoxGeometry(0.24, 0.12, length) : new THREE.BoxGeometry(length, 0.12, 0.24);
      track(geo);
      const m = new THREE.Mesh(geo, centerMat);
      const p = pointOn(ap, mid, o);
      m.position.set(p[0], 0.55, p[1]);
      root.add(m);
    });
  });
  const dashMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.95 }));
  const dashes = [];
  APPROACHES.forEach(function each(ap) {
    for (let s = -ARM + 8; s < -STOP - 12; s += 14) {
      const p = pointOn(ap, s, 12);
      dashes.push({ x: p[0], z: p[1], yaw: Math.atan2(ap.d[0], ap.d[1]) });
    }
  });
  const dashMesh = new THREE.InstancedMesh(track(new THREE.BoxGeometry(0.28, 0.1, 5)), dashMat, dashes.length);
  const mtx = new THREE.Matrix4();
  dashes.forEach(function set(d, i) {
    mtx.compose(new THREE.Vector3(d.x, 0.55, d.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), d.yaw), new THREE.Vector3(1, 1, 1));
    dashMesh.setMatrixAt(i, mtx);
  });
  root.add(dashMesh);

  // Alternating black and white kerbs, common on Indian urban roads.
  const kerbGeo = track(new THREE.BoxGeometry(3.8, 0.55, 0.65));
  const kerbMats = [0x252525, 0xf1eee5].map(color => track(new THREE.MeshStandardMaterial({color, roughness:0.9})));
  APPROACHES.forEach(ap => {
    for (let i=0;i<38;i++) {
      const p=pointOn(ap,-HALF-5-i*4,HALF+0.35);
      const k=new THREE.Mesh(kerbGeo,kerbMats[i%2]);
      k.position.set(p[0],0.95,p[1]);
      k.rotation.y=ap.d[0]===0?Math.PI/2:0;
      root.add(k);
    }
  });

  // Zebra crossings.
  const zebras = [];
  APPROACHES.forEach(function each(ap) {
    for (let o = -19; o <= 19; o += 2.4) {
      const p = pointOn(ap, -(HALF + 1.6), o);
      zebras.push({ x: p[0], z: p[1], yaw: Math.atan2(ap.d[0], ap.d[1]) });
    }
  });
  const zebraMesh = new THREE.InstancedMesh(track(new THREE.BoxGeometry(1.1, 0.1, 3.2)), track(new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.95 })), zebras.length);
  zebras.forEach(function set(d, i) {
    mtx.compose(new THREE.Vector3(d.x, 0.55, d.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), d.yaw), new THREE.Vector3(1, 1, 1));
    zebraMesh.setMatrixAt(i, mtx);
  });
  root.add(zebraMesh);

  // Glass towers around the junction.
  const winTex = track(windowTexture());
  const towerMat = track(new THREE.MeshStandardMaterial({ color: 0xd4c3a8, roughness: 0.9, metalness: 0 }));
  const rand = makeRandom(5);
  const towers = [];
  for (let i = 0; i < 36; i += 1) {
    const qx = rand() > 0.5 ? 1 : -1;
    const qz = rand() > 0.5 ? 1 : -1;
    const w = 20 + rand() * 24;
    const x = qx * (72 + rand() * 280);
    const z = qz * (72 + rand() * 280);
    const r = Math.hypot(x, z);
    const h = Math.min(12 + Math.pow(rand(), 1.6) * 42, 26 + Math.max(0, r - 80) * 0.5);
    towers.push({ x, z, w, d: 20 + rand() * 24, h });
  }
  const towerGeo = track(new THREE.BoxGeometry(1, 1, 1));
  const towerMesh = new THREE.InstancedMesh(towerGeo, towerMat, towers.length);
  towers.forEach(function set(t, i) {
    mtx.compose(new THREE.Vector3(t.x, 1.1 + t.h / 2, t.z), new THREE.Quaternion(), new THREE.Vector3(t.w, t.h, t.d));
    towerMesh.setMatrixAt(i, mtx);
  });
  towerMesh.castShadow = true; towerMesh.receiveShadow = true;
  root.add(towerMesh);
  const capMat = track(new THREE.MeshBasicMaterial({ color: 0xf4f4ed, toneMapped: false }));
  const capMesh = new THREE.InstancedMesh(towerGeo, capMat, towers.length);
  towers.forEach(function set(t, i) {
    mtx.compose(new THREE.Vector3(t.x, 1.1 + t.h + 0.2, t.z), new THREE.Quaternion(), new THREE.Vector3(t.w * 1.01, 0.5, t.d * 1.01));
    capMesh.setMatrixAt(i, mtx);
  });
  root.add(capMesh);

  // Signal heads, poles, countdown boards, stop lines and light pools.
  const lensMats = { NS: [], EW: [] };
  ['NS', 'EW'].forEach(function each(axis) {
    [COLORS.red, COLORS.yellow, COLORS.green].forEach(function mk(color) {
      lensMats[axis].push(track(new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.05, roughness: 0.25 })));
    });
  });
  const mastMat = track(new THREE.MeshStandardMaterial({ color: 0x2b3442, roughness: 0.4, metalness: 0.85 }));
  const plateMat = track(new THREE.MeshStandardMaterial({ color: 0x07090c, roughness: 0.7, metalness: 0.3 }));
  const frameMat = track(new THREE.MeshStandardMaterial({ color: 0x8c97a6, roughness: 0.55, metalness: 0.3 }));
  const housingMat = track(new THREE.MeshStandardMaterial({ color: 0x14181e, roughness: 0.45, metalness: 0.6 }));
  const visorMat = track(new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.9, side: THREE.DoubleSide }));
  const bezelMat = track(new THREE.MeshStandardMaterial({ color: 0x3a424e, roughness: 0.3, metalness: 0.9 }));
  const frameGeo = track(new THREE.BoxGeometry(2.7, 6.2, 0.14));
  const plateGeo = track(new THREE.BoxGeometry(2.5, 6.0, 0.3));
  const housingGeo = track(new THREE.BoxGeometry(1.8, 5.2, 1.5));
  const visorGeo = track(new THREE.CylinderGeometry(0.82, 0.76, 1.1, 20, 1, true));
  const bezelGeo = track(new THREE.TorusGeometry(0.68, 0.09, 8, 24));
  const domeGeo = track(new THREE.SphereGeometry(0.64, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2));
  domeGeo.rotateX(Math.PI / 2);
  domeGeo.scale(1, 1, 0.55);

  function buildHead(mats) {
    const g = new THREE.Group();
    const frame = new THREE.Mesh(frameGeo, frameMat);
    frame.position.z = -0.95;
    const plate = new THREE.Mesh(plateGeo, plateMat);
    plate.position.z = -0.8;
    const housing = new THREE.Mesh(housingGeo, housingMat);
    g.add(frame, plate, housing);
    for (let i = 0; i < 3; i += 1) {
      const y = 1.7 - i * 1.7;
      const visor = new THREE.Mesh(visorGeo, visorMat);
      visor.rotation.x = Math.PI / 2;
      visor.position.set(0, y + 0.1, 1.25);
      const bezel = new THREE.Mesh(bezelGeo, bezelMat);
      bezel.position.set(0, y, 0.78);
      const dome = new THREE.Mesh(domeGeo, mats[i]);
      dome.position.set(0, y, 0.72);
      g.add(visor, bezel, dome);
    }
    return g;
  }

  function makeCountdown() {
    const canvas = document.createElement('canvas');
    canvas.width = 192; canvas.height = 96;
    const texture = track(new THREE.CanvasTexture(canvas));
    texture.colorSpace = THREE.SRGBColorSpace;
    let last = '';
    function draw(stage, value) {
      const key = `${stage}:${value}`;
      if (key === last) return;
      last = key;
      const g = canvas.getContext('2d');
      g.fillStyle = '#04060a';
      g.fillRect(0, 0, 192, 96);
      g.fillStyle = CSS[stage] || CSS.red;
      g.font = '900 72px "Courier New", monospace';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(Math.max(0, value)).padStart(2, '0'), 96, 52);
      texture.needsUpdate = true;
    }
    draw('red', 0);
    return { texture, draw };
  }
  const countdowns = { NS: makeCountdown(), EW: makeCountdown() };
  const boardGeo = track(new THREE.BoxGeometry(5.6, 3.4, 0.9));
  const boardFaceGeo = track(new THREE.PlaneGeometry(5.0, 2.8));
  const boardMat = track(new THREE.MeshStandardMaterial({ color: 0x090b0f, roughness: 0.5, metalness: 0.5 }));
  const boardFace = { NS: track(new THREE.MeshBasicMaterial({ map: countdowns.NS.texture, toneMapped: false })), EW: track(new THREE.MeshBasicMaterial({ map: countdowns.EW.texture, toneMapped: false })) };

  const poolTexture = track(radialTexture());
  const strips = { NS: [], EW: [] };
  const pools = { NS: [], EW: [] };
  const stopGeo = track(new THREE.PlaneGeometry(1, 1));
  APPROACHES.forEach(function build(ap) {
    const yaw = Math.atan2(-ap.d[0], -ap.d[1]);
    const arm = new THREE.Mesh(track(ap.perp[0] !== 0 ? new THREE.BoxGeometry(25, 0.5, 0.5) : new THREE.BoxGeometry(0.5, 0.5, 25)), mastMat);
    const armMid = pointOn(ap, -STOP, 16);
    arm.position.set(armMid[0], 10.2, armMid[1]);
    root.add(arm);
    const polePos = pointOn(ap, -STOP, 28.2);
    const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.34, 0.5, 11.2, 12)), mastMat);
    pole.position.set(polePos[0], 5.6, polePos[1]);
    root.add(pole);
    LANES.forEach(function head(lane) {
      const h = buildHead(lensMats[ap.axis]);
      const p = pointOn(ap, -STOP, lane);
      h.position.set(p[0], 7.3, p[1]);
      h.rotation.y = yaw;
      root.add(h);
    });
    const near = buildHead(lensMats[ap.axis]);
    near.scale.setScalar(0.8);
    const np = pointOn(ap, -STOP + 0.6, 25.4);
    near.position.set(np[0], 4.6, np[1]);
    near.rotation.y = yaw;
    root.add(near);
    const board = new THREE.Mesh(boardGeo, boardMat);
    const bp = pointOn(ap, -STOP, 12);
    board.position.set(bp[0], 12.9, bp[1]);
    board.rotation.y = yaw;
    const face = new THREE.Mesh(boardFaceGeo, boardFace[ap.axis]);
    face.position.z = 0.48;
    board.add(face);
    root.add(board);

    const stripMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
    const strip = new THREE.Mesh(stopGeo, stripMat);
    strip.rotation.x = -Math.PI / 2;
    const sp = pointOn(ap, -STOP, 11);
    strip.position.set(sp[0], 0.6, sp[1]);
    if (ap.d[0] === 0) strip.scale.set(HALF, 0.7, 1); else strip.scale.set(0.7, HALF, 1);
    root.add(strip);
    strips[ap.axis].push(stripMat);

    const poolMat = track(new THREE.MeshBasicMaterial({ map: poolTexture, color: COLORS.red, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    const pool = new THREE.Mesh(stopGeo, poolMat);
    pool.rotation.x = -Math.PI / 2;
    const pp = pointOn(ap, -STOP - 28, 11);
    pool.position.set(pp[0], 0.62, pp[1]);
    if (ap.d[0] === 0) pool.scale.set(34, 70, 1); else pool.scale.set(70, 34, 1);
    root.add(pool);
    pools[ap.axis].push(poolMat);
  });

  // Phase ring in the middle of the junction.
  const ringCanvas = document.createElement('canvas');
  ringCanvas.width = 768; ringCanvas.height = 768;
  const ringTexture = track(new THREE.CanvasTexture(ringCanvas));
  ringTexture.colorSpace = THREE.SRGBColorSpace;
  ringTexture.anisotropy = 4;
  const ring = new THREE.Mesh(track(new THREE.CircleGeometry(20.5, 72)), track(new THREE.MeshBasicMaterial({ map: ringTexture, transparent: true, depthWrite: false, toneMapped: false })));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.66;
  // Cycle is shown in the separate timeline, not painted on the road.

  const schedule0 = options.schedule;
  const state = {
    schedule: schedule0, time: 0, playing: true, rate: 1, disposed: false, visible: true, view: 'hero',
    raf: 0, last: performance.now(), lastEmit: 0, tween: null, size: [1, 1], ringKey: -1, signalKey: '', passed: 0,
    demand: options.demand || 0.2, nextId: 1,
  };

  function drawRing(sig) {
    const g = ringCanvas.getContext('2d');
    const C = 384;
    g.clearRect(0, 0, 768, 768);
    g.fillStyle = 'rgba(4,8,16,0.82)';
    g.beginPath(); g.arc(C, C, 372, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(25,211,162,0.55)';
    g.lineWidth = 4;
    g.beginPath(); g.arc(C, C, 368, 0, Math.PI * 2); g.stroke();
    const sched = state.schedule;
    const toAngle = function toAngle(t) { return (t / sched.cycle) * Math.PI * 2 - Math.PI / 2; };
    const rows = [{ axis: 'NS', r: 318, w: 54 }, { axis: 'EW', r: 248, w: 54 }];
    rows.forEach(function drawRow(row) {
      g.lineWidth = row.w;
      g.lineCap = 'butt';
      g.strokeStyle = 'rgba(130,30,30,0.85)';
      g.beginPath(); g.arc(C, C, row.r, 0, Math.PI * 2); g.stroke();
      sched.phases.forEach(function each(phase) {
        if (phase.axis !== row.axis) return;
        g.strokeStyle = '#22e57a';
        g.beginPath(); g.arc(C, C, row.r, toAngle(phase.start), toAngle(phase.greenEnd)); g.stroke();
        g.strokeStyle = '#ffb800';
        g.beginPath(); g.arc(C, C, row.r, toAngle(phase.greenEnd), toAngle(phase.yellowEnd)); g.stroke();
      });
      g.fillStyle = '#e8f1fb';
      g.font = '900 26px "Courier New", monospace';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(row.axis === 'NS' ? 'N/S' : 'E/W', C, C - row.r + 1 - 0);
    });
    const a = toAngle(state.time % sched.cycle);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 7;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(C + Math.cos(a) * 150, C + Math.sin(a) * 150);
    g.lineTo(C + Math.cos(a) * 358, C + Math.sin(a) * 358);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(C + Math.cos(a) * 358, C + Math.sin(a) * 358, 14, 0, Math.PI * 2); g.fill();
    const color = CSS[sig.stage] || CSS.red;
    g.fillStyle = color;
    g.font = '900 120px "Courier New", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(Math.max(0, sig.secondsRemaining)).padStart(2, '0'), C, C - 12);
    g.font = '900 38px "Courier New", monospace';
    g.fillText(`${sig.axis === 'NS' ? 'N/S' : 'E/W'} ${sig.stage === 'green' ? 'GO' : sig.stage === 'yellow' ? 'READY' : 'CLEAR'}`, C, C + 78);
    ringTexture.needsUpdate = true;
  }

  function countdownFor(axis, sig) {
    if (sig.axis === axis && sig.stage !== 'red') return sig.secondsRemaining;
    const wait = nextGreenStart(state.time, axis, state.schedule) - state.time;
    return Number.isFinite(wait) ? Math.ceil(wait) : 0;
  }

  function applySignals(sig) {
    ['NS', 'EW'].forEach(function each(axis) {
      const stage = sig.axis === axis ? sig.stage : 'red';
      const count = countdownFor(axis, sig);
      const on = stage === 'green' ? 2 : stage === 'yellow' ? 1 : 0;
      lensMats[axis].forEach(function set(mat, i) {
        const active = i === on;
        mat.emissiveIntensity = active ? 6.5 : 0.04;
        mat.color.setHex([COLORS.red, COLORS.yellow, COLORS.green][i]).multiplyScalar(active ? 1 : 0.14);
      });
      strips[axis].forEach(function set(mat) { mat.color.setHex(0xffffff); });
      pools[axis].forEach(function set(mat) { mat.color.setHex(COLORS[stage]); mat.opacity = 0; });
      countdowns[axis].draw(stage, count);
    });
  }

  // Vehicles.
  const lanes = {};
  APPROACHES.forEach(function each(ap) { lanes[ap.key] = [[], []]; });
  const spawnAcc = {};
  const trailTex = track(trailTexture());
  const bodyGeo = track(new THREE.BoxGeometry(1, 1, 1));
  const bodyMat = track(new THREE.MeshStandardMaterial({ color: 0x151c2a, roughness: 0.22, metalness: 0.85 }));
  const glassMat = track(new THREE.MeshStandardMaterial({ color: 0x0a1018, roughness: 0.1, metalness: 0.9 }));
  const headMat = track(new THREE.MeshBasicMaterial({ color: 0xfff6dc, toneMapped: false }));
  const tailOff = track(new THREE.MeshStandardMaterial({ color: 0x5a0d0d, emissive: 0xff1c1c, emissiveIntensity: 0.9 }));
  const tailOn = track(new THREE.MeshBasicMaterial({ color: 0xff3030, toneMapped: false }));
  const accentMats = ACCENTS.map(function mk(c) { return track(new THREE.MeshStandardMaterial({ color: c, roughness: 0.42, metalness: 0.25 })); });
  const wheelGeo = track(new THREE.CylinderGeometry(0.36,0.36,0.22,12));
  const wheelMat = track(new THREE.MeshStandardMaterial({color:0x222222,roughness:0.95}));
  const vehicles = [];
  const vRand = makeRandom(23);
  const actors = new THREE.Group();
  root.add(actors);

  function pickType() {
    let r = vRand();
    for (const t of POD_TYPES) { r -= t.share; if (r <= 0) return t; }
    return POD_TYPES[0];
  }

  function makeVehicle(ap, laneIndex) {
    const type = pickType();
    const group = new THREE.Group();
    const body = new THREE.Mesh(bodyGeo, type.key === "auto" ? accentMats[0] : accentMats[Math.floor(vRand() * accentMats.length)]);
    body.scale.set(type.w, 0.95, type.len);
    body.position.y = 1.0;
    const cabin = new THREE.Mesh(bodyGeo, type.key === "auto" ? accentMats[3] : glassMat);
    const tall = type.key === 'bus' ? 1.5 : type.key === 'van' ? 1.2 : 0.8;
    cabin.scale.set(type.w * 0.86, tall, type.len * (type.key === 'bus' ? 0.92 : 0.52));
    cabin.position.set(0, 1.45 + tall / 2, type.key === 'bus' ? 0 : -type.len * 0.06);
    const accent = new THREE.Mesh(bodyGeo, accentMats[Math.floor(vRand() * accentMats.length)]);
    accent.scale.set(type.w + 0.08, 0.12, type.len * 0.9);
    accent.position.y = 0.42;
    const tails = [-1, 1].map(function mk(side) {
      const m = new THREE.Mesh(bodyGeo, tailOff);
      m.scale.set(0.5, 0.22, 0.1);
      m.position.set(side * type.w * 0.33, 1.15, -type.len / 2 - 0.02);
      return m;
    });
    const heads = [-1, 1].map(function mk(side) {
      const m = new THREE.Mesh(bodyGeo, headMat);
      m.scale.set(0.5, 0.2, 0.1);
      m.position.set(side * type.w * 0.33, 1.1, type.len / 2 + 0.02);
      return m;
    });
    const trailMat = new THREE.MeshBasicMaterial({ map: trailTex, color: accent.material.color, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
    const trail = new THREE.Mesh(trailGeo, trailMat);
    trail.position.set(0, 0.68, -type.len / 2);
    trail.scale.set(type.w * 0.8, 1, 1);
    group.add(body, cabin, accent, trail, ...tails, ...heads);
    body.castShadow = cabin.castShadow = true;
    for(const side of [-1,1]) for(const axle of [-1,1]) {
      const wheel = new THREE.Mesh(wheelGeo,wheelMat); wheel.rotation.z=Math.PI/2;
      wheel.position.set(side*type.w*0.47,0.38,axle*type.len*0.32); group.add(wheel);
    }
    actors.add(group);
    const lane = LANES[laneIndex];
    return {
      id: state.nextId++, ap, lane, laneIndex, type, len: type.len, group, tails, trail, trailMat,
      s: -ARM + type.len / 2, v: type.v0[0] + (type.v0[1] - type.v0[0]) * vRand() * 0.5,
      v0: type.v0[0] + (type.v0[1] - type.v0[0]) * vRand(), braking: false,
    };
  }
  const trailGeo = track(new THREE.PlaneGeometry(1, 1));
  trailGeo.rotateX(-Math.PI / 2);
  trailGeo.translate(0, 0, -0.5);

  function removeVehicle(v) {
    actors.remove(v.group);
    v.trailMat.dispose();
    const i = vehicles.indexOf(v);
    if (i >= 0) vehicles.splice(i, 1);
  }

  function step(dt) {
    state.time += dt;
    const sig = signalStateAt(state.time, state.schedule);
    // Box occupancy per axis.
    const busy = { NS: false, EW: false };
    vehicles.forEach(function each(v) {
      const front = v.s + v.len / 2;
      const rear = v.s - v.len / 2;
      if (front > -HALF && rear < HALF) busy[v.ap.axis] = true;
    });
    APPROACHES.forEach(function approach(ap) {
      for (let li = 0; li < 2; li += 1) {
        const list = lanes[ap.key][li];
        const key = `${ap.key}${li}`;
        spawnAcc[key] = Math.min(1.5, (spawnAcc[key] || vRand()) + state.demand * dt);
        const last = list[list.length - 1];
        if (spawnAcc[key] >= 1 && (!last || last.s - last.len / 2 > -ARM + 16)) {
          spawnAcc[key] -= 1;
          const v = makeVehicle(ap, li);
          list.push(v);
          vehicles.push(v);
        }
        for (let i = 0; i < list.length; i += 1) {
          const v = list[i];
          const leader = i > 0 ? list[i - 1] : null;
          let room = Infinity;
          if (leader) room = leader.s - leader.len / 2 - (v.s + v.len / 2) - GAP;
          const front = v.s + v.len / 2;
          if (front < -STOP + 0.3) {
            const dist = -STOP - 1.2 - front;
            const stage = ap.axis === sig.axis ? sig.stage : 'red';
            const other = ap.axis === 'NS' ? 'EW' : 'NS';
            let mustStop = stage === 'red';
            if (stage === 'yellow') mustStop = dist > (v.v * v.v) / (2 * BRAKE) + 1.5 && front < -STOP - 1;
            if (stage === 'green' && busy[other] && front > -STOP - 30) mustStop = true;
            if (mustStop) room = Math.min(room, Math.max(0, dist));
          }
          const safe = room === Infinity ? Infinity : Math.sqrt(2 * BRAKE * Math.max(0, room - 0.4));
          const target = Math.min(v.v0, safe);
          const before = v.v;
          if (v.v < target) v.v = Math.min(target, v.v + ACCEL * dt); else v.v = Math.max(target, v.v - BRAKE * 1.2 * dt);
          if (room < 0.25) v.v = 0;
          v.braking = v.v < before - 0.02 || v.v < 0.5;
          v.s += v.v * dt;
        }
        while (list.length && list[0].s - list[0].len / 2 > ARM) {
          const gone = list.shift();
          state.passed += 1;
          removeVehicle(gone);
        }
      }
    });
  }

  function syncVehicles() {
    vehicles.forEach(function each(v) {
      const p = pointOn(v.ap, v.s, v.lane);
      v.group.position.set(p[0], 0, p[1]);
      v.group.rotation.y = Math.atan2(v.ap.d[0], v.ap.d[1]);
      v.tails.forEach(function set(m) { m.material = v.braking ? tailOn : tailOff; });
      const speedFactor = clamp(v.v / 24, 0, 1);
      v.trail.scale.z = 1 + speedFactor * v.len * 2.4;
      v.trailMat.opacity = 0;
    });
  }

  function warmUp(seconds) {
    for (let t = 0; t < seconds; t += 0.1) step(0.1);
  }

  // Camera.
  function fitDistance() {
    const aspect = state.size[0] / Math.max(1, state.size[1]);
    return clamp(120 / Math.min(1.4, aspect) + 70, 150, 260);
  }
  function presetFor(name) {
    const r = fitDistance();
    if (name === 'top') return { pos: new THREE.Vector3(0, r * 2.1, 1), target: new THREE.Vector3(0, 0, 0), rotate: false };
    if (name === 'pole') return { pos: new THREE.Vector3(58, 17, -92), target: new THREE.Vector3(13, 7, -26), rotate: false };
    if (name === 'driver') return { pos: new THREE.Vector3(11, 4.2, -150), target: new THREE.Vector3(11, 5.5, -20), rotate: false };
    const sph = new THREE.Spherical(r * 1.25, name === 'orbit' ? 1.0 : 0.70, name === 'orbit' ? 0.5 : 0.62);
    return { pos: new THREE.Vector3().setFromSpherical(sph), target: new THREE.Vector3(0, 0, 0), rotate: name === 'orbit' };
  }
  function setView(name, instant) {
    state.view = name;
    const preset = presetFor(name);
    controls.autoRotate = false;
    if (instant) {
      camera.position.copy(preset.pos);
      controls.target.copy(preset.target);
      controls.autoRotate = preset.rotate;
      controls.update();
      return;
    }
    state.tween = { t: 0, dur: 1.3, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), preset };
  }
  controls.addEventListener('start', function cancel() { state.tween = null; });

  function resize() {
    const w = Math.max(2, container.clientWidth);
    const h = Math.max(2, container.clientHeight);
    state.size = [w, h];
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();
  setView('hero', true);
  warmUp(45);

  function emit(now, sig) {
    if (now - state.lastEmit < 250) return;
    state.lastEmit = now;
    const cycle = state.schedule.cycle || 1;
    if (options.onSignal) {
      options.onSignal({ ...sig, time: ((state.time % cycle) + cycle) % cycle, cycle, nsWait: countdownFor('NS', sig), ewWait: countdownFor('EW', sig) });
    }
    if (options.onStats) {
      let waiting = 0;
      let sum = 0;
      vehicles.forEach(function each(v) { sum += v.v; if (v.v < 0.6 && v.s + v.len / 2 < -STOP + 2) waiting += 1; });
      options.onStats({ vehicles: vehicles.length, waiting, speed: Math.round((vehicles.length ? sum / vehicles.length : 0) * 2.4), passed: state.passed });
    }
  }

  function frame(now) {
    state.raf = requestAnimationFrame(frame);
    if (state.disposed || !state.visible || document.hidden) { state.last = now; return; }
    const dtReal = Math.min(0.05, (now - state.last) / 1000);
    state.last = now;
    if (state.playing) {
      let left = dtReal * state.rate;
      while (left > 0) { const d = Math.min(0.05, left); step(d); left -= d; }
    }
    const sig = signalStateAt(state.time, state.schedule);
    const key = `${sig.axis}:${sig.stage}:${sig.secondsRemaining}:${state.schedule.cycle}`;
    if (key !== state.signalKey) { state.signalKey = key; applySignals(sig); }
    const ringKey = Math.floor(state.time * 8);
    if (ringKey !== state.ringKey) { state.ringKey = ringKey; drawRing(sig); }
    syncVehicles();
    if (state.tween) {
      const tw = state.tween;
      tw.t = Math.min(1, tw.t + dtReal / tw.dur);
      const e = smooth(tw.t);
      camera.position.lerpVectors(tw.fromPos, tw.preset.pos, e);
      controls.target.lerpVectors(tw.fromTarget, tw.preset.target, e);
      if (tw.t >= 1) { controls.autoRotate = tw.preset.rotate; state.tween = null; }
    }
    controls.update();
    composer.render();
    emit(now, sig);
  }
  state.raf = requestAnimationFrame(frame);

  const visibility = new IntersectionObserver(function onVisible(entries) {
    state.visible = entries.some(function some(e) { return e.isIntersecting; });
  });
  visibility.observe(container);

  function dispose() {
    state.disposed = true;
    cancelAnimationFrame(state.raf);
    resizeObserver.disconnect();
    visibility.disconnect();
    controls.dispose();
    vehicles.slice().forEach(function each(v) { v.trailMat.dispose(); });
    root.traverse(function d(o) {
      if (o.geometry) o.geometry.dispose();
    });
    disposables.forEach(function d(item) { if (item && item.dispose) item.dispose(); });
    composer.dispose();
    envTexture.dispose();
    pmrem.dispose();
    renderer.dispose();
    if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
  }

  return {
    setPlaying(value) { state.playing = !!value; },
    setRate(value) { state.rate = value; },
    setView,
    setDemand(value) { state.demand = value; },
    setSchedule(schedule, reset) {
      state.schedule = schedule;
      if (reset) { state.time = 0; }
      state.signalKey = '';
      state.ringKey = -1;
    },
    dispose,
  };
}
