import * as THREE from 'three';
import { ROAD, APPROACHES, ZEBRAS } from './layout.js';

// Static 3D city around the junction: road surface with markings, kerbs, buildings, trees,
// street lamps and the four signal masts. Day and night are two looks of the same world.

const REGION = { w: 1900, h: 1400 };
const SIDEWALK = 1.6;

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

function drawRoadTexture(maxAnisotropy) {
  const width = 4096;
  const k = width / REGION.w;
  const height = Math.round(REGION.h * k);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  const X = function X(wx) { return (wx + REGION.w / 2) * k; };
  const Z = function Z(wz) { return (wz + REGION.h / 2) * k; };
  const random = makeRandom(5);

  g.fillStyle = '#3a3e44';
  g.fillRect(0, 0, width, height);
  // Asphalt grain and patches.
  for (let i = 0; i < 90000; i += 1) {
    const light = random() > 0.5;
    g.fillStyle = light ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.07)';
    g.fillRect(random() * width, random() * height, 1 + random() * 2.4, 1 + random() * 2.4);
  }
  for (let i = 0; i < 160; i += 1) {
    g.fillStyle = `rgba(${random() > 0.5 ? '20,22,26' : '88,92,98'},0.07)`;
    g.beginPath();
    g.ellipse(random() * width, random() * height, 30 + random() * 120, 14 + random() * 50, random() * 3, 0, Math.PI * 2);
    g.fill();
  }
  // Tyre tracks along every lane outside the junction box.
  g.fillStyle = 'rgba(0,0,0,0.11)';
  for (const approach of Object.values(APPROACHES)) {
    for (const lane of approach.lanes) {
      for (const off of [-6.5, 6.5]) {
        if (approach.vertical) {
          g.fillRect(X(lane + off - 2.2), Z(-700), 4.4 * k, 603 * k);
          g.fillRect(X(lane + off - 2.2), Z(97), 4.4 * k, 603 * k);
        } else {
          g.fillRect(X(-950), Z(lane + off - 2.2), 856 * k, 4.4 * k);
          g.fillRect(X(94), Z(lane + off - 2.2), 856 * k, 4.4 * k);
        }
      }
    }
  }
  // Darker junction box where oil and rubber collect.
  const box = g.createRadialGradient(X(0), Z(0), 10, X(0), Z(0), 150 * k);
  box.addColorStop(0, 'rgba(0,0,0,0.16)');
  box.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = box;
  g.fillRect(X(-160), Z(-160), 320 * k, 320 * k);

  const white = '#eceee8';
  const yellow = '#e8bf3f';
  function rect(color, x0, z0, x1, z1) {
    g.fillStyle = color;
    g.fillRect(X(x0), Z(z0), (x1 - x0) * k, (z1 - z0) * k);
  }
  function dashed(color, vertical, fixed, from, to, dash, gap, thick) {
    for (let p = from; p < to; p += dash + gap) {
      const end = Math.min(to, p + dash);
      if (vertical) rect(color, fixed - thick / 2, p, fixed + thick / 2, end);
      else rect(color, p, fixed - thick / 2, end, fixed + thick / 2);
    }
  }
  const inner = 128;
  // Vertical road markings (north south).
  for (const sign of [-1, 1]) {
    const a = sign < 0 ? -700 : inner;
    const b = sign < 0 ? -inner : 700;
    rect(yellow, -2.4, a, -1.0, b);
    rect(yellow, 1.0, a, 2.4, b);
    rect(white, -91, sign < 0 ? -700 : 118, -89.6, sign < 0 ? -118 : 700);
    rect(white, 89.6, sign < 0 ? -700 : 118, 91, sign < 0 ? -118 : 700);
    dashed(white, true, -47, a, b, 15, 20, 1.4);
    dashed(white, true, 47, a, b, 15, 20, 1.4);
  }
  // Horizontal road markings (east west).
  for (const sign of [-1, 1]) {
    const a = sign < 0 ? -950 : inner;
    const b = sign < 0 ? -inner : 950;
    rect(yellow, a, -2.4, b, -1.0);
    rect(yellow, a, 1.0, b, 2.4);
    rect(white, sign < 0 ? -950 : 118, -94.4, sign < 0 ? -118 : 950, -93);
    rect(white, sign < 0 ? -950 : 118, 93, sign < 0 ? -118 : 950, 94.4);
    dashed(white, false, -48.5, a, b, 15, 20, 1.4);
    dashed(white, false, 48.5, a, b, 15, 20, 1.4);
  }
  // Stop lines.
  rect(white, 2, -125.4, 92, -122.6);
  rect(white, -92, 122.6, -2, 125.4);
  rect(white, -124.4, -95, -121.6, -2);
  rect(white, 121.6, 2, 124.4, 95);
  // Zebra crossings.
  for (let i = -9; i <= 9; i += 1) {
    const c = i * 10;
    if (Math.abs(c) < 92) {
      rect(white, c - 2.8, ZEBRAS.N.road.z0, c + 2.8, ZEBRAS.N.road.z1);
      rect(white, c - 2.8, ZEBRAS.S.road.z0, c + 2.8, ZEBRAS.S.road.z1);
    }
  }
  for (let i = -9; i <= 9; i += 1) {
    const c = i * 10;
    if (Math.abs(c) < 95) {
      rect(white, ZEBRAS.W.road.x0, c - 2.8, ZEBRAS.W.road.x1, c + 2.8);
      rect(white, ZEBRAS.E.road.x0, c - 2.8, ZEBRAS.E.road.x1, c + 2.8);
    }
  }
  // Lane arrows.
  function arrow(cx, cz, heading, withLeft) {
    g.save();
    g.translate(X(cx), Z(cz));
    g.rotate(Math.atan2(heading[1], heading[0]) + Math.PI / 2);
    g.scale(k, k);
    g.fillStyle = 'rgba(236,238,232,0.92)';
    g.beginPath();
    g.moveTo(0, -18); g.lineTo(8, -5); g.lineTo(2.2, -5); g.lineTo(2.2, 18); g.lineTo(-2.2, 18); g.lineTo(-2.2, -5); g.lineTo(-8, -5);
    g.closePath();
    g.fill();
    if (withLeft) {
      g.beginPath();
      g.moveTo(-2.2, 6); g.lineTo(-13, 0); g.lineTo(-13, -5); g.lineTo(-21, 2); g.lineTo(-13, 9); g.lineTo(-13, 4); g.lineTo(-2.2, 9.5);
      g.closePath();
      g.fill();
    }
    g.restore();
  }
  for (const approach of Object.values(APPROACHES)) {
    const back = approach.stopAlong - approach.dir[approach.vertical ? 1 : 0] * 52;
    approach.lanes.forEach(function place(lane, index) {
      const cx = approach.vertical ? lane : back;
      const cz = approach.vertical ? back : lane;
      arrow(cx, cz, approach.dir, index === 1);
    });
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

function drawPavingTexture(maxAnisotropy) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#9a9d9a';
  g.fillRect(0, 0, 256, 256);
  const random = makeRandom(9);
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      const shade = 150 + Math.floor(random() * 26);
      g.fillStyle = `rgb(${shade},${shade + 2},${shade})`;
      g.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAnisotropy;
  return t;
}

function drawPoolTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,196,120,0.85)');
  grad.addColorStop(0.45, 'rgba(255,170,90,0.28)');
  grad.addColorStop(1, 'rgba(255,150,70,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function drawSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  return c;
}

function buildingMaterial(nightUniform) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.05 });
  material.onBeforeCompile = function patch(shader) {
    shader.uniforms.uNight = nightUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNor;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp4 = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        vWPos = wp4.xyz;
        vWNor = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uNight;
        varying vec3 vWPos;
        varying vec3 vWNor;
        float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wall = step(abs(vWNor.y), 0.5);
        float along = abs(vWNor.x) > 0.5 ? vWPos.z : vWPos.x;
        vec2 cell = vec2(along / 9.0, (vWPos.y - 1.6) / 11.0);
        vec2 cid = floor(cell);
        vec2 cf = fract(cell);
        float winMask = wall * step(0.16, cf.x) * step(cf.x, 0.84) * step(0.2, cf.y) * step(cf.y, 0.8) * step(6.0, vWPos.y - 1.6);
        float lit = step(0.52, h21(cid + floor(vWPos.xz / 37.0) * 7.31 + floor(vWNor.xz * 3.0)));
        float roof = step(0.5, vWNor.y);
        diffuseColor.rgb *= mix(0.74, 1.0, smoothstep(0.0, 34.0, vWPos.y - 1.6));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.11, 0.16), winMask * 0.88);
        diffuseColor.rgb *= mix(1.0, 0.72, roof);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += winMask * lit * uNight * vec3(1.0, 0.76, 0.44) * 1.5;`);
  };
  return material;
}

function addInstanced(parent, geometry, material, matrices, colors) {
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
  matrices.forEach(function set(m, i) { mesh.setMatrixAt(i, m); });
  if (colors) colors.forEach(function set(c, i) { mesh.setColorAt(i, c); });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

// A realistic three aspect signal head: black backplate with a reflective white border, a shaped
// housing, a bezel ring and a tunnel visor around each lens, and a domed lens that glows when lit.
function makeSignalHead(lensMats, shared) {
  const group = new THREE.Group();
  const frame = new THREE.Mesh(shared.frameGeo, shared.frameMat);
  frame.position.set(0, 0, -2.5);
  group.add(frame);
  const plate = new THREE.Mesh(shared.plateGeo, shared.plateMat);
  plate.position.set(0, 0, -2.1);
  plate.castShadow = true;
  group.add(plate);
  const housing = new THREE.Mesh(shared.housingGeo, shared.housingMat);
  housing.castShadow = true;
  group.add(housing);
  for (let i = 0; i < 3; i += 1) {
    const y = 5.6 - i * 5.6;
    const visor = new THREE.Mesh(shared.visorGeo, shared.visorMat);
    visor.rotation.x = Math.PI / 2;
    visor.position.set(0, y + 0.35, 4.2);
    group.add(visor);
    const bezel = new THREE.Mesh(shared.bezelGeo, shared.bezelMat);
    bezel.position.set(0, y, 2.55);
    group.add(bezel);
    const dome = new THREE.Mesh(shared.domeGeo, lensMats[i]);
    dome.position.set(0, y, 2.35);
    group.add(dome);
  }
  return group;
}

function makeSignalShared(disposables) {
  const shared = {
    frameGeo: new THREE.BoxGeometry(10.6, 22.4, 0.5),
    frameMat: new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.4, metalness: 0.1, emissive: 0x6c7480, emissiveIntensity: 0.25 }),
    plateGeo: new THREE.BoxGeometry(9.8, 21.6, 0.8),
    plateMat: new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.75, metalness: 0.2 }),
    housingGeo: new THREE.BoxGeometry(6.6, 18.6, 5.2),
    housingMat: new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.5, metalness: 0.55 }),
    visorGeo: new THREE.CylinderGeometry(2.9, 2.7, 3.2, 20, 1, true),
    visorMat: new THREE.MeshStandardMaterial({ color: 0x0a0b0d, roughness: 0.85, side: THREE.DoubleSide }),
    bezelGeo: new THREE.TorusGeometry(2.45, 0.28, 8, 24),
    bezelMat: new THREE.MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.4, metalness: 0.8 }),
    domeGeo: new THREE.SphereGeometry(2.3, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2),
  };
  shared.domeGeo.rotateX(Math.PI / 2);
  shared.domeGeo.scale(1, 1, 0.5);
  Object.keys(shared).forEach(function each(key) { disposables.push(shared[key]); });
  return shared;
}

// LED countdown board that shows the seconds left on each signal, like the boards on Indian junctions.
function makeCountdown(disposables) {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 96;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  disposables.push(texture);
  const COLORS = { green: '#35f08a', yellow: '#ffc233', red: '#ff4a3d' };
  let last = '';
  function draw(stage, value) {
    const key = `${stage}:${value}`;
    if (key === last) return;
    last = key;
    const g = canvas.getContext('2d');
    g.fillStyle = '#05070a';
    g.fillRect(0, 0, 192, 96);
    const color = COLORS[stage] || COLORS.red;
    g.fillStyle = color;
    g.shadowColor = color;
    g.shadowBlur = 16;
    g.font = '800 70px "Courier New", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(Math.max(0, value)).padStart(2, '0'), 96, 52);
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(0,0,0,0.28)';
    for (let y = 0; y < 96; y += 4) g.fillRect(0, y, 192, 1);
    texture.needsUpdate = true;
  }
  draw('red', 0);
  return { texture, draw };
}

export function buildWorld(scene, renderer, options = {}) {
  const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const disposables = [];
  const root = new THREE.Group();
  scene.add(root);
  const nightUniform = { value: 1 };
  const small = !!options.small;

  // Road.
  const roadTexture = drawRoadTexture(maxAnisotropy);
  disposables.push(roadTexture);
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(REGION.w, REGION.h),
    new THREE.MeshStandardMaterial({ map: roadTexture, roughness: 0.78, metalness: 0.02, envMapIntensity: 0.6 }),
  );
  road.rotation.x = -Math.PI / 2;
  road.receiveShadow = true;
  root.add(road);

  const base = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshStandardMaterial({ color: 0x20252b, roughness: 1 }));
  base.rotation.x = -Math.PI / 2;
  base.position.y = -0.6;
  root.add(base);

  // Raised pavements in the four corner quadrants.
  const paving = drawPavingTexture(maxAnisotropy);
  disposables.push(paving);
  const slabW = 950 - ROAD.vHalf;
  const slabD = 720 - ROAD.hHalf;
  paving.repeat.set(slabW / 26, slabD / 26);
  const slabMat = new THREE.MeshStandardMaterial({ map: paving, roughness: 0.9, color: 0xd9dbd6 });
  const slabGeo = new THREE.BoxGeometry(slabW, SIDEWALK, slabD);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const slab = new THREE.Mesh(slabGeo, slabMat);
      slab.position.set(sx * (ROAD.vHalf + slabW / 2), SIDEWALK / 2, sz * (ROAD.hHalf + slabD / 2));
      slab.receiveShadow = true;
      slab.castShadow = true;
      root.add(slab);
    }
  }
  // Kerb strips so the pavement edge reads clearly.
  const kerbMat = new THREE.MeshStandardMaterial({ color: 0xe6e6e0, roughness: 0.8 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const kv = new THREE.Mesh(new THREE.BoxGeometry(2, SIDEWALK + 0.25, slabD), kerbMat);
      kv.position.set(sx * (ROAD.vHalf + 1), (SIDEWALK + 0.25) / 2, sz * (ROAD.hHalf + slabD / 2));
      const kh = new THREE.Mesh(new THREE.BoxGeometry(slabW, SIDEWALK + 0.25, 2), kerbMat);
      kh.position.set(sx * (ROAD.vHalf + slabW / 2), (SIDEWALK + 0.25) / 2, sz * (ROAD.hHalf + 1));
      root.add(kv, kh);
    }
  }

  // Buildings, drawn as one instanced mesh with a window shader.
  const random = makeRandom(21);
  const buildingMat = buildingMaterial(nightUniform);
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  boxGeo.translate(0, 0.5, 0);
  const bMatrices = [];
  const bColors = [];
  const parks = [];
  const palette = [0xc9c4b8, 0xb8c2c9, 0xd5cfc2, 0x9fb0be, 0xc5b8aa, 0xa9b4a8, 0xd9d2c4, 0x8f9ea9];
  const m4 = new THREE.Matrix4();
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const zStart = 140;
      let z = zStart + random() * 10;
      while (z < 690) {
        const depth = 46 + random() * 38;
        let x = 140 + random() * 10;
        while (x < 920) {
          const width = 44 + random() * 56;
          const cx = sx * (x + width / 2);
          const cz = sz * (z + depth / 2);
          x += width + 12 + random() * 12;
          if (Math.abs(cx) - width / 2 < 150 && Math.abs(cz) - depth / 2 < 150) continue;
          if (random() < 0.1) { parks.push([cx, cz, width, depth]); continue; }
          const near = Math.hypot(cx, cz) < 420;
          let height = near ? 36 + random() * 74 : 50 + random() * 150;
          if (random() < 0.08) height += 80;
          m4.compose(new THREE.Vector3(cx, SIDEWALK, cz), new THREE.Quaternion(), new THREE.Vector3(width, height, depth));
          bMatrices.push(m4.clone());
          bColors.push(new THREE.Color(palette[Math.floor(random() * palette.length)]));
        }
        z += depth + 14 + random() * 14;
      }
    }
  }
  addInstanced(root, boxGeo, buildingMat, bMatrices, bColors);

  // Trees along the pavements and in the parks.
  const trunkGeo = new THREE.CylinderGeometry(0.8, 1.1, 9, 6);
  trunkGeo.translate(0, 4.5, 0);
  const crownGeo = new THREE.IcosahedronGeometry(1, 1);
  const trunkMats = [];
  const crownMats = [];
  const crownColors = [];
  const q = new THREE.Quaternion();
  function addTree(x, z, scale) {
    trunkMats.push(new THREE.Matrix4().compose(new THREE.Vector3(x, SIDEWALK, z), q, new THREE.Vector3(scale, scale, scale)));
    const r = (6 + random() * 3) * scale;
    crownMats.push(new THREE.Matrix4().compose(new THREE.Vector3(x, SIDEWALK + 14 * scale, z), q, new THREE.Vector3(r, r * 1.05, r)));
    const c = new THREE.Color().setHSL(0.28 + random() * 0.07, 0.42, 0.26 + random() * 0.1);
    crownColors.push(c);
  }
  for (const sx of [-1, 1]) {
    for (let d = 170; d < 640; d += 46) {
      addTree(sx * (ROAD.vHalf + 15), d, 0.9 + random() * 0.3);
      addTree(sx * (ROAD.vHalf + 15), -d, 0.9 + random() * 0.3);
    }
    for (let d = 170; d < 880; d += 46) {
      addTree(d, sx * (ROAD.hHalf + 15), 0.9 + random() * 0.3);
      addTree(-d, sx * (ROAD.hHalf + 15), 0.9 + random() * 0.3);
    }
  }
  for (const park of parks) {
    const count = Math.floor((park[2] * park[3]) / 900);
    for (let i = 0; i < count; i += 1) addTree(park[0] + (random() - 0.5) * (park[2] - 8), park[1] + (random() - 0.5) * (park[3] - 8), 0.9 + random() * 0.5);
  }
  addInstanced(root, trunkGeo, new THREE.MeshStandardMaterial({ color: 0x4b3a2c, roughness: 1 }), trunkMats);
  addInstanced(root, crownGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), crownMats, crownColors);

  // Street lamps.
  const lampPoleGeo = new THREE.CylinderGeometry(0.9, 1.3, 46, 8);
  lampPoleGeo.translate(0, 23, 0);
  const lampArmGeo = new THREE.BoxGeometry(24, 1.2, 1.2);
  lampArmGeo.translate(12, 46, 0);
  const lampHeadGeo = new THREE.BoxGeometry(9, 1.6, 4);
  lampHeadGeo.translate(22, 45.2, 0);
  const poolGeo = new THREE.PlaneGeometry(130, 130);
  poolGeo.rotateX(-Math.PI / 2);
  const lampPole = [];
  const lampHead = [];
  const lampPool = [];
  function addLamp(x, z, facing) {
    const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), facing);
    lampPole.push(new THREE.Matrix4().compose(new THREE.Vector3(x, SIDEWALK, z), rot, new THREE.Vector3(1, 1, 1)));
    const tip = new THREE.Vector3(22, 0, 0).applyQuaternion(rot);
    lampPool.push(new THREE.Matrix4().compose(new THREE.Vector3(x + tip.x, 0.35, z + tip.z), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)));
  }
  for (const sx of [-1, 1]) {
    for (let d = 200; d < 640; d += 140) {
      addLamp(sx * (ROAD.vHalf + 4), d * 1, sx < 0 ? 0 : Math.PI);
      addLamp(sx * (ROAD.vHalf + 4), -d - 70, sx < 0 ? 0 : Math.PI);
    }
    for (let d = 200; d < 880; d += 140) {
      addLamp(d, sx * (ROAD.hHalf + 4), sx < 0 ? Math.PI / 2 : -Math.PI / 2);
      addLamp(-d - 70, sx * (ROAD.hHalf + 4), sx < 0 ? Math.PI / 2 : -Math.PI / 2);
    }
  }
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x3b4148, roughness: 0.5, metalness: 0.6 });
  const lampHeadMat = new THREE.MeshStandardMaterial({ color: 0xfff0d2, emissive: 0xffb25a, emissiveIntensity: 0, roughness: 0.5 });
  const poolTexture = drawPoolTexture();
  disposables.push(poolTexture);
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTexture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  const lampRoot = new THREE.Group();
  root.add(lampRoot);
  addInstanced(lampRoot, lampPoleGeo, lampMat, lampPole);
  addInstanced(lampRoot, lampArmGeo, lampMat, lampPole);
  addInstanced(lampRoot, lampHeadGeo, lampHeadMat, lampPole);
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, lampPool.length);
  lampPool.forEach(function set(m, i) { pools.setMatrixAt(i, m); });
  pools.renderOrder = 2;
  root.add(pools);

  // Signal masts.
  const lensMats = {
    NS: [0, 1, 2].map(function mk(i) { return new THREE.MeshStandardMaterial({ color: [0xff3b30, 0xffc233, 0x2fe27a][i], emissive: [0xff2a20, 0xffb300, 0x12d96a][i], emissiveIntensity: 0.1, roughness: 0.3 }); }),
    EW: [0, 1, 2].map(function mk(i) { return new THREE.MeshStandardMaterial({ color: [0xff3b30, 0xffc233, 0x2fe27a][i], emissive: [0xff2a20, 0xffb300, 0x12d96a][i], emissiveIntensity: 0.1, roughness: 0.3 }); }),
  };
  const glowTexture = (function mk() {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.3, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }());
  disposables.push(glowTexture);
  const glowColors = [0xff3b30, 0xffc233, 0x2fe27a];
  const signalGlows = { NS: [[], [], []], EW: [[], [], []] };
  const mastMat = new THREE.MeshStandardMaterial({ color: 0x4b5159, roughness: 0.45, metalness: 0.7 });
  const signalShared = makeSignalShared(disposables);
  const countdowns = { NS: makeCountdown(disposables), EW: makeCountdown(disposables) };
  const boardGeo = new THREE.BoxGeometry(12, 7.6, 2.4);
  const boardFaceGeo = new THREE.PlaneGeometry(10.4, 5.2);
  const boardMat = new THREE.MeshStandardMaterial({ color: 0x0c0e12, roughness: 0.5, metalness: 0.5 });
  const boardFaceMats = {
    NS: new THREE.MeshBasicMaterial({ map: countdowns.NS.texture, toneMapped: false }),
    EW: new THREE.MeshBasicMaterial({ map: countdowns.EW.texture, toneMapped: false }),
  };
  disposables.push(boardGeo, boardFaceGeo, boardMat, boardFaceMats.NS, boardFaceMats.EW);
  const masts = [
    { key: 'N', base: [104, -130], arm: [-1, 0], lanes: [[70.5, -130], [23.5, -130]] },
    { key: 'S', base: [-104, 130], arm: [1, 0], lanes: [[-70.5, 130], [-23.5, 130]] },
    { key: 'W', base: [-130, -106], arm: [0, 1], lanes: [[-130, -72.75], [-130, -24.25]] },
    { key: 'E', base: [130, 106], arm: [0, -1], lanes: [[130, 72.75], [130, 24.25]] },
  ];
  for (const mast of masts) {
    const approach = APPROACHES[mast.key];
    const axis = approach.axis;
    const face = [-approach.dir[0], -approach.dir[1]];
    const yaw = Math.atan2(face[0], face[1]);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.6, 40, 10), mastMat);
    pole.position.set(mast.base[0], SIDEWALK + 20, mast.base[1]);
    pole.castShadow = true;
    root.add(pole);
    const lastLane = mast.lanes[1];
    const armLen = Math.hypot(lastLane[0] - mast.base[0], lastLane[1] - mast.base[1]) + 8;
    const armGeo = new THREE.BoxGeometry(Math.abs(mast.arm[0]) ? armLen : 1.2, 1.2, Math.abs(mast.arm[1]) ? armLen : 1.2);
    const arm = new THREE.Mesh(armGeo, mastMat);
    arm.position.set(mast.base[0] + (mast.arm[0] * armLen) / 2, SIDEWALK + 38.5, mast.base[1] + (mast.arm[1] * armLen) / 2);
    arm.castShadow = true;
    root.add(arm);
    const headSpots = mast.lanes.map(function lift(p) { return [p[0], SIDEWALK + 33.5, p[1]]; });
    headSpots.push([mast.base[0] - face[0] * 2.2, SIDEWALK + 14, mast.base[1] - face[1] * 2.2]);
    for (const spot of headSpots) {
      const head = makeSignalHead(lensMats[axis], signalShared);
      head.position.set(spot[0], spot[1], spot[2]);
      head.rotation.y = yaw;
      root.add(head);
      for (let i = 0; i < 3; i += 1) {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture, color: glowColors[i], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
        sprite.scale.set(20, 20, 1);
        sprite.position.set(0, 5.6 - i * 5.6, 4.6);
        head.add(sprite);
        signalGlows[axis][i].push(sprite);
      }
    }
    const board = new THREE.Mesh(boardGeo, boardMat);
    board.position.set(mast.base[0] + mast.arm[0] * 9, SIDEWALK + 47.5, mast.base[1] + mast.arm[1] * 9);
    board.rotation.y = yaw;
    board.castShadow = true;
    const faceMesh = new THREE.Mesh(boardFaceGeo, boardFaceMats[axis]);
    faceMesh.position.set(0, 0, 1.25);
    board.add(faceMesh);
    root.add(board);
  }

  // Glowing stop lines. Each approach shows the colour its signal is showing right now.
  const stopStripGeo = new THREE.PlaneGeometry(1, 1);
  disposables.push(stopStripGeo);
  const stopStrips = { NS: [], EW: [] };
  for (const approach of Object.values(APPROACHES)) {
    const mid = (approach.lanes[0] + approach.lanes[1]) / 2;
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    disposables.push(stripMat);
    const strip = new THREE.Mesh(stopStripGeo, stripMat);
    strip.rotation.x = -Math.PI / 2;
    const along = approach.stopAlong + (approach.stopAlong < 0 ? -4 : 4);
    if (approach.vertical) { strip.position.set(mid, 0.42, along); strip.scale.set(94, 2.6, 1); }
    else { strip.position.set(along, 0.42, mid); strip.scale.set(2.6, 97, 1); strip.rotation.z = 0; }
    strip.renderOrder = 3;
    root.add(strip);
    stopStrips[approach.axis].push(stripMat);
  }

  // Lights.
  const hemi = new THREE.HemisphereLight(0xdbe9f7, 0x7c8070, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
  sun.position.set(-320, 520, 260);
  sun.castShadow = true;
  const shadowSize = small ? 1024 : 2048;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  const cam = sun.shadow.camera;
  cam.left = -620; cam.right = 620; cam.top = 460; cam.bottom = -460; cam.near = 100; cam.far = 1500;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 1.2;
  sun.shadow.radius = 3;
  scene.add(sun);
  scene.add(sun.target);
  const cornerLights = [];
  for (const p of [[-118, -118], [118, -118], [-118, 118], [118, 118]]) {
    const light = new THREE.PointLight(0xffc27d, 0, 520, 1.6);
    light.position.set(p[0], 52, p[1]);
    scene.add(light);
    cornerLights.push(light);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.4, 50, 8), lampMat);
    post.position.set(p[0], SIDEWALK + 25, p[1]);
    post.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(3.2, 12, 8), lampHeadMat);
    head.position.set(p[0], SIDEWALK + 51, p[1]);
    root.add(post, head);
  }

  const skyCanvas = drawSkyTexture();
  const skyTexture = new THREE.CanvasTexture(skyCanvas);
  skyTexture.colorSpace = THREE.SRGBColorSpace;
  disposables.push(skyTexture);
  scene.background = skyTexture;
  scene.fog = new THREE.Fog(0x9db8d0, 900, 2600);

  function paintSky(top, bottom) {
    const g = skyCanvas.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, top);
    grad.addColorStop(1, bottom);
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    skyTexture.needsUpdate = true;
  }

  const MODES = {
    day: {
      sky: ['#7fa8cf', '#cfe0ea'], fog: 0xcfe0ea, fogNear: 1100, fogFar: 3000,
      hemi: [0xdbe9f7, 0x8a8f84, 1.05], sun: [0xfff1d6, 2.7], env: 0.85, exposure: 1.0, lamp: 0, pool: 0, night: 0, corner: 0, beam: 0, base: 0x7c8575,
    },
    night: {
      sky: ['#04070f', '#16213a'], fog: 0x0f1830, fogNear: 700, fogFar: 2300,
      hemi: [0x5a76b8, 0x1a2030, 0.35], sun: [0x8fb0ff, 0.5], env: 0.3, exposure: 1.2, lamp: 2.2, pool: 0.85, night: 1, corner: 5000, beam: 0.62, base: 0x0b0f17,
    },
  };

  function setMode(name) {
    const m = MODES[name] || MODES.night;
    paintSky(m.sky[0], m.sky[1]);
    scene.fog.color.setHex(m.fog);
    scene.fog.near = m.fogNear;
    scene.fog.far = m.fogFar;
    hemi.color.setHex(m.hemi[0]);
    hemi.groundColor.setHex(m.hemi[1]);
    hemi.intensity = m.hemi[2];
    sun.color.setHex(m.sun[0]);
    sun.intensity = m.sun[1];
    if (name === 'night') sun.position.set(240, 480, -300); else sun.position.set(-320, 520, 260);
    scene.environmentIntensity = m.env;
    renderer.toneMappingExposure = m.exposure;
    lampHeadMat.emissiveIntensity = m.lamp;
    poolMat.opacity = m.pool;
    nightUniform.value = m.night;
    cornerLights.forEach(function set(l) { l.intensity = m.corner; });
    base.material.color.setHex(m.base);
    slabMat.color.setHex(name === 'night' ? 0x7f858d : 0xd9dbd6);
    road.material.color.setHex(name === 'night' ? 0xb9c0cc : 0xffffff);
    return m;
  }

  const STAGE_COLORS = { green: 0x2fe27a, yellow: 0xffc233, red: 0xff3b30 };
  function setSignal(axisName, stage, remaining) {
    const mats = lensMats[axisName];
    const on = stage === 'green' ? 2 : stage === 'yellow' ? 1 : 0;
    mats.forEach(function set(mat, i) {
      const active = i === on || (stage === 'red' && i === 0);
      mat.emissiveIntensity = active ? 3.6 : 0.06;
      mat.color.setScalar(active ? 1 : 0.25).multiply(new THREE.Color([0xff3b30, 0xffc233, 0x2fe27a][i]));
    });
    signalGlows[axisName].forEach(function set(list, i) {
      const active = i === on;
      list.forEach(function each(sprite) { sprite.material.opacity = active ? 0.95 : 0; });
    });
    stopStrips[axisName].forEach(function set(mat) { mat.color.setHex(STAGE_COLORS[stage] || STAGE_COLORS.red); });
    if (Number.isFinite(remaining)) countdowns[axisName].draw(stage, remaining);
  }

  function dispose() {
    scene.remove(root);
    root.traverse(function d(o) {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const list = Array.isArray(o.material) ? o.material : [o.material];
        list.forEach(function dm(m) { m.dispose(); });
      }
    });
    disposables.forEach(function d(t) { t.dispose(); });
    scene.remove(hemi, sun, sun.target);
    cornerLights.forEach(function r(l) { scene.remove(l); });
  }

  return { setMode, setSignal, dispose, sun, root };
}
