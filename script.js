(() => {
'use strict';

/* ========== 設定 ========== */
const MAX_E = 500, MAX_B = 160, MAX_G = 300;
const CS = 1.6;                       // 空間ハッシュのセルサイズ
const TYPES = [
  { sp: 2.2, hp: 3,  sz: 1.0, col: 0xff5a4f, xp: 1 },  // 通常
  { sp: 3.6, hp: 2,  sz: 0.7, col: 0xff3d9a, xp: 1 },  // 高速
  { sp: 1.5, hp: 14, sz: 1.6, col: 0xb45cff, xp: 5 },  // 大型
];
const UPGRADES = [
  { n: '連射',           d: '発射間隔 -15%',            f: p => { p.interval = Math.max(0.12, p.interval * 0.85); } },
  { n: '威力アップ',     d: 'ダメージ +40%',            f: p => { p.dmg *= 1.4; } },
  { n: 'マルチショット', d: '弾が1発増える',            f: p => { p.shots++; } },
  { n: '貫通',           d: '弾が敵を1体多く貫く',      f: p => { p.pierce++; } },
  { n: 'ダッシュ',       d: '移動速度 +12%',            f: p => { p.speed *= 1.12; } },
  { n: 'タフネス',       d: '最大HP +25 と全回復',      f: p => { p.max += 25; p.hp = p.max; } },
  { n: 'マグネット',     d: '経験値の吸引範囲 +50%',    f: p => { p.magnet *= 1.5; } },
  { n: '応急手当',       d: 'HPを50%回復',              f: p => { p.hp = Math.min(p.max, p.hp + p.max * 0.5); } },
];
const WEAPONS = [
  { key: 'blade', n: '回転刃',           first: '周囲を回る刃が、近づく敵を切り裂く',     up: '刃が1枚増え、回転範囲が広がる' },
  { key: 'blast', n: 'ショックウェーブ', first: '一定間隔で衝撃波が敵を吹き飛ばす',       up: '範囲が広がり、発動間隔が短くなる' },
  { key: 'bolt',  n: '落雷',             first: '敵にランダムで雷を落とす',               up: '落雷の数が増え、間隔が短くなる' },
];
const MAX_WLV = 5;
function choices() {
  const pool = UPGRADES.map(u => ({ n: u.n, d: u.d, f: () => u.f(P) }));
  WEAPONS.forEach(w => {
    const lv = W[w.key];
    if (lv >= MAX_WLV) return;
    pool.push({ n: lv ? `${w.n} Lv${lv + 1}` : `${w.n}(新武器)`, d: lv ? w.up : w.first, f: () => { W[w.key]++; }, weapon: true });
  });
  const picks = pool.slice().sort(() => Math.random() - 0.5).slice(0, 3);
  const weapons = pool.filter(o => o.weapon);
  if (level <= 5 && weapons.length && !picks.some(o => o.weapon)) picks[2] = weapons[Math.floor(Math.random() * weapons.length)];
  return picks;
}

/* ========== サウンド(Web Audio API で生成。音声ファイルは不要) ========== */
const SFX = (() => {
  let ac = null, master = null, muted = false, bgmTimer = null, step = 0, noiseBuf = null;
  try { muted = localStorage.getItem('nightswarm-mute') === '1'; } catch (e) {}
  const last = {};
  function init() {
    if (!ac) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume();
  }
  // 同じ音が一度に鳴りすぎないよう間隔を制限する
  function ok(name, gap) {
    if (!ac || muted) return false;
    const n = ac.currentTime;
    if (last[name] && n - last[name] < gap) return false;
    last[name] = n;
    return true;
  }
  function tone(f0, f1, dur, type, vol, when = 0) {
    const t0 = ac.currentTime + when, o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  function noise(dur, vol, freq) {
    if (!noiseBuf) {
      noiseBuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.5), ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t0 = ac.currentTime, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; f.type = 'lowpass'; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.min(dur, 0.45));
    s.connect(f); f.connect(g); g.connect(master);
    s.start(t0); s.stop(t0 + Math.min(dur, 0.45));
  }
  // BGM: 低音のループ(コード進行つき)
  const roots = [55, 65.41, 49, 58.27], ratios = [1, 1, 1.5, 1, 1.2, 1, 1.5, 2];
  function bgmStart() {
    if (bgmTimer || !ac) return;
    step = 0;
    bgmTimer = setInterval(() => {
      if (muted || !ac) return;
      const f = roots[Math.floor(step / 8) % 4] * ratios[step % 8];
      tone(f, f, 0.26, 'triangle', 0.09);
      if (step % 2 === 1) tone(f * 4, f * 4, 0.1, 'sine', 0.025);
      step++;
    }, 240);
  }
  function bgmStop() { clearInterval(bgmTimer); bgmTimer = null; }
  return {
    init, bgmStart, bgmStop,
    isMuted: () => muted,
    setMuted(v) {
      muted = v;
      if (master) master.gain.value = v ? 0 : 1;
      try { localStorage.setItem('nightswarm-mute', v ? '1' : '0'); } catch (e) {}
    },
    shoot()   { if (ok('shoot', 0.05)) tone(620, 300, 0.06, 'square', 0.02); },
    kill()    { if (ok('kill', 0.03)) { noise(0.08, 0.06, 1800); tone(300, 120, 0.08, 'triangle', 0.05); } },
    gem()     { if (ok('gem', 0.04)) tone(900 + Math.random() * 300, 1500, 0.07, 'sine', 0.045); },
    hurt()    { if (ok('hurt', 0.1)) { tone(220, 60, 0.2, 'sawtooth', 0.12); noise(0.12, 0.1, 900); } },
    blast()   { if (ok('blast', 0.2)) { noise(0.35, 0.14, 600); tone(140, 40, 0.35, 'sine', 0.2); } },
    bolt()    { if (ok('bolt', 0.08)) { noise(0.18, 0.1, 4000); tone(1400, 180, 0.15, 'sawtooth', 0.05); } },
    pick()    { if (ok('pick', 0.1)) tone(660, 990, 0.1, 'sine', 0.08); },
    levelup() { if (ok('lv', 0.3)) [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.18, 'triangle', 0.08, i * 0.08)); },
    over()    { if (ok('over', 0.5)) [392, 330, 262, 196].forEach((f, i) => tone(f, f * 0.95, 0.25, 'sawtooth', 0.07, i * 0.18)); },
  };
})();

/* ========== Three.js 初期化 ========== */
const $ = id => document.getElementById(id);
const cv = $('game');
const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x123230);
scene.fog = new THREE.Fog(0x123230, 24, 55);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200);
scene.add(new THREE.HemisphereLight(0xd0f0ea, 0x1a3a36, 0.9));
const sun = new THREE.DirectionalLight(0xffe2b0, 0.8);
sun.position.set(5, 12, 4);
scene.add(sun);

const grid = new THREE.GridHelper(200, 100, 0x3a7a70, 0x265850);
scene.add(grid);

// プレイヤー
const playerMat = new THREE.MeshLambertMaterial({ color: 0xffc857 });
const player = new THREE.Group();
const body = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.55, 1, 12), playerMat);
body.position.y = 0.5;
const head = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 10), playerMat);
head.position.y = 1.2;
const nose = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.4, 8), new THREE.MeshLambertMaterial({ color: 0xffffff }));
nose.rotation.x = Math.PI / 2; nose.position.set(0, 1.2, 0.5);
player.add(body, head, nose);
scene.add(player);

// インスタンス描画(敵・弾・経験値)
function makeInstanced(geo, mat, max) {
  const m = new THREE.InstancedMesh(geo, mat, max);
  m.count = 0; m.frustumCulled = false;
  scene.add(m);
  return m;
}
const enemyMesh = makeInstanced(new THREE.BoxGeometry(0.9, 0.9, 0.9), new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX_E);
enemyMesh.setColorAt(0, new THREE.Color(0xffffff));
const bulletMesh = makeInstanced(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff2a8 }), MAX_B);
const gemMesh = makeInstanced(new THREE.OctahedronGeometry(0.22), new THREE.MeshBasicMaterial({ color: 0x5ab8ff }), MAX_G);
// 回転刃
const bladeMesh = makeInstanced(new THREE.BoxGeometry(0.22, 0.22, 1.0), new THREE.MeshBasicMaterial({ color: 0xd8f4ff }), 8);
// ショックウェーブのリング
const ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
ring.rotation.x = -Math.PI / 2; ring.position.y = 0.1; ring.visible = false;
scene.add(ring);
// 落雷
const bolts = [];
for (let i = 0; i < 6; i++) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 14, 6), new THREE.MeshBasicMaterial({ color: 0xfff7a0, transparent: true, opacity: 0.9 }));
  m.visible = false; m.userData.life = 0;
  scene.add(m); bolts.push(m);
}
const typeColors = TYPES.map(t => new THREE.Color(t.col));
const white = new THREE.Color(0xffffff);
const dummy = new THREE.Object3D();

// パーティクル(撃破・被弾・落雷の火花)
const MAX_P = 400;
const partMesh = makeInstanced(new THREE.BoxGeometry(0.16, 0.16, 0.16), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAX_P);
partMesh.setColorAt(0, white);
const ppx = new Float32Array(MAX_P), ppy = new Float32Array(MAX_P), ppz = new Float32Array(MAX_P);
const pvx = new Float32Array(MAX_P), pvy = new Float32Array(MAX_P), pvz = new Float32Array(MAX_P);
const pl = new Float32Array(MAX_P), pcol = new Uint32Array(MAX_P);
let np = 0;
const tmpColor = new THREE.Color();
function burst(x, z, color, n) {
  for (let k = 0; k < n && np < MAX_P; k++) {
    const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 4, i = np++;
    ppx[i] = x; ppy[i] = 0.5; ppz[i] = z;
    pvx[i] = Math.cos(a) * sp; pvz[i] = Math.sin(a) * sp; pvy[i] = 3 + Math.random() * 3;
    pl[i] = 0.35 + Math.random() * 0.3; pcol[i] = color;
  }
}
function updateParticles(dt) {
  for (let i = np - 1; i >= 0; i--) {
    pl[i] -= dt;
    if (pl[i] <= 0) {
      const l = --np;
      ppx[i] = ppx[l]; ppy[i] = ppy[l]; ppz[i] = ppz[l];
      pvx[i] = pvx[l]; pvy[i] = pvy[l]; pvz[i] = pvz[l]; pl[i] = pl[l]; pcol[i] = pcol[l];
      continue;
    }
    pvy[i] -= 14 * dt;
    ppx[i] += pvx[i] * dt; ppz[i] += pvz[i] * dt;
    ppy[i] = Math.max(0.05, ppy[i] + pvy[i] * dt);
  }
}

/* ========== ゲーム状態 ========== */
let state = 'title';
let t = 0, kills = 0, level = 1, xp = 0, need = 5, pending = 0, clock = 0;
const P = {};

// 敵 (Structure of Arrays)
const ex = new Float32Array(MAX_E), ez = new Float32Array(MAX_E), ehp = new Float32Array(MAX_E);
const ef = new Float32Array(MAX_E), etype = new Uint8Array(MAX_E), eid = new Int32Array(MAX_E);
let ne = 0, idCounter = 1;
// 弾
const bx = new Float32Array(MAX_B), bz = new Float32Array(MAX_B), bvx = new Float32Array(MAX_B), bvz = new Float32Array(MAX_B);
const bl = new Float32Array(MAX_B), bp = new Int8Array(MAX_B), bh = new Int32Array(MAX_B);
let nb = 0;
// 経験値
const gx = new Float32Array(MAX_G), gz = new Float32Array(MAX_G), gv = new Float32Array(MAX_G);
let ng = 0, spawnAcc = 0;
const ehit = new Float32Array(MAX_E);              // 回転刃の再ヒット待ち時間
const W = { blade: 0, blast: 0, bolt: 0 };         // 武器レベル
let ringT = 0, ringR = 0, bladeAng = 0, shake = 0, flashT = 0;

// 空間ハッシュ
const HS = 1024, head_ = new Int32Array(HS), nxt = new Int32Array(MAX_E);
const hk = (cx, cz) => ((cx * 73856093) ^ (cz * 19349663)) & (HS - 1);
function buildHash() {
  head_.fill(-1);
  for (let i = 0; i < ne; i++) {
    const k = hk(Math.floor(ex[i] / CS), Math.floor(ez[i] / CS));
    nxt[i] = head_[k]; head_[k] = i;
  }
}

function snapCamera() {
  const k = camera.aspect < 1 ? 1.5 : 1;
  camera.position.set(P.x, 16 * k, P.z + 11 * k);
  camera.lookAt(P.x, 0, P.z);
}
const camTarget = new THREE.Vector3();

function resetGame() {
  Object.assign(P, { x: 0, z: 0, hp: 100, max: 100, speed: 5, inv: 0, cd: 0.3, interval: 0.45, dmg: 1.5, shots: 1, pierce: 1, magnet: 3, face: 0, blastCd: 2, boltCd: 1 });
  t = 0; kills = 0; level = 1; xp = 0; need = 4; pending = 0;
  W.blade = W.blast = W.bolt = 0; ringT = 0; bladeAng = 0;
  ring.visible = false; bolts.forEach(b => { b.visible = false; b.userData.life = 0; });
  snapCamera();
  ne = nb = ng = 0; spawnAcc = 0;
  np = 0; shake = 0; flashT = 0;
  $('flash').style.opacity = 0;
}

/* ========== 入力 ========== */
const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; });
addEventListener('keyup', e => { keys[e.code] = false; });
const clearKeys = () => { for (const k in keys) keys[k] = false; };
addEventListener('blur', clearKeys);
let joy = null;
const stick = $('stick'), knob = $('knob');
cv.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return;
  joy = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 };
  stick.style.left = e.clientX + 'px'; stick.style.top = e.clientY + 'px';
  knob.style.transform = 'none'; stick.hidden = false;
});
cv.addEventListener('pointermove', e => {
  if (!joy || e.pointerId !== joy.id) return;
  const dx = e.clientX - joy.ox, dy = e.clientY - joy.oy, len = Math.hypot(dx, dy) || 1, r = 50;
  const k = Math.min(len, r) / r;
  joy.x = dx / len * k; joy.y = dy / len * k;
  knob.style.transform = `translate(${joy.x * r}px, ${joy.y * r}px)`;
});
const endJoy = e => { if (joy && e.pointerId === joy.id) { joy = null; stick.hidden = true; } };
cv.addEventListener('pointerup', endJoy);
cv.addEventListener('pointercancel', endJoy);

/* ========== ゲームロジック ========== */
function spawnEnemy() {
  if (ne >= MAX_E) return;
  const a = Math.random() * Math.PI * 2, r = 22 + Math.random() * 4, i = ne++;
  const rnd = Math.random();
  const ty = (t > 60 && rnd < 0.12) ? 2 : (t > 20 && rnd < 0.4) ? 1 : 0;
  ex[i] = P.x + Math.cos(a) * r; ez[i] = P.z + Math.sin(a) * r;
  ehp[i] = TYPES[ty].hp * (1 + t / 120); ef[i] = 0; ehit[i] = 0; etype[i] = ty; eid[i] = idCounter++;
}

function killEnemy(i) {
  burst(ex[i], ez[i], TYPES[etype[i]].col, etype[i] === 2 ? 16 : 7);
  SFX.kill();
  if (ng < MAX_G) { gx[ng] = ex[i]; gz[ng] = ez[i]; gv[ng] = TYPES[etype[i]].xp; ng++; }
  else xp += TYPES[etype[i]].xp;
  const l = --ne;
  ex[i] = ex[l]; ez[i] = ez[l]; ehp[i] = ehp[l]; ef[i] = ef[l]; etype[i] = etype[l]; eid[i] = eid[l]; ehit[i] = ehit[l];
  kills++;
}

function fire() {
  let best = -1, bd = 18 * 18;
  for (let i = 0; i < ne; i++) {
    const dx = ex[i] - P.x, dz = ez[i] - P.z, d = dx * dx + dz * dz;
    if (d < bd) { bd = d; best = i; }
  }
  if (best < 0) return false;
  const base = Math.atan2(ez[best] - P.z, ex[best] - P.x);
  P.face = base;
  SFX.shoot();
  for (let s = 0; s < P.shots && nb < MAX_B; s++) {
    const a = base + (s - (P.shots - 1) / 2) * 0.16, i = nb++;
    bx[i] = P.x; bz[i] = P.z; bvx[i] = Math.cos(a) * 18; bvz[i] = Math.sin(a) * 18;
    bl[i] = 1.1; bp[i] = P.pierce; bh[i] = 0;
  }
  return true;
}

function hurt(i, dmg) { ehp[i] -= dmg; ef[i] = 0.08; }

function updateWeapons(dt) {
  // 回転刃: 周囲を回って接触した敵にダメージ(同じ敵には0.35秒おき)
  if (W.blade > 0) {
    bladeAng += dt * 3.2;
    const n = W.blade + 1, r = 2.4 + W.blade * 0.12;
    for (let k = 0; k < n; k++) {
      const a = bladeAng + k * Math.PI * 2 / n;
      const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
      const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
      for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
        for (let j = head_[hk(cx + da, cz + db)]; j !== -1; j = nxt[j]) {
          if (ehit[j] > 0 || ehp[j] <= 0) continue;
          const rr = 0.6 + 0.5 * TYPES[etype[j]].sz, dx = x - ex[j], dz = z - ez[j];
          if (dx * dx + dz * dz < rr * rr) { hurt(j, 1.2 * P.dmg); ehit[j] = 0.35; }
        }
      }
    }
  }
  // ショックウェーブ: 一定間隔で周囲の敵にダメージと押し戻し
  if (W.blast > 0) {
    P.blastCd -= dt;
    if (P.blastCd <= 0) {
      P.blastCd = 3.4 - W.blast * 0.35;
      ringR = 3.5 + W.blast * 0.6; ringT = 0.35;
      shake = Math.max(shake, 0.25); SFX.blast();
      const dmg = (2 + W.blast * 0.6) * P.dmg;
      for (let i = 0; i < ne; i++) {
        const dx = ex[i] - P.x, dz = ez[i] - P.z, d = Math.hypot(dx, dz);
        if (d < ringR + 0.4 * TYPES[etype[i]].sz) {
          hurt(i, dmg);
          const s = 1.5 / (d || 1); ex[i] += dx * s; ez[i] += dz * s;
        }
      }
    }
  }
  if (ringT > 0) ringT = Math.max(0, ringT - dt);
  // 落雷: 近くの敵をランダムに選んで範囲ダメージ
  if (W.bolt > 0) {
    P.boltCd -= dt;
    if (P.boltCd <= 0 && ne > 0) {
      P.boltCd = 2.4 - W.bolt * 0.25;
      const strikes = 1 + Math.ceil(W.bolt / 2), dmg = 4 * P.dmg;
      for (let s = 0; s < strikes; s++) {
        let tgt = -1;
        for (let tries = 0; tries < 10; tries++) {
          const j = Math.floor(Math.random() * ne);
          if (ehp[j] > 0 && Math.hypot(ex[j] - P.x, ez[j] - P.z) < 14) { tgt = j; break; }
        }
        if (tgt < 0) continue;
        const tx = ex[tgt], tz = ez[tgt];
        burst(tx, tz, 0xfff7a0, 8); SFX.bolt();
        for (let i = 0; i < ne; i++) {
          const dx = ex[i] - tx, dz = ez[i] - tz;
          if (dx * dx + dz * dz < 2.6) hurt(i, dmg);
        }
        const b = bolts.find(m => m.userData.life <= 0);
        if (b) { b.position.set(tx, 7, tz); b.userData.life = 0.18; b.visible = true; }
      }
    }
  }
  bolts.forEach(b => { if (b.userData.life > 0) { b.userData.life -= dt; if (b.userData.life <= 0) b.visible = false; } });
}

function update(dt) {
  t += dt;
  shake = Math.max(0, shake - dt * 1.2); flashT = Math.max(0, flashT - dt);
  updateParticles(dt);

  // 移動
  let ix = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  let iz = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0);
  if (joy) { ix += joy.x; iz += joy.y; }
  const il = Math.hypot(ix, iz);
  if (il > 1) { ix /= il; iz /= il; }
  P.x += ix * P.speed * dt; P.z += iz * P.speed * dt;
  P.inv = Math.max(0, P.inv - dt);

  // 敵の出現
  spawnAcc += dt * (1.0 + t * 0.05);
  while (spawnAcc >= 1) { spawnAcc--; spawnEnemy(); }

  // 敵の移動(追跡 + 分離)
  buildHash();
  const spMul = 1 + Math.min(0.5, t / 600);   // 時間とともに敵が速くなる(最大1.5倍)
  for (let i = 0; i < ne; i++) {
    const ty = TYPES[etype[i]];
    let dx = P.x - ex[i], dz = P.z - ez[i];
    const d = Math.hypot(dx, dz) || 1;
    let vx = dx / d * ty.sp * spMul, vz = dz / d * ty.sp * spMul;
    const cx = Math.floor(ex[i] / CS), cz = Math.floor(ez[i] / CS), minD = 0.8 * ty.sz;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (let j = head_[hk(cx + a, cz + b)]; j !== -1; j = nxt[j]) {
        if (j === i) continue;
        const sx = ex[i] - ex[j], sz = ez[i] - ez[j], d2 = sx * sx + sz * sz;
        if (d2 < minD * minD && d2 > 1e-4) {
          const dd = Math.sqrt(d2), push = (minD - dd) / minD * 3;
          vx += sx / dd * push; vz += sz / dd * push;
        }
      }
    }
    ex[i] += vx * dt; ez[i] += vz * dt;
    ef[i] = Math.max(0, ef[i] - dt);
    ehit[i] = Math.max(0, ehit[i] - dt);

    // プレイヤーへの接触ダメージ
    const px = P.x - ex[i], pz = P.z - ez[i], rr = 0.5 + 0.45 * ty.sz;
    if (P.inv <= 0 && px * px + pz * pz < rr * rr) { P.hp -= 8; P.inv = 0.7;
      shake = 0.5; flashT = 0.3; SFX.hurt(); burst(P.x, P.z, 0xff5a4f, 10); }
  }

  // 自動攻撃
  P.cd -= dt;
  if (P.cd <= 0 && fire()) P.cd = P.interval;

  // 弾の移動と当たり判定
  buildHash();
  for (let i = nb - 1; i >= 0; i--) {
    bx[i] += bvx[i] * dt; bz[i] += bvz[i] * dt; bl[i] -= dt;
    let dead = bl[i] <= 0;
    if (!dead) {
      const cx = Math.floor(bx[i] / CS), cz = Math.floor(bz[i] / CS);
      outer:
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        for (let j = head_[hk(cx + a, cz + b)]; j !== -1; j = nxt[j]) {
          if (ehp[j] <= 0 || eid[j] === bh[i]) continue;
          const r = 0.3 + 0.5 * TYPES[etype[j]].sz, dx = bx[i] - ex[j], dz = bz[i] - ez[j];
          if (dx * dx + dz * dz < r * r) {
            ehp[j] -= P.dmg; ef[j] = 0.08; bh[i] = eid[j];
            if (--bp[i] <= 0) { dead = true; break outer; }
          }
        }
      }
    }
    if (dead) {
      const l = --nb;
      bx[i] = bx[l]; bz[i] = bz[l]; bvx[i] = bvx[l]; bvz[i] = bvz[l]; bl[i] = bl[l]; bp[i] = bp[l]; bh[i] = bh[l];
    }
  }
  updateWeapons(dt);
  for (let i = ne - 1; i >= 0; i--) if (ehp[i] <= 0) killEnemy(i);

  // 経験値の回収
  for (let i = ng - 1; i >= 0; i--) {
    const dx = P.x - gx[i], dz = P.z - gz[i], d = Math.hypot(dx, dz);
    if (d < P.magnet) { const s = 12 * dt / (d || 1); gx[i] += dx * s; gz[i] += dz * s; }
    if (d < 0.6) {
      xp += gv[i];
      SFX.gem(); burst(gx[i], gz[i], 0x5ab8ff, 3);
      const l = --ng; gx[i] = gx[l]; gz[i] = gz[l]; gv[i] = gv[l];
    }
  }
  while (xp >= need) { xp -= need; level++; need = Math.round(need * 1.18 + 1); pending++; }

  if (P.hp <= 0) return gameOver();
  if (pending > 0) showLevelUp();
}

/* ========== 描画 ========== */
function render(dt) {
  clock += dt;
  player.position.set(P.x, 0, P.z);
  player.rotation.y = Math.PI / 2 - P.face;
  playerMat.color.setHex(P.inv > 0 && Math.floor(clock * 20) % 2 ? 0xff6b5e : 0xffc857);

  grid.position.set(Math.round(P.x / 2) * 2, 0, Math.round(P.z / 2) * 2);
  const k = camera.aspect < 1 ? 1.5 : 1;
  camTarget.set(P.x, 16 * k, P.z + 11 * k);
  camera.position.lerp(camTarget, 0.12);
  const sx = (Math.random() - 0.5) * shake, sz = (Math.random() - 0.5) * shake;
  camera.position.x += sx; camera.position.z += sz;
  camera.lookAt(P.x, 0, P.z);

  for (let i = 0; i < ne; i++) {
    const ty = TYPES[etype[i]];
    dummy.position.set(ex[i], 0.45 * ty.sz, ez[i]);
    dummy.rotation.set(0, Math.atan2(P.x - ex[i], P.z - ez[i]), 0);
    dummy.scale.setScalar(ty.sz);
    dummy.updateMatrix();
    enemyMesh.setMatrixAt(i, dummy.matrix);
    enemyMesh.setColorAt(i, ef[i] > 0 ? white : typeColors[etype[i]]);
  }
  enemyMesh.count = ne;
  enemyMesh.instanceMatrix.needsUpdate = true;
  if (enemyMesh.instanceColor) enemyMesh.instanceColor.needsUpdate = true;

  dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1);
  for (let i = 0; i < nb; i++) {
    dummy.position.set(bx[i], 0.7, bz[i]); dummy.updateMatrix(); bulletMesh.setMatrixAt(i, dummy.matrix);
  }
  bulletMesh.count = nb; bulletMesh.instanceMatrix.needsUpdate = true;

  for (let i = 0; i < ng; i++) {
    dummy.position.set(gx[i], 0.4 + Math.sin(clock * 4 + i) * 0.1, gz[i]);
    dummy.rotation.y = clock * 2; dummy.updateMatrix(); gemMesh.setMatrixAt(i, dummy.matrix);
  }
  gemMesh.count = ng; gemMesh.instanceMatrix.needsUpdate = true;

  // パーティクル
  dummy.rotation.set(0, 0, 0);
  for (let i = 0; i < np; i++) {
    dummy.position.set(ppx[i], ppy[i], ppz[i]);
    dummy.scale.setScalar(Math.min(1, pl[i] * 3));
    dummy.updateMatrix(); partMesh.setMatrixAt(i, dummy.matrix);
    tmpColor.setHex(pcol[i]); partMesh.setColorAt(i, tmpColor);
  }
  partMesh.count = np; partMesh.instanceMatrix.needsUpdate = true;
  if (partMesh.instanceColor) partMesh.instanceColor.needsUpdate = true;

  // 回転刃
  const nBlade = W.blade ? W.blade + 1 : 0, br = 2.4 + W.blade * 0.12;
  dummy.scale.setScalar(1);
  for (let k = 0; k < nBlade; k++) {
    const a = bladeAng + k * Math.PI * 2 / nBlade;
    dummy.position.set(P.x + Math.cos(a) * br, 0.6, P.z + Math.sin(a) * br);
    dummy.rotation.set(0, -a, 0); dummy.updateMatrix(); bladeMesh.setMatrixAt(k, dummy.matrix);
  }
  bladeMesh.count = nBlade; bladeMesh.instanceMatrix.needsUpdate = true;
  // ショックウェーブ
  ring.visible = ringT > 0;
  if (ring.visible) {
    const p = 1 - ringT / 0.35;
    ring.position.x = P.x; ring.position.z = P.z;
    ring.scale.setScalar(Math.max(0.01, ringR * p));
    ring.material.opacity = 0.8 * (1 - p);
  }

  renderer.render(scene, camera);
  camera.position.x -= sx; camera.position.z -= sz;
}

/* ========== UI ========== */
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function updateHud() {
  $('hpFill').style.transform = `scaleX(${Math.max(0, P.hp / P.max)})`;
  $('xpFill').style.transform = `scaleX(${Math.min(1, xp / need)})`;
  $('timeTxt').textContent = fmt(t);
  $('lvTxt').textContent = level;
  $('killTxt').textContent = kills;
  $('flash').style.opacity = flashT > 0 ? flashT / 0.3 : 0;
  $('weaponTxt').textContent = WEAPONS.filter(w => W[w.key]).map(w => `${w.n} Lv${W[w.key]}`).join(' / ');
}

function showLevelUp() {
  state = 'levelup';
  SFX.levelup();
  pending--;
  const picks = choices();
  const box = $('cards');
  box.innerHTML = '';
  picks.forEach(u => {
    const b = document.createElement('button');
    b.innerHTML = `<b>${u.n}</b><span>${u.d}</span>`;
    b.onclick = () => {
      u.f();
      SFX.pick();
      P.inv = Math.max(P.inv, 0.8);
      $('levelup').hidden = true;
      if (pending > 0) showLevelUp(); else state = 'play';
    };
    box.appendChild(b);
  });
  $('levelup').hidden = false;
  box.firstChild.focus();
}

function gameOver() {
  state = 'over';
  SFX.bgmStop(); SFX.over();
  let best = 0;
  try { best = Number(localStorage.getItem('nightswarm-best')) || 0; } catch (e) {}
  const isNew = t > best;
  if (isNew) { best = t; try { localStorage.setItem('nightswarm-best', String(t)); } catch (e) {} }
  $('rTime').textContent = fmt(t);
  $('rKills').textContent = kills;
  $('rLv').textContent = level;
  $('rBest').textContent = fmt(best) + (isNew ? '(更新!)' : '');
  $('over').hidden = false;
  $('retryBtn').focus();
}

function startGame() {
  resetGame();
  SFX.init(); SFX.bgmStart();
  ['title', 'over', 'levelup', 'pause'].forEach(id => { $(id).hidden = true; });
  $('hud').hidden = false;
  state = 'play';
}
$('startBtn').onclick = startGame;
$('retryBtn').onclick = startGame;

// 一時停止・タイトルへ戻る
function openMenu() {
  if (state !== 'play') return;
  state = 'pause'; joy = null; stick.hidden = true; clearKeys(); SFX.bgmStop(); shake = 0;
  $('pause').hidden = false; $('resumeBtn').focus();
}
function resume() {
  if (state !== 'pause') return;
  $('pause').hidden = true; state = 'play'; SFX.bgmStart();
  P.inv = Math.max(P.inv, 0.5);
}
function goHome() {
  SFX.bgmStop(); resetGame(); state = 'title'; joy = null; stick.hidden = true;
  ['pause', 'over', 'levelup', 'hud'].forEach(id => { $(id).hidden = true; });
  $('title').hidden = false; $('startBtn').focus();
}
const syncMute = () => {
  $('muteBtn').textContent = SFX.isMuted() ? '🔇' : '🔊';
  $('muteBtn').setAttribute('aria-label', SFX.isMuted() ? '音をオンにする' : '音をオフにする');
};
$('muteBtn').onclick = () => { SFX.init(); SFX.setMuted(!SFX.isMuted()); syncMute(); };
syncMute();
$('menuBtn').onclick = openMenu;
$('resumeBtn').onclick = resume;
$('homeBtn').onclick = goHome;
$('homeBtn2').onclick = goHome;
addEventListener('keydown', e => {
  if (e.code === 'Escape' || e.code === 'KeyP') { if (state === 'play') openMenu(); else resume(); }
  if (state === 'levelup') {
    const b = $('cards').children[['Digit1', 'Digit2', 'Digit3'].indexOf(e.code)];
    if (b) b.click();
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) openMenu(); });

/* ========== メインループ ========== */
function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
resetGame();

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (state === 'play') update(dt);
  else if (state === 'over') updateParticles(dt);
  render(state === 'play' ? dt : 0);
  if (state === 'play') updateHud();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
})();
