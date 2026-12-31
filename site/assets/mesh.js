// Hero scene: machines (hubs) with their agents, linked into a mesh; packets travel the links.
import * as THREE from "three";

const COLORS = {
  cyan: new THREE.Color(0x22d3ee),
  blue: new THREE.Color(0x60a5fa),
  violet: new THREE.Color(0xa78bfa),
  green: new THREE.Color(0x34d399),
  amber: new THREE.Color(0xfbbf24),
  pink: new THREE.Color(0xf472b6),
};

function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// ---------- shaders ----------
const glowVert = /* glsl */ `
attribute vec3 iPos; attribute vec3 iColor; attribute float iSize; attribute float iAlpha;
varying vec2 vUv; varying vec3 vColor; varying float vAlpha;
void main() {
  vUv = uv; vColor = iColor; vAlpha = iAlpha;
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  mv.xy += position.xy * iSize;
  gl_Position = projectionMatrix * mv;
}`;
const glowFrag = /* glsl */ `
varying vec2 vUv; varying vec3 vColor; varying float vAlpha;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = smoothstep(0.2, 0.0, d);
  float glow = exp(-d * d * 6.0) * smoothstep(1.0, 0.7, d);
  float a = (glow * 0.7 + core) * vAlpha;
  vec3 col = mix(vColor, vec3(1.0), core * 0.8);
  gl_FragColor = vec4(col * a, a);
}`;
const linkVert = /* glsl */ `
attribute vec3 aColA; attribute vec3 aColB; attribute vec3 aParams;
varying float vT; varying vec3 vCol; varying vec3 vParams; varying float vFog;
void main() {
  vT = uv.x; vCol = mix(aColA, aColB, uv.x); vParams = aParams;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vFog = smoothstep(34.0, 13.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const linkFrag = /* glsl */ `
uniform float uTime;
varying float vT; varying vec3 vCol; varying vec3 vParams; varying float vFog;
void main() {
  // vParams: x = base alpha, y = dash frequency, z = phase offset
  float s = fract(vT * vParams.y - uTime * 0.3 + vParams.z);
  float dash = pow(smoothstep(0.0, 0.5, s) * smoothstep(1.0, 0.5, s), 5.0);
  float ends = smoothstep(0.0, 0.07, vT) * smoothstep(1.0, 0.93, vT);
  float a = (vParams.x + dash * 0.55) * ends * vFog;
  gl_FragColor = vec4(vCol * a, a);
}`;
const dustVert = /* glsl */ `
attribute float aSeed;
uniform float uTime; uniform float uScale;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vA = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.6 + aSeed) + aSeed * 40.0));
  gl_PointSize = clamp((0.05 + aSeed * 0.07) * uScale / -mv.z, 1.0, 6.0);
  gl_Position = projectionMatrix * mv;
}`;
const dustFrag = /* glsl */ `
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d) * vA * 0.55;
  gl_FragColor = vec4(vec3(0.72, 0.85, 1.0) * a, a);
}`;

/**
 * @param {{canvas: HTMLCanvasElement, stage: HTMLElement, hero: HTMLElement, avoid: HTMLElement[],
 *          labels: Record<string, HTMLElement>, reduced: boolean, mobile: boolean, onReady: () => void}} o
 */
export function startMesh({ canvas, stage, hero, avoid, labels, reduced, mobile, onReady }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  let dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2);
  renderer.setPixelRatio(dpr);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
  const world = new THREE.Group();
  const mesh = new THREE.Group();
  world.add(mesh);
  scene.add(world);
  const uTime = { value: 0 };
  const uScale = { value: 600 };
  const rand = rng(7);

  // ---------- nodes ----------
  const hubs = [
    { key: "laptop", pos: [-3.6, 1.7, 0.8], color: COLORS.cyan, size: 1.25 },
    { key: "workstation", pos: [3.4, 2.3, -1.2], color: COLORS.violet, size: 1.35 },
    { key: "server", pos: [2.9, -2.2, 1.0], color: COLORS.blue, size: 1.3 },
    { key: null, pos: [-0.4, 0.2, -3.4], color: COLORS.green, size: 1.1 },
    { key: "phone", pos: [-2.7, -2.6, 2.0], color: COLORS.amber, size: 0.95, phone: true },
  ];
  const nodes = [];
  for (const h of hubs) {
    const n = { pos: new THREE.Vector3(...h.pos), color: h.color, size: h.size, pulse: 0, hub: true, key: h.key, phone: !!h.phone };
    h.node = n;
    nodes.push(n);
  }
  const agentsPer = mobile ? 2 : 4;
  const agentNodes = [];
  for (const h of hubs) {
    if (h.phone) continue;
    for (let i = 0; i < agentsPer; i++) {
      const dir = new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize();
      const n = {
        pos: h.node.pos.clone().addScaledVector(dir, 1.0 + rand() * 0.7),
        color: h.color.clone().lerp(new THREE.Color(0xffffff), 0.25),
        size: 0.42 + rand() * 0.12, pulse: 0, hub: false, parent: h.node,
      };
      nodes.push(n);
      agentNodes.push(n);
    }
  }

  // ---------- links ----------
  const links = [];
  const machines = hubs.filter((h) => !h.phone).map((h) => h.node);
  const phone = hubs.find((h) => h.phone).node;
  const addLink = (a, b, kind) => {
    const mid = a.pos.clone().add(b.pos).multiplyScalar(0.5);
    const len = a.pos.distanceTo(b.pos);
    const bulge = kind === "agent" ? 0.12 : 0.22;
    const out = mid.clone().add(new THREE.Vector3(0.2, 0.5, 0.8)).normalize();
    const ctrl = mid.addScaledVector(out, len * bulge);
    const curve = new THREE.QuadraticBezierCurve3(a.pos.clone(), ctrl, b.pos.clone());
    links.push({ a, b, kind, curve, len });
  };
  for (let i = 0; i < machines.length; i++) for (let j = i + 1; j < machines.length; j++) addLink(machines[i], machines[j], "machine");
  addLink(phone, hubs[0].node, "phone");
  addLink(phone, hubs[2].node, "phone");
  for (const n of agentNodes) addLink(n.parent, n, "agent");

  // Merge every link tube into one geometry (one draw call).
  {
    const pos = [], uv = [], colA = [], colB = [], params = [], index = [];
    let base = 0;
    for (const l of links) {
      const agent = l.kind === "agent";
      const tube = new THREE.TubeGeometry(l.curve, agent ? 12 : 64, agent ? 0.012 : 0.024, 5, false);
      const p = tube.attributes.position.array, u = tube.attributes.uv.array, idx = tube.index.array;
      const count = p.length / 3;
      const pa = [agent ? 0.18 : 0.22, agent ? 1.0 : Math.max(1, Math.round(l.len / 2.6)), rand()];
      for (let i = 0; i < count; i++) {
        pos.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
        uv.push(u[i * 2], u[i * 2 + 1]);
        colA.push(l.a.color.r, l.a.color.g, l.a.color.b);
        colB.push(l.b.color.r, l.b.color.g, l.b.color.b);
        params.push(pa[0], pa[1], pa[2]);
      }
      for (let i = 0; i < idx.length; i++) index.push(idx[i] + base);
      base += count;
      tube.dispose();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("aColA", new THREE.Float32BufferAttribute(colA, 3));
    g.setAttribute("aColB", new THREE.Float32BufferAttribute(colB, 3));
    g.setAttribute("aParams", new THREE.Float32BufferAttribute(params, 3));
    g.setIndex(index);
    const m = new THREE.ShaderMaterial({
      vertexShader: linkVert, fragmentShader: linkFrag, uniforms: { uTime },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
    });
    mesh.add(new THREE.Mesh(g, m));
  }

  // ---------- hub shells ----------
  const shells = [];
  for (const n of machines.concat(phone)) {
    const geo = n.phone
      ? new THREE.EdgesGeometry(new THREE.BoxGeometry(0.42, 0.78, 0.07))
      : new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.46 * n.size, 0));
    const mat = new THREE.LineBasicMaterial({ color: n.color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    const s = new THREE.LineSegments(geo, mat);
    s.position.copy(n.pos);
    s.rotation.set(rand() * 3, rand() * 3, 0);
    mesh.add(s);
    // Orbit ring.
    const ringPts = new THREE.EllipseCurve(0, 0, 0.78 * n.size, 0.78 * n.size).getPoints(64).map((p) => new THREE.Vector3(p.x, p.y, 0));
    const ring = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(ringPts),
      new THREE.LineBasicMaterial({ color: n.color, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    ring.position.copy(n.pos);
    ring.rotation.set(1.1 + rand() * 0.6, rand() * 0.8, 0);
    mesh.add(ring);
    shells.push({ s, ring, speed: 0.15 + rand() * 0.2 });
  }

  // ---------- glow sprites (instanced billboards) ----------
  const TRAIL = mobile ? 4 : 6;
  const packets = [];
  const machineLinks = links.filter((l) => l.kind !== "agent");
  const agentLinks = links.filter((l) => l.kind === "agent");
  const perLink = mobile ? 1 : 2;
  for (const l of machineLinks) {
    for (let k = 0; k < perLink; k++) {
      packets.push({ link: l, t: rand(), dir: k % 2 ? -1 : 1, speed: (1.7 + rand() * 1.1) / l.len, active: true, size: 0.34 });
    }
  }
  const agentPulseMax = mobile ? 4 : 10;
  for (let i = 0; i < agentPulseMax; i++) {
    packets.push({ link: agentLinks[i % agentLinks.length], t: 0, dir: 1, speed: 0, active: false, wait: rand() * 3, size: 0.22 });
  }

  const nodeCount = nodes.length + machines.length + 1; // halo per hub + core per node
  const capacity = nodeCount + packets.length * (TRAIL + 1);
  const glowGeo = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1);
  glowGeo.index = plane.index;
  glowGeo.setAttribute("position", plane.attributes.position);
  glowGeo.setAttribute("uv", plane.attributes.uv);
  const iPos = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const iColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const iSize = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
  const iAlpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
  for (const a of [iPos, iSize, iAlpha]) a.setUsage(THREE.DynamicDrawUsage);
  glowGeo.setAttribute("iPos", iPos);
  glowGeo.setAttribute("iColor", iColor);
  glowGeo.setAttribute("iSize", iSize);
  glowGeo.setAttribute("iAlpha", iAlpha);
  glowGeo.instanceCount = capacity;
  const glow = new THREE.Mesh(glowGeo, new THREE.ShaderMaterial({
    vertexShader: glowVert, fragmentShader: glowFrag,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
  }));
  glow.frustumCulled = false;
  glow.renderOrder = 2;
  mesh.add(glow);

  const setGlow = (i, p, c, size, alpha) => {
    iPos.array[i * 3] = p.x; iPos.array[i * 3 + 1] = p.y; iPos.array[i * 3 + 2] = p.z;
    iColor.array[i * 3] = c.r; iColor.array[i * 3 + 1] = c.g; iColor.array[i * 3 + 2] = c.b;
    iSize.array[i] = size; iAlpha.array[i] = alpha;
  };

  // ---------- dust ----------
  {
    const count = mobile ? 260 : 700;
    const p = new Float32Array(count * 3), seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const r = 9 + rand() * 26, th = rand() * Math.PI * 2, ph = Math.acos(rand() * 2 - 1);
      p[i * 3] = r * Math.sin(ph) * Math.cos(th);
      p[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th) * 0.6;
      p[i * 3 + 2] = r * Math.cos(ph) - 6;
      seed[i] = rand();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    const dust = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: dustVert, fragmentShader: dustFrag, uniforms: { uTime, uScale },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
    }));
    world.add(dust);
  }

  // ---------- simulation ----------
  const tmp = new THREE.Vector3();
  const white = new THREE.Color(1, 1, 1);
  const pktColor = new THREE.Color();

  function update(t, dt) {
    let gi = 0;
    // Node glows (halo for hubs, core for every node).
    for (const n of nodes) {
      n.pulse = Math.max(0, n.pulse - dt * 1.6);
      const breathe = 1 + Math.sin(t * 1.3 + n.pos.x * 2) * 0.06;
      if (n.hub) setGlow(gi++, n.pos, n.color, n.size * 3.4 * breathe * (1 + n.pulse * 0.35), 0.32 + n.pulse * 0.3);
      setGlow(gi++, n.pos, n.color, n.size * (n.hub ? 1.35 : 1) * (1 + n.pulse * 0.6), n.hub ? 1 : 0.85);
    }
    // Packets with trails.
    for (const p of packets) {
      if (!p.active) {
        p.wait -= dt;
        if (p.wait <= 0) {
          p.link = agentLinks[(Math.random() * agentLinks.length) | 0];
          p.dir = Math.random() < 0.5 ? 1 : -1;
          p.t = p.dir > 0 ? 0 : 1;
          p.speed = 1.1 / p.link.len;
          p.active = true;
        }
      } else {
        p.t += p.dir * p.speed * dt;
        if (p.t > 1 || p.t < 0) {
          (p.dir > 0 ? p.link.b : p.link.a).pulse = 1;
          if (p.link.kind === "agent") {
            p.active = false;
            p.wait = 0.4 + Math.random() * 2.4;
          } else {
            // Bounce back: a reply travels the same link.
            p.dir = -p.dir;
            p.t = p.t > 1 ? 1 : 0;
          }
        }
      }
      const l = p.link;
      const from = p.dir > 0 ? l.a.color : l.b.color;
      const to = p.dir > 0 ? l.b.color : l.a.color;
      const step = 0.022 * (5 / Math.max(l.len, 1.2));
      for (let k = 0; k <= TRAIL; k++) {
        const tt = p.t - p.dir * k * step;
        if (!p.active || tt < 0 || tt > 1) { iAlpha.array[gi] = 0; iSize.array[gi] = 0; gi++; continue; }
        l.curve.getPoint(tt, tmp);
        pktColor.copy(from).lerp(to, p.dir > 0 ? tt : 1 - tt);
        if (k === 0) pktColor.lerp(white, 0.35);
        const f = 1 - k / (TRAIL + 1);
        setGlow(gi++, tmp, pktColor, p.size * (0.45 + 0.55 * f), (k === 0 ? 1 : 0.55) * f);
      }
    }
    iPos.needsUpdate = iColor.needsUpdate = iSize.needsUpdate = iAlpha.needsUpdate = true;
    for (const s of shells) {
      s.s.rotation.y += dt * s.speed;
      s.s.rotation.x += dt * s.speed * 0.4;
      s.ring.rotation.z += dt * s.speed * 0.6;
    }
  }

  // ---------- layout / camera ----------
  let W = 1, H = 1, baseZ = 17, avoidRects = [], labelTick = 0;
  function layout() {
    const r = stage.getBoundingClientRect();
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    const a = camera.aspect;
    if (a >= 1.25) { baseZ = 17; mesh.scale.setScalar(0.92); world.position.set(4.8, 0.1, 0); }
    else if (a >= 0.85) { baseZ = 19; mesh.scale.setScalar(1); world.position.set(2.2, 1.6, 0); }
    else {
      // Portrait phone: the copy fills the lower half, so the mesh sits in the band above it.
      baseZ = Math.min(26, 8.6 / (0.768 * a));
      const visibleH = 2 * baseZ * Math.tan((camera.fov * Math.PI) / 360);
      mesh.scale.setScalar(0.85);
      world.position.set(0.3, visibleH * (0.5 - 175 / H), 0);
    }
    uScale.value = (H * dpr) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    measureAvoid();
  }
  // Labels must not sit on top of the hero copy: collect the copy's line boxes.
  const range = document.createRange();
  function measureAvoid() {
    const s = stage.getBoundingClientRect();
    avoidRects = [];
    for (const el of avoid) {
      range.selectNodeContents(el);
      for (const c of range.getClientRects()) {
        if (c.width > 0) avoidRects.push({ l: c.left - s.left - 10, t: c.top - s.top - 6, r: c.right - s.left + 10, b: c.bottom - s.top + 6 });
      }
    }
    for (const l of labelEls) l.w = l.el.offsetWidth;
  }

  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let scrollP = 0;
  if (!reduced) {
    window.addEventListener("pointermove", (e) => {
      pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
    }, { passive: true });
  }
  const readScroll = () => { scrollP = Math.min(1, Math.max(0, window.scrollY / Math.max(1, hero.offsetHeight))); };
  window.addEventListener("scroll", readScroll, { passive: true });
  readScroll();

  const labelEls = Object.entries(labels)
    .map(([key, el]) => ({ el, node: hubs.find((h) => h.key === key)?.node }))
    .filter((l) => l.node);
  const proj = new THREE.Vector3();
  function placeLabels() {
    if (mobile || !labelEls.length) return;
    // Re-measure now and then: the language switch changes label and copy widths.
    if (++labelTick % 45 === 0) measureAvoid();
    mesh.updateMatrixWorld();
    for (const { el, node, w } of labelEls) {
      proj.copy(node.pos).applyMatrix4(mesh.matrixWorld).project(camera);
      const x = (proj.x * 0.5 + 0.5) * W, y = (-proj.y * 0.5 + 0.5) * H;
      const lx = x + 20 * node.size, ly = y - 26 * node.size;
      const covered = avoidRects.some((a) => lx + w > a.l && lx < a.r && ly + 24 > a.t && ly < a.b);
      const visible = !covered && proj.z < 1 && x > 0 && lx + w < W - 8 && y > 70 && y < H - 30;
      el.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
      el.style.opacity = visible ? String(Math.max(0, 0.95 - scrollP * 1.6)) : "0";
    }
  }

  function frame(t, dt) {
    uTime.value = t;
    pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 2.5);
    pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 2.5);
    mesh.rotation.y = Math.sin(t * 0.08) * 0.32 + pointer.x * 0.22;
    mesh.rotation.x = Math.sin(t * 0.06) * 0.08 + pointer.y * 0.12 + scrollP * 0.35;
    camera.position.set(pointer.x * 0.6, -pointer.y * 0.4 + scrollP * 1.5, baseZ + scrollP * 6);
    camera.lookAt(0, 0, 0);
    update(t, dt);
    renderer.render(scene, camera);
    placeLabels();
  }

  // ---------- loop control ----------
  let raf = 0, last = 0, time = 3.5, heroVisible = true, frames = 0, slowAcc = 0;
  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    time += dt;
    frame(time, dt);
    // Adaptive resolution: drop the pixel ratio when frames are slow.
    frames++;
    slowAcc += dt;
    if (frames === 90) {
      if (slowAcc / frames > 0.024 && dpr > 1) {
        dpr = Math.max(1, dpr - 0.25);
        renderer.setPixelRatio(dpr);
        layout();
      }
      frames = 0; slowAcc = 0;
    }
  };
  const start = () => { if (!raf && !reduced) { last = performance.now(); raf = requestAnimationFrame(loop); } };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  const sync = () => (heroVisible && !document.hidden ? start() : stop());

  // Static frame for reduced motion: a settled scene with packets mid-flight.
  const renderStill = () => frame(time, 0);

  layout();
  if (reduced) {
    for (let i = 0; i < 60; i++) update(time + i / 30, 1 / 30);
    renderStill();
  } else {
    frame(time, 0.016);
  }
  onReady();

  new ResizeObserver(() => { layout(); if (reduced || !raf) renderStill(); }).observe(stage);
  new IntersectionObserver(([e]) => { heroVisible = e.isIntersecting; sync(); }).observe(hero);
  document.addEventListener("visibilitychange", sync);
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); stop(); hero.classList.remove("webgl-on"); });
  sync();
}
