import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Procedural low poly vehicles and pedestrians. Every vehicle faces +x, is W wide along z and sits on y = 0.
// Static parts are merged per type so a vehicle costs only a handful of draw calls.

const PAINTS = [
  0xf4f4f1, 0xf4f4f1, 0xf4f4f1, 0xdfe3e6, 0xdfe3e6, 0xa7adb4, 0x3a3f46, 0x15181c, 0x15181c,
  0x1f4e8c, 0x9b1d24, 0x4a6a54, 0x2c6f8f, 0xb3752c,
];

function plain(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((g.attributes.position.count) * 2), 2));
  return g;
}

function box(w, h, d, x, y, z) {
  const g = plain(new THREE.BoxGeometry(w, h, d));
  g.translate(x, y, z);
  return g;
}

function extrude(shape, depth, bevel = 0.8) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -depth / 2);
  return plain(g);
}

function bodyShape(L, y0, y1, noseDrop = 1.6) {
  const s = new THREE.Shape();
  const x0 = -L / 2;
  const x1 = L / 2;
  s.moveTo(x0 + 3, y0);
  s.lineTo(x1 - 3, y0);
  s.quadraticCurveTo(x1, y0, x1, y0 + 2);
  s.lineTo(x1, y1 - noseDrop - 1);
  s.quadraticCurveTo(x1, y1 - noseDrop, x1 - 4, y1 - noseDrop + 0.3);
  s.lineTo(x0 + 4, y1);
  s.quadraticCurveTo(x0, y1, x0, y1 - 2);
  s.lineTo(x0, y0 + 2);
  s.quadraticCurveTo(x0, y0, x0 + 3, y0);
  return s;
}

function cabinShape(rb, rt, ft, fb, y0, y1) {
  const s = new THREE.Shape();
  s.moveTo(rb, y0);
  s.lineTo(fb, y0);
  s.lineTo(ft, y1);
  s.lineTo(rt, y1);
  s.lineTo(rb, y0);
  return s;
}

function wheelGeometry(radius, width) {
  const tire = plain(new THREE.CylinderGeometry(radius, radius, width, 14));
  tire.rotateX(Math.PI / 2);
  const rim = plain(new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.5, 12));
  rim.rotateX(Math.PI / 2);
  const hub = plain(new THREE.CylinderGeometry(radius * 0.22, radius * 0.22, width + 0.9, 8));
  hub.rotateX(Math.PI / 2);
  const parts = [[tire, 0x15171a], [rim, 0xb8bec6], [hub, 0x6c737c]];
  const geos = parts.map(function colour(part) {
    const g = part[0];
    const c = new THREE.Color(part[1]);
    const arr = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < g.attributes.position.count; i += 1) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  });
  return mergeGeometries(geos);
}

function build(spec) {
  const paint = [];
  const paint2 = [];
  const glass = [];
  const dark = [];
  const head = [];
  const tail = [];
  const { L, W } = spec;
  if (spec.kind === 'car') {
    paint.push(extrude(bodyShape(L, spec.ground, spec.belt), W - 2.2));
    glass.push(extrude(cabinShape(spec.cabin[0], spec.cabin[1], spec.cabin[2], spec.cabin[3], spec.belt - 0.4, spec.top - 0.6), W - 4.2, 0.4));
    const roofLen = spec.cabin[2] - spec.cabin[1];
    paint.push(box(roofLen + 1.2, 1.2, W - 4.8, (spec.cabin[1] + spec.cabin[2]) / 2, spec.top - 0.1, 0));
    const mid = (spec.cabin[0] + spec.cabin[3]) / 2 + spec.pillarShift;
    paint.push(box(1.6, spec.top - spec.belt - 0.8, W - 3.4, mid, (spec.top + spec.belt) / 2 - 0.2, 0));
    dark.push(box(L - 4, 1.6, W - 5, 0, spec.ground + 0.6, 0));
    head.push(box(0.8, 1.7, 3.6, L / 2 - 0.2, spec.belt - 2.6, W / 2 - 3.6), box(0.8, 1.7, 3.6, L / 2 - 0.2, spec.belt - 2.6, -(W / 2 - 3.6)));
    tail.push(box(0.8, 1.6, 4, -L / 2 + 0.2, spec.belt - 2.2, W / 2 - 3), box(0.8, 1.6, 4, -L / 2 + 0.2, spec.belt - 2.2, -(W / 2 - 3)));
  } else if (spec.kind === 'auto') {
    paint.push(extrude(bodyShape(L - 6, 3.5, 10.5, 2.2), W - 2.2, 0.7));
    paint2.push(box(L * 0.52, 1.2, W - 2.6, -L * 0.12, 20.2, 0));
    glass.push(box(0.8, 8.4, W - 3.4, L * 0.14, 15.2, 0));
    for (const z of [-1, 1]) {
      dark.push(box(1.1, 9.6, 1.1, L * 0.14, 15.4, z * (W / 2 - 1.8)), box(1.1, 9.6, 1.1, -L * 0.36, 15.4, z * (W / 2 - 1.8)));
    }
    dark.push(box(L * 0.5, 8, 0.7, -L * 0.12, 14.6, 0));
    head.push(box(0.8, 1.8, 3, L / 2 - 4.2, 9, 0));
    tail.push(box(0.8, 1.5, 3, -L / 2 + 3.2, 8, W / 2 - 3), box(0.8, 1.5, 3, -L / 2 + 3.2, 8, -(W / 2 - 3)));
  } else {
    paint.push(box(L, spec.top - spec.ground - 4, W, 0, (spec.top + spec.ground + 4) / 2 - 0.4, 0));
    paint2.push(box(L - 6, 1.6, W - 3, -2, spec.top + 0.4, 0), box(L * 0.5, 2.8, W - 8, -L * 0.1, spec.top + 2, 0));
    glass.push(box(L - 9, 7.2, W + 0.4, -1.5, spec.top - 6.6, 0), box(0.8, 9.5, W - 4, L / 2 + 0.05, spec.top - 7.8, 0));
    dark.push(box(L - 2, 1.6, W - 2, 0, spec.ground + 1.6, 0));
    head.push(box(0.8, 2, 4.4, L / 2 + 0.1, spec.ground + 4.2, W / 2 - 4), box(0.8, 2, 4.4, L / 2 + 0.1, spec.ground + 4.2, -(W / 2 - 4)));
    tail.push(box(0.8, 2, 4, -L / 2 - 0.1, spec.ground + 5, W / 2 - 3.5), box(0.8, 2, 4, -L / 2 - 0.1, spec.ground + 5, -(W / 2 - 3.5)));
    head.push(box(0.8, 2.6, 10, L / 2 + 0.2, spec.top - 1.2, 0));
  }
  function merge(list) { return list.length ? mergeGeometries(list) : null; }
  return {
    paint: merge(paint), paint2: merge(paint2), glass: merge(glass), dark: merge(dark), head: merge(head), tail: merge(tail),
    wheel: wheelGeometry(spec.wheelR, spec.wheelW), wheels: spec.wheels,
  };
}

const SPECS = {
  hatch: { kind: 'car', L: 40, W: 18, ground: 2.6, belt: 10.2, top: 17.4, cabin: [-13, -9.5, 3, 9], pillarShift: 1, wheelR: 4.1, wheelW: 3.2, wheels: [[12, 1], [-12, 0]] },
  sedan: { kind: 'car', L: 46, W: 19, ground: 2.6, belt: 10, top: 16.8, cabin: [-14, -8, 4, 11], pillarShift: 1.5, wheelR: 4.2, wheelW: 3.2, wheels: [[14, 1], [-14, 0]] },
  suv: { kind: 'car', L: 48, W: 20, ground: 3.6, belt: 13, top: 22, cabin: [-19, -16, 5, 12], pillarShift: 0, wheelR: 5, wheelW: 3.6, wheels: [[15, 1], [-14, 0]] },
  auto: { kind: 'auto', L: 30, W: 15, ground: 3.5, belt: 10.5, top: 21, wheelR: 3.8, wheelW: 2.6, wheels: [[11, 1], [-9, 0]] },
  bus: { kind: 'bus', L: 104, W: 23, ground: 3.5, belt: 12, top: 30, wheelR: 5.6, wheelW: 4.2, wheels: [[36, 1], [-30, 0]] },
};

export function createAssets() {
  const geos = {};
  for (const key of Object.keys(SPECS)) geos[key] = build(SPECS[key]);
  const paintMats = PAINTS.map(function make(color) {
    return new THREE.MeshPhysicalMaterial({ color, metalness: 0.35, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.12 });
  });
  const mats = {
    paint: paintMats,
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0c1a28, metalness: 0.2, roughness: 0.04, clearcoat: 1, transmission: 0, envMapIntensity: 1.6 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.9 }),
    wheel: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 }),
    head: new THREE.MeshStandardMaterial({ color: 0xfff6dc, emissive: 0xfff0c2, emissiveIntensity: 2.4, roughness: 0.3 }),
    tailOff: new THREE.MeshStandardMaterial({ color: 0x5a0d12, emissive: 0xff1a22, emissiveIntensity: 0.55, roughness: 0.4 }),
    tailOn: new THREE.MeshStandardMaterial({ color: 0xff2a30, emissive: 0xff1a22, emissiveIntensity: 3.4, roughness: 0.4 }),
    autoBody: new THREE.MeshPhysicalMaterial({ color: 0x1f8f4e, metalness: 0.2, roughness: 0.45, clearcoat: 0.6 }),
    autoRoof: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.55 }),
    busBody: new THREE.MeshPhysicalMaterial({ color: 0x24965a, metalness: 0.2, roughness: 0.4, clearcoat: 0.7 }),
    busRoof: new THREE.MeshStandardMaterial({ color: 0xe9eee9, roughness: 0.6 }),
  };
  const beamTexture = (function makeBeam() {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0, 'rgba(255,244,214,0.95)');
    grad.addColorStop(0.35, 'rgba(255,236,190,0.45)');
    grad.addColorStop(1, 'rgba(255,230,170,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, 50); g.lineTo(256, 0); g.lineTo(256, 128); g.lineTo(0, 78); g.closePath();
    g.fill();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }());
  const glowTexture = (function makeGlow() {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }());
  const beamGeo = new THREE.PlaneGeometry(100, 52);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({ map: beamTexture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55, fog: true });
  const brakeGlowMat = new THREE.SpriteMaterial({ map: glowTexture, color: 0xff2a2a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  return { geos, mats, beamGeo, beamMat, brakeGlowMat, glowTexture, paintCount: PAINTS.length, specs: SPECS };
}

export function disposeAssets(assets) {
  for (const set of Object.values(assets.geos)) {
    for (const g of Object.values(set)) if (g && g.dispose) g.dispose();
  }
  for (const m of Object.values(assets.mats)) {
    if (Array.isArray(m)) m.forEach(function d(x) { x.dispose(); }); else m.dispose();
  }
  assets.beamGeo.dispose(); assets.beamMat.dispose(); assets.brakeGlowMat.dispose(); assets.glowTexture.dispose();
}

function mesh(geo, mat, shadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadow;
  m.receiveShadow = false;
  return m;
}

export function createVehicleObject(typeKey, colorSeed, assets) {
  const set = assets.geos[typeKey];
  const spec = assets.specs[typeKey];
  const mats = assets.mats;
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  let paintMat;
  if (typeKey === 'auto') paintMat = mats.autoBody;
  else if (typeKey === 'bus') paintMat = mats.busBody;
  else paintMat = mats.paint[Math.floor(colorSeed * assets.paintCount) % assets.paintCount];
  if (set.paint) body.add(mesh(set.paint, paintMat));
  if (set.paint2) body.add(mesh(set.paint2, typeKey === 'auto' ? mats.autoRoof : mats.busRoof));
  if (set.glass) body.add(mesh(set.glass, mats.glass, false));
  if (set.dark) body.add(mesh(set.dark, mats.dark, false));
  if (set.head) body.add(mesh(set.head, mats.head, false));
  const tail = mesh(set.tail, mats.tailOff, false);
  body.add(tail);
  const wheels = [];
  const width = spec.W;
  const wheelDefs = typeKey === 'auto'
    ? [[spec.wheels[0][0], 0, true], [spec.wheels[1][0], width / 2 - 1.2, false], [spec.wheels[1][0], -(width / 2 - 1.2), false]]
    : [[spec.wheels[0][0], width / 2 - 1.2, true], [spec.wheels[0][0], -(width / 2 - 1.2), true], [spec.wheels[1][0], width / 2 - 1.2, false], [spec.wheels[1][0], -(width / 2 - 1.2), false]];
  for (const def of wheelDefs) {
    const pivot = new THREE.Group();
    pivot.position.set(def[0], spec.wheelR, def[1]);
    const spin = mesh(set.wheel, mats.wheel);
    pivot.add(spin);
    group.add(pivot);
    wheels.push({ pivot, spin, front: def[2], radius: spec.wheelR });
  }
  const beam = new THREE.Mesh(assets.beamGeo, assets.beamMat);
  beam.position.set(spec.L / 2 + 48, 0.7, 0);
  beam.renderOrder = 3;
  group.add(beam);
  const glow = new THREE.Sprite(assets.brakeGlowMat.clone());
  glow.scale.set(26, 16, 1);
  glow.position.set(-spec.L / 2 - 4, spec.belt - 2, 0);
  group.add(glow);
  return { group, body, wheels, tail, beam, glow, spec, pitch: 0, roll: 0, spin: 0 };
}

export function createPedestrianObject(tone) {
  const group = new THREE.Group();
  const shirts = [0xd9534f, 0x4a89c8, 0xe8c547, 0x4fae7a, 0x8b6bb8, 0xf1f1ee, 0x2d3640, 0xe58a3c];
  const skin = [0xe0b090, 0xc58c63, 0x8d5a3b, 0x6b4129][Math.floor(tone * 4) % 4];
  const shirt = new THREE.MeshStandardMaterial({ color: shirts[Math.floor(tone * 97) % shirts.length], roughness: 0.8 });
  const trouser = new THREE.MeshStandardMaterial({ color: tone > 0.5 ? 0x2b3140 : 0x4a4338, roughness: 0.9 });
  const skinMat = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.7 });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(2.3, 4.6, 3, 8), shirt);
  torso.position.y = 11.2;
  const head = new THREE.Mesh(new THREE.SphereGeometry(2, 10, 8), skinMat);
  head.position.y = 16.2;
  const legs = [];
  for (const z of [-1.2, 1.2]) {
    const pivot = new THREE.Group();
    pivot.position.set(0, 7.2, z);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.85, 7.2, 6), trouser);
    leg.position.y = -3.6;
    pivot.add(leg);
    group.add(pivot);
    legs.push(pivot);
  }
  const arms = [];
  for (const z of [-3.1, 3.1]) {
    const pivot = new THREE.Group();
    pivot.position.set(0, 13.4, z);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.6, 5.4, 6), shirt);
    arm.position.y = -2.6;
    pivot.add(arm);
    group.add(pivot);
    arms.push(pivot);
  }
  group.add(torso, head);
  group.traverse(function shadow(o) { if (o.isMesh) o.castShadow = true; });
  return { group, legs, arms, materials: [shirt, trouser, skinMat] };
}
