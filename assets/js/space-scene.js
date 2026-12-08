// Pixelcore WebGL2 기반 인터랙티브 픽셀 아트 우주 배경
// - 다중 시차 별/성운/작은 달 레이어, 구면 노멀 자전 픽셀 지구, 궤도 인공위성
// - 인터랙티브 픽셀 우주복 우주인: 빈 공간 클릭/탭 시 제트팩 추진 비행 + 유성, 우주인 클릭/탭 시 공중제비
// - PC: 마우스 Parallax / 모바일: 터치·자이로(미지원 시 자동 부유), 세로 화면 하단 중앙 지구 배치

import {
  createRenderer,
  createLoop,
  bakeScene,
  zToByte,
  rampFrom,
  buildPalette,
  registerPalette,
  hexToLinear,
  makeRng,
  valueNoise,
} from '../../engine/pixelcore.js';

const SPACE_PALETTE_NAME = 'heungdev-space';

// 우주·지구·달·위성·우주인·제트팩 전용 픽셀 팔레트 (≤ 256색)
const R_SPACE = rampFrom([0x03060f, 0x0a1329, 0x1a2c54, 0x4b6ba8, 0xb8d4ff], 14);
const R_OCEAN = rampFrom([0x061a3a, 0x0e4480, 0x1d77b8, 0x56b9e8, 0xa8e7ff], 14);
const R_LAND = rampFrom([0x0d2b1c, 0x1e663d, 0x3fa35b, 0x86c76b, 0xd4e28c], 12);
const R_DESERT = rampFrom([0x3b2c1a, 0x8a6d43, 0xc7a76c, 0xe8d5a3], 8);
const R_CLOUD = rampFrom([0x3b4d6b, 0x8ca4c7, 0xd8e6f7, 0xffffff], 10);
const R_ATMO = rampFrom([0x0e3b7a, 0x2685e6, 0x6dd5ff, 0xdcf7ff], 10);
const R_METEOR = rampFrom([0x693714, 0xf59e0b, 0xfef08a, 0xffffff], 8);
const R_SAT = rampFrom([0x1f2937, 0x64748b, 0xcbd5e1, 0xf8fafc], 8);
const R_ACCENT = rampFrom([0x7f1d1d, 0xef4444, 0xfca5a5], 4);

const PALETTE = buildPalette({
  ramps: [R_SPACE, R_OCEAN, R_LAND, R_DESERT, R_CLOUD, R_ATMO, R_METEOR, R_SAT, R_ACCENT],
});
registerPalette(SPACE_PALETTE_NAME, PALETTE);

function unpackRgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function fbmSphere(x, y, z, seed, octaves = 3) {
  let sum = 0;
  let amp = 0.55;
  let freq = 1.65;
  for (let i = 0; i < octaves; i++) {
    const n1 = valueNoise(x * freq + z * freq * 0.61, y * freq - z * freq * 0.43, seed + i * 31);
    const n2 = valueNoise(z * freq - x * freq * 0.37, y * freq + x * freq * 0.52, seed + i * 67 + 11);
    sum += (n1 * 0.55 + n2 * 0.45) * amp;
    freq *= 2.05;
    amp *= 0.48;
  }
  return sum;
}

// 뷰포트(DPR 포함)에 맞춰 화면을 100% 꽉 채우는 저해상도 내부 크기 계산
function computeInternalSize() {
  const vw = Math.max(320, window.innerWidth || 1280);
  const vh = Math.max(320, window.innerHeight || 720);
  const dpr = Math.max(1, Math.min(4, window.devicePixelRatio || 1));
  const portrait = vh > vw;

  const physW = Math.round(vw * dpr);
  const physH = Math.round(vh * dpr);

  const targetCssDot = portrait ? 2.5 : vw >= 1600 ? 4 : vw >= 1000 ? 3 : 2.5;
  const physScale = Math.max(1, Math.round(targetCssDot * dpr));

  const w = Math.max(140, Math.min(480, Math.floor(physW / physScale)));
  const h = Math.max(140, Math.min(480, Math.floor(physH / physScale)));
  return { w, h, portrait };
}

function isInteractiveTarget(el) {
  if (!el || !(el instanceof Element)) return false;
  return Boolean(
    el.closest('a, button, input, textarea, select, label, form, .modal-panel, .site-header')
  );
}

class SpaceSceneController {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = null;
    this.loop = null;
    this.baked = null;

    this.w = 320;
    this.h = 180;
    this.portrait = false;
    this.marginX = 36;
    this.marginY = 36;

    // 시차 및 입력 상태
    this.pointerX = 0;
    this.pointerY = 0;
    this.targetParallaxX = 0;
    this.targetParallaxY = 0;
    this.camX = 0;
    this.camY = 0;
    this.gyroActive = false;
    this.gyroX = 0;
    this.gyroY = 0;
    this.scrollRatio = 0;
    this.smoothScroll = 0;

    // 지구 상태
    this.earthCx = 0;
    this.earthCy = 0;
    this.earthBaseR = 36;
    this.earthR = 36;
    this.earthBuf = null;
    this.earthLayerName = 'earth';
    this.earthTick = 0;
    this.lastPaintedR = 0;

    // 인터랙티브 픽셀 우주인 상태 (뷰 좌표 기준)
    this.astro = {
      x: 80,
      y: 80,
      vx: 0,
      vy: 0,
      targetX: 80,
      targetY: 80,
      homeX: 80,
      homeY: 80,
      facing: 1,
      tilt: 0,
      thrusting: false,
      spinTimer: 0,
      waveTimer: 0,
      jetCooldown: 0,
    };

    this.twinkles = [];
    this.meteors = [];
    this.sparks = []; // 제트팩 불꽃·연기·별 반짝임 파티클
    this.time = 0;
    this.nextAutoMeteor = 3.5;
    this.rng = makeRng(20261208);

    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onTouchMove = this._onTouchMove.bind(this);
    this._onDeviceOrientation = this._onDeviceOrientation.bind(this);
    this._onScroll = this._onScroll.bind(this);
    this._onResize = this._onResize.bind(this);
    this._resizeTimer = 0;
  }

  start() {
    this._bindEvents();
    this._build();
  }

  _bindEvents() {
    window.addEventListener('pointermove', this._onPointerMove, { passive: true });
    window.addEventListener('pointerdown', this._onPointerDown, { passive: true });
    window.addEventListener('touchmove', this._onTouchMove, { passive: true });
    window.addEventListener('deviceorientation', this._onDeviceOrientation, { passive: true });
    window.addEventListener('scroll', this._onScroll, { passive: true });
    window.addEventListener('resize', this._onResize, { passive: true });
    this._onScroll();
  }

  _onPointerMove(e) {
    if (e.pointerType === 'touch') return;
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    this.pointerX = (e.clientX / vw - 0.5) * 2;
    this.pointerY = (e.clientY / vh - 0.5) * 2;
  }

  _onTouchMove(e) {
    const t = e.touches && e.touches[0];
    if (!t) return;
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    this.pointerX = (t.clientX / vw - 0.5) * 2;
    this.pointerY = (t.clientY / vh - 0.5) * 2;
  }

  _onDeviceOrientation(e) {
    if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
    this.gyroActive = true;
    this.gyroX = Math.max(-1, Math.min(1, e.gamma / 30));
    this.gyroY = Math.max(-1, Math.min(1, (e.beta - 42) / 30));
  }

  _onScroll() {
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    this.scrollRatio = Math.max(0, Math.min(1, window.scrollY / maxScroll));
  }

  _onPointerDown(e) {
    if (isInteractiveTarget(e.target)) return;
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const vx = (e.clientX / vw) * this.w;
    const vy = (e.clientY / vh) * this.h;

    // 우주인을 직접 클릭/탭했는지 판별 (넉넉한 터치 히트 반경)
    const distToAstro = Math.hypot(vx - this.astro.x, vy - this.astro.y);
    if (distToAstro <= 20) {
      this.astro.spinTimer = 0.85;
      this.astro.waveTimer = 1.4;
      this._spawnBurst(this.astro.x, this.astro.y, 12);
      return;
    }

    // 빈 공간 클릭/탭: 우주인이 제트팩으로 해당 위치까지 이동 + 유성 생성
    this.astro.targetX = Math.max(16, Math.min(this.w - 16, vx));
    this.astro.targetY = Math.max(18, Math.min(this.h - 18, vy));
    this.astro.homeX = this.astro.targetX;
    this.astro.homeY = this.astro.targetY;
    this.astro.facing = vx >= this.astro.x ? 1 : -1;
    this.astro.waveTimer = 1.1;
    this.spawnMeteor(vx, vy);
  }

  _onResize() {
    clearTimeout(this._resizeTimer);
    this._resizeTimer = window.setTimeout(() => {
      const next = computeInternalSize();
      if (Math.abs(next.w - this.w) > 12 || Math.abs(next.h - this.h) > 12 || next.portrait !== this.portrait) {
        this._build();
      }
    }, 180);
  }

  spawnMeteor(originX, originY) {
    if (this.meteors.length >= 10) this.meteors.shift();
    const angle = 0.52 + (this.rng() - 0.5) * 0.24;
    const speed = 155 + this.rng() * 85;
    const sx = typeof originX === 'number' ? originX : this.w * (0.15 + this.rng() * 0.65);
    const sy = typeof originY === 'number' ? originY : this.h * (0.06 + this.rng() * 0.36);

    this.meteors.push({
      x: sx,
      y: sy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      len: 18 + Math.round(this.rng() * 14),
      life: 0,
      maxLife: 0.72 + this.rng() * 0.35,
    });
  }

  _spawnJetParticle(x, y, vx, vy) {
    if (this.sparks.length >= 64) this.sparks.shift();
    this.sparks.push({
      x,
      y,
      vx: vx + (this.rng() - 0.5) * 18,
      vy: vy + (this.rng() - 0.5) * 18,
      life: 0,
      maxLife: 0.35 + this.rng() * 0.25,
      kind: 'jet',
      color: this.rng() > 0.45 ? R_ATMO[8] : R_METEOR[6],
    });
  }

  _spawnBurst(x, y, count) {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= 64) this.sparks.shift();
      const ang = (Math.PI * 2 * i) / count + this.rng() * 0.3;
      const spd = 22 + this.rng() * 34;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0,
        maxLife: 0.55 + this.rng() * 0.35,
        kind: 'star',
        color: i % 2 === 0 ? R_METEOR[7] : R_ATMO[8],
      });
    }
  }

  _build() {
    if (this.loop) {
      this.loop.stop();
      this.loop = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }

    const { w, h, portrait } = computeInternalSize();
    this.w = w;
    this.h = h;
    this.portrait = portrait;
    this.marginX = Math.round(w * 0.14);
    this.marginY = Math.round(h * 0.14);

    // 지구를 기존보다 약 25% 아담하게 축소해 우주 공간과 우주인이 돋보이도록 배치
    this.earthCx = portrait ? Math.round(w * 0.52) : Math.round(w * 0.76);
    this.earthCy = portrait ? Math.round(h * 0.8) : Math.round(h * 0.57);
    this.earthBaseR = portrait
      ? Math.max(30, Math.round(Math.min(w * 0.31, h * 0.165)))
      : Math.max(36, Math.round(Math.min(w * 0.155, h * 0.27)));
    this.earthR = this.earthBaseR;

    // 우주인 초기 위치: 지구 근처 우주 공간에 떠있도록 배치
    const ax = portrait ? Math.round(w * 0.24) : Math.round(w * 0.56);
    const ay = portrait ? Math.round(h * 0.65) : Math.round(h * 0.34);
    this.astro.x = ax;
    this.astro.y = ay;
    this.astro.targetX = ax;
    this.astro.targetY = ay;
    this.astro.homeX = ax;
    this.astro.homeY = ay;
    this.astro.vx = 0;
    this.astro.vy = 0;

    const worldW = w + this.marginX * 2;
    const worldH = h + this.marginY * 2;

    try {
      this.renderer = createRenderer(this.canvas, {
        width: w,
        height: h,
        autoResize: true,
        quality: portrait ? 'low' : 'med',
        nopasses: 'gi,shafts',
        letterbox: [0.012, 0.02, 0.045],
      });
    } catch (err) {
      console.warn('[SpaceScene] WebGL2 초기화 실패:', err);
      return;
    }

    const rng = makeRng(4099 + w * 13 + h * 7);
    this.twinkles = [];

    const baked = bakeScene({
      seed: 2026,
      view: [w, h],
      size: [worldW, worldH],
      layers: [
        { name: 'starsFar', z: 0.94, parallax: [0.14, 0.14] },
        { name: 'starsMid', z: 0.85, parallax: [0.3, 0.3] },
        { name: 'earth', z: 0.44, parallax: [0.55, 0.55] },
      ],
      stages: [
        {
          name: 'deep-nebula-and-stars',
          paint: (ctx) => {
            const F = ctx.layers.starsFar;
            F.brush({ z: 0.94, occ: 0, emis: 24, nx: 0, ny: 0 });
            for (let y = 0; y < F.h; y += 2) {
              for (let x = 0; x < F.w; x += 2) {
                const n = valueNoise(x * 0.022, y * 0.022, 101);
                if (n > 0.64) {
                  const col = n > 0.78 ? R_SPACE[5] : R_SPACE[3];
                  F.rect(x, y, 2, 2, col);
                }
              }
            }
            const farCount = Math.round((F.w * F.h) / 360);
            for (let i = 0; i < farCount; i++) {
              const sx = Math.floor(rng() * F.w);
              const sy = Math.floor(rng() * F.h);
              const bright = rng() > 0.72;
              F.brush({ z: 0.93, occ: 0, emis: bright ? 165 : 95 });
              F.put(sx, sy, bright ? R_SPACE[13] : R_SPACE[10]);
            }
          },
        },
        {
          name: 'mid-stars-and-moon',
          paint: (ctx) => {
            const M = ctx.layers.starsMid;
            const midCount = Math.round((M.w * M.h) / 1350);
            for (let i = 0; i < midCount; i++) {
              const sx = 2 + Math.floor(rng() * (M.w - 4));
              const sy = 2 + Math.floor(rng() * (M.h - 4));
              const tint = rng();
              const col = tint > 0.75 ? R_ATMO[8] : tint > 0.45 ? R_CLOUD[9] : R_METEOR[6];
              M.brush({ z: 0.84, occ: 0, emis: 170 });
              if (rng() > 0.72) {
                M.put(sx, sy, col);
                M.put(sx - 1, sy, R_SPACE[10]);
                M.put(sx + 1, sy, R_SPACE[10]);
                M.put(sx, sy - 1, R_SPACE[10]);
                M.put(sx, sy + 1, R_SPACE[10]);
                this.twinkles.push({
                  x: sx - this.marginX * 0.3,
                  y: sy - this.marginY * 0.3,
                  phase: rng() * Math.PI * 2,
                  speed: 1.4 + rng() * 2.2,
                  color: col,
                });
              } else {
                M.put(sx, sy, col);
              }
            }

            // 원경의 작은 픽셀 달 (지구 반대편 상단)
            const moonCx = Math.round((portrait ? w * 0.82 : w * 0.16) + this.marginX * 0.3);
            const moonCy = Math.round((portrait ? h * 0.2 : h * 0.22) + this.marginY * 0.3);
            const moonR = portrait ? 8 : 10;
            const zMoon = zToByte(0.82);
            for (let dy = -moonR; dy <= moonR; dy++) {
              for (let dx = -moonR; dx <= moonR; dx++) {
                if (dx * dx + dy * dy > moonR * moonR) continue;
                const px = moonCx + dx;
                const py = moonCy + dy;
                if (px < 0 || py < 0 || px >= M.w || py >= M.h) continue;
                const nx = dx / moonR;
                const ny = dy / moonR;
                const crater = valueNoise(px * 0.35, py * 0.35, 777);
                const hex = crater > 0.65 ? R_SAT[4] : R_CLOUD[7];
                const rgb = unpackRgb(hex);
                const idx = (py * M.w + px) * 4;
                M.albedo[idx] = rgb[0];
                M.albedo[idx + 1] = rgb[1];
                M.albedo[idx + 2] = rgb[2];
                M.albedo[idx + 3] = 0;
                M.aux[idx] = zMoon;
                M.aux[idx + 1] = 28;
                M.aux[idx + 2] = Math.round(nx * 127 + 128);
                M.aux[idx + 3] = Math.round(ny * 127 + 128);
              }
            }
          },
        },
        {
          name: 'earth-init',
          paint: (ctx) => {
            this._paintEarthInto(ctx.layers.earth, 0, this.earthBaseR, false);
          },
        },
      ],
    });

    this.baked = baked;
    this.earthBuf = baked.layers.find((l) => l.name === this.earthLayerName);

    this.renderer.preloadPalette(SPACE_PALETTE_NAME);
    this.renderer.setEnvironment({
      palette: SPACE_PALETTE_NAME,
      sky: { top: [0.01, 0.018, 0.048], bottom: [0.024, 0.044, 0.098] },
      ambient: { near: [0.14, 0.18, 0.28], far: [0.28, 0.35, 0.52] },
      sun: { dir: [-0.74, -0.58], intensity: 1.65, color: hexToLinear(0xfff5e0) },
      fog: { near: [0.01, 0.02, 0.04], far: [0.015, 0.025, 0.055], start: 0.99 },
      bloom: { threshold: 0.52, intensity: 0.9 },
    });
    this.renderer.setLayers(baked.layers);

    this.camX = this.marginX;
    this.camY = this.marginY;

    this.loop = createLoop({
      update: (dt) => this._update(dt),
      render: () => this._render(),
    });
    this.loop.start();
  }

  _paintEarth(rotRad, radius) {
    this._paintEarthInto(this.earthBuf, rotRad, radius, true);
  }

  _paintEarthInto(layer, rotRad, radius, upload) {
    if (!layer) return;

    const bw = layer.width ?? layer.w;
    const bh = layer.height ?? layer.h;
    const cx = Math.round(this.earthCx + this.marginX * 0.55);
    const cy = Math.round(this.earthCy + this.marginY * 0.55);
    const r = Math.max(22, Math.round(radius));
    const atmoR = r + 3;
    const clearR = Math.max(atmoR, this.lastPaintedR + 4) + 2;

    const x0 = Math.max(0, cx - clearR);
    const y0 = Math.max(0, cy - clearR);
    const x1 = Math.min(bw - 1, cx + clearR);
    const y1 = Math.min(bh - 1, cy + clearR);

    const albedo = layer.albedo;
    const aux = layer.aux;
    const zEarth = zToByte(0.44);
    const zAtmo = zToByte(0.46);
    const cosRot = Math.cos(rotRad);
    const sinRot = Math.sin(rotRad);
    const cosCloud = Math.cos(rotRad * 1.38 + 0.7);
    const sinCloud = Math.sin(rotRad * 1.38 + 0.7);

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const ny = dy / r;
      const ny2 = ny * ny;
      const rowOff = y * bw;

      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dist2 = dx * dx + dy * dy;
        const idx = (rowOff + x) * 4;

        if (dist2 > atmoR * atmoR) {
          aux[idx] = 0;
          aux[idx + 1] = 0;
          albedo[idx + 3] = 0;
          continue;
        }

        const dist = Math.sqrt(dist2);
        if (dist > r) {
          const nxNorm = dx / dist;
          const nyNorm = dy / dist;
          const sunDot = Math.max(0, -(nxNorm * 0.74 + nyNorm * 0.58));
          const edge = 1 - (dist - r) / 3.2;
          const col = unpackRgb(sunDot > 0.25 ? R_ATMO[7] : R_ATMO[3]);
          albedo[idx] = col[0];
          albedo[idx + 1] = col[1];
          albedo[idx + 2] = col[2];
          albedo[idx + 3] = 0;
          aux[idx] = zAtmo;
          aux[idx + 1] = Math.round(edge * (50 + sunDot * 140));
          aux[idx + 2] = 128;
          aux[idx + 3] = 128;
          continue;
        }

        const nx = dx / r;
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny2));

        const rx = nx * cosRot + nz * sinRot;
        const rz = -nx * sinRot + nz * cosRot;
        const lat = Math.abs(ny);

        const continent = fbmSphere(rx, ny, rz, 42, 3);
        const cx3 = nx * cosCloud + nz * sinCloud;
        const cz3 = -nx * sinCloud + nz * cosCloud;
        const cloud = fbmSphere(cx3 * 1.25, ny * 1.35, cz3 * 1.25, 199, 2);

        let hex;
        let emis = 0;

        if (cloud > 0.675) {
          hex = cloud > 0.76 ? R_CLOUD[8] : R_CLOUD[6];
        } else if (lat > 0.82 - continent * 0.14) {
          hex = R_CLOUD[7];
        } else if (continent > 0.53) {
          if (lat < 0.34 && continent > 0.63) {
            hex = R_DESERT[4];
          } else if (continent > 0.66) {
            hex = R_LAND[8];
          } else {
            hex = R_LAND[5];
          }
        } else {
          hex = continent > 0.485 ? R_OCEAN[8] : R_OCEAN[5];
        }

        const limb = 1 - nz;
        if (limb > 0.68) {
          const sunDot = Math.max(0, -(nx * 0.74 + ny * 0.58));
          if (sunDot > 0.18) {
            emis = Math.round((limb - 0.68) * 320 * sunDot);
            if (limb > 0.85) hex = R_ATMO[7];
          }
        }

        const rgb = unpackRgb(hex);
        albedo[idx] = rgb[0];
        albedo[idx + 1] = rgb[1];
        albedo[idx + 2] = rgb[2];
        albedo[idx + 3] = 200;

        aux[idx] = zEarth;
        aux[idx + 1] = emis;
        aux[idx + 2] = Math.round(nx * 127 + 128);
        aux[idx + 3] = Math.round(ny * 127 + 128);
      }
    }

    this.lastPaintedR = r;
    if (upload && this.renderer && this.baked) {
      this.renderer.updateLayerRect(this.earthLayerName, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    }
  }

  _update(dt) {
    this.time += dt;

    // 스크롤 보간 및 미세 줌인
    this.smoothScroll += (this.scrollRatio - this.smoothScroll) * Math.min(1, dt * 6);
    const zoomBonus = Math.round(this.smoothScroll * (this.portrait ? 5 : 8));
    this.earthR = this.earthBaseR + zoomBonus;

    // 시차 카메라 이동
    const autoFloatX = Math.sin(this.time * 0.42) * 0.35;
    const autoFloatY = Math.cos(this.time * 0.31) * 0.25;
    const inputX = this.gyroActive ? this.gyroX : this.pointerX + autoFloatX;
    const inputY = this.gyroActive ? this.gyroY : this.pointerY + autoFloatY;

    const maxPanX = this.marginX * 0.72;
    const maxPanY = this.marginY * 0.65;
    this.targetParallaxX = this.marginX + inputX * maxPanX;
    this.targetParallaxY = this.marginY + inputY * maxPanY + this.smoothScroll * (this.portrait ? 12 : 18);

    this.camX += (this.targetParallaxX - this.camX) * Math.min(1, dt * 4.5);
    this.camY += (this.targetParallaxY - this.camY) * Math.min(1, dt * 4.5);

    // 4틱(15Hz)마다 지구 자전 업데이트
    this.earthTick++;
    if (this.earthTick % 4 === 0) {
      this._paintEarth(this.time * 0.12, this.earthR);
    }

    // 우주인 무중력 부유 + 제트팩 이동 물리
    const a = this.astro;
    const floatTargetX = a.homeX + Math.sin(this.time * 0.75) * 9 + inputX * 6;
    const floatTargetY = a.homeY + Math.cos(this.time * 0.95) * 7 + inputY * 4;
    const dx = floatTargetX - a.x;
    const dy = floatTargetY - a.y;
    const dist = Math.hypot(dx, dy);

    a.thrusting = dist > 11;
    const accel = a.thrusting ? 5.2 : 1.8;
    a.vx += dx * accel * dt;
    a.vy += dy * accel * dt;
    const damping = Math.exp(-dt * (a.thrusting ? 2.6 : 3.2));
    a.vx *= damping;
    a.vy *= damping;
    a.x += a.vx * dt;
    a.y += a.vy * dt;

    if (Math.abs(a.vx) > 6) a.facing = a.vx >= 0 ? 1 : -1;
    const targetTilt = Math.max(-0.45, Math.min(0.45, a.vx * 0.012)) + Math.sin(this.time * 1.3) * 0.08;
    a.tilt += (targetTilt - a.tilt) * Math.min(1, dt * 6);

    if (a.spinTimer > 0) a.spinTimer = Math.max(0, a.spinTimer - dt);
    if (a.waveTimer > 0) a.waveTimer = Math.max(0, a.waveTimer - dt);

    // 제트팩 분사 파티클 생성
    a.jetCooldown -= dt;
    if ((a.thrusting || a.spinTimer > 0) && a.jetCooldown <= 0) {
      a.jetCooldown = 0.045;
      const backX = a.x - a.facing * 5;
      const backY = a.y + 3;
      this._spawnJetParticle(backX, backY, -a.vx * 0.45 - a.facing * 24, -a.vy * 0.45 + 14);
    }

    // 자동 유성
    this.nextAutoMeteor -= dt;
    if (this.nextAutoMeteor <= 0) {
      this.spawnMeteor();
      this.nextAutoMeteor = 5.5 + this.rng() * 6.5;
    }

    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.life += dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.life >= m.maxLife) this.meteors.splice(i, 1);
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= Math.exp(-dt * 2.2);
      s.vy *= Math.exp(-dt * 2.2);
      if (s.life >= s.maxLife) this.sparks.splice(i, 1);
    }
  }

  // 절차적 픽셀 아트 우주복 우주인 그리기
  _drawAstronaut(r, cam) {
    const a = this.astro;
    const cx = cam.x + a.x;
    const cy = cam.y + a.y;
    const spinAngle = a.spinTimer > 0 ? (1 - a.spinTimer / 0.85) * Math.PI * 2 * a.facing : 0;
    const ang = a.tilt + spinAngle;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const f = a.facing;

    // 로컬 픽셀 오프셋을 회전해 월드 정수 좌표로 변환
    const pt = (lx, ly) => {
      const rx = lx * f * cos - ly * sin;
      const ry = lx * f * sin + ly * cos;
      return [Math.round(cx + rx), Math.round(cy + ry)];
    };

    const zBody = 0.3;
    const limbSwing = Math.sin(this.time * 2.4) * 1.5;
    const waveLift = a.waveTimer > 0 ? -3.5 + Math.sin(this.time * 16) * 1.8 : -limbSwing;

    // 1. 등쪽 생명유지 백팩 + 제트팩 노즐
    r.batch.style({ z: zBody + 0.02, occ: 0, emis: 12, shade: 'flat' });
    const [bpx, bpy] = pt(-4, 0);
    r.batch.rect(bpx - 2, bpy - 3, 4, 7, R_SAT[4]);
    const [ledx, ledy] = pt(-5, -2);
    const ledOn = Math.floor(this.time * 3) % 2 === 0;
    r.batch.style({ z: zBody + 0.01, occ: 0, emis: ledOn ? 210 : 40 });
    r.batch.pixel(ledx, ledy, ledOn ? R_ATMO[8] : R_SAT[2]);

    // 2. 다리 2개 (무중력 유영)
    r.batch.style({ z: zBody + 0.01, occ: 0, emis: 10, shade: 'flat' });
    const [l1x, l1y] = pt(-2, 6 + limbSwing * 0.6);
    const [l2x, l2y] = pt(2, 6 - limbSwing * 0.6);
    r.batch.rect(l1x - 1, l1y - 1, 3, 4, R_CLOUD[7]);
    r.batch.rect(l2x - 1, l2y - 1, 3, 4, R_CLOUD[8]);
    // 부츠
    r.batch.rect(l1x - 1, l1y + 2, 3, 2, R_SAT[3]);
    r.batch.rect(l2x - 1, l2y + 2, 3, 2, R_SAT[3]);

    // 3. 흰색 우주복 몸통 + 가슴 제어판
    r.batch.style({ z: zBody, occ: 0, emis: 18, shade: 'round' });
    const [tx, ty] = pt(0, 1);
    r.batch.rect(tx - 3, ty - 3, 7, 7, R_CLOUD[9]);
    const [cpx, cpy] = pt(1, 1);
    r.batch.style({ z: zBody - 0.01, occ: 0, emis: 130, shade: 'flat' });
    r.batch.rect(cpx - 1, cpy - 1, 3, 2, R_ATMO[6]);
    r.batch.pixel(cpx + 1, cpy, R_ACCENT[1]);

    // 4. 양팔 (앞팔은 클릭/탭 시 흔들기)
    r.batch.style({ z: zBody - 0.01, occ: 0, emis: 16, shade: 'flat' });
    const [a1x, a1y] = pt(-4, 0 + limbSwing * 0.5);
    const [a2x, a2y] = pt(4, -1 + waveLift * 0.5);
    r.batch.rect(a1x - 1, a1y - 1, 3, 3, R_CLOUD[7]);
    r.batch.rect(a2x - 1, a2y - 1, 3, 3, R_CLOUD[9]);

    // 5. 둥근 헬멧 + 금빛 반사 바이저
    r.batch.style({ z: zBody - 0.02, occ: 0, emis: 22, shade: 'round' });
    const [hx, hy] = pt(0, -5);
    r.batch.circle(hx, hy, 4.2, R_CLOUD[9]);

    // 금빛 바이저 + 흰 반짝임
    r.batch.style({ z: zBody - 0.03, occ: 0, emis: 110, shade: 'flat' });
    const [vx, vy] = pt(1.5, -5);
    r.batch.rect(vx - 2, vy - 2, 5, 4, R_METEOR[5]);
    r.batch.style({ z: zBody - 0.04, occ: 0, emis: 220, shade: 'flat' });
    r.batch.pixel(vx + 1, vy - 1, R_CLOUD[9]);

    // 제트팩 점화 시 노즐 글로우
    if (a.thrusting || a.spinTimer > 0) {
      const [fx, fy] = pt(-5, 4);
      r.fx.style({ blend: 'add', lit: false, gain: 1.5, z: zBody + 0.03 });
      r.fx.glow(fx, fy, 7, R_ATMO[7], 0.55, 1.8);
    }
  }

  _render() {
    const r = this.renderer;
    if (!r) return;

    const cam = { x: Math.round(this.camX), y: Math.round(this.camY) };
    r.begin(cam, this.time);

    const earthWorldX = Math.round(this.earthCx + this.marginX * 0.55 + cam.x * (1 - 0.55));
    const earthWorldY = Math.round(this.earthCy + this.marginY * 0.55 + cam.y * (1 - 0.55));

    // 1. 궤도 인공위성 (지구 앞/뒤 depth 차폐)
    const orbitAngle = this.time * 0.52;
    const orbitRx = this.earthR * 1.52;
    const orbitRy = this.earthR * 0.44;
    const tilt = -0.34;
    const ox = Math.cos(orbitAngle) * orbitRx;
    const oy = Math.sin(orbitAngle) * orbitRy;
    const satX = Math.round(earthWorldX + ox * Math.cos(tilt) - oy * Math.sin(tilt));
    const satY = Math.round(earthWorldY + ox * Math.sin(tilt) + oy * Math.cos(tilt));
    const inFront = Math.sin(orbitAngle) >= 0;
    const satZ = inFront ? 0.36 : 0.52;

    r.batch.style({ z: satZ, occ: 0, emis: 30, shade: 'flat' });
    r.batch.rect(satX - 1, satY - 1, 3, 3, R_SAT[6]);
    r.batch.rect(satX - 5, satY - 1, 3, 2, R_OCEAN[10]);
    r.batch.rect(satX + 3, satY - 1, 3, 2, R_OCEAN[10]);
    const blink = Math.floor(this.time * 2.5) % 2 === 0;
    r.batch.style({ z: satZ - 0.01, occ: 0, emis: blink ? 230 : 40 });
    r.batch.pixel(satX, satY - 2, blink ? R_ACCENT[2] : R_SAT[3]);

    // 2. 인터랙티브 픽셀 우주인
    this._drawAstronaut(r, cam);

    // 3. 반짝이는 별(twinkle)
    r.fx.style({ blend: 'add', lit: false, gain: 1.2, z: 0.82 });
    for (let i = 0; i < this.twinkles.length; i++) {
      const tw = this.twinkles[i];
      const pulse = 0.5 + 0.5 * Math.sin(this.time * tw.speed + tw.phase);
      if (pulse > 0.72) {
        const wx = Math.round(tw.x + cam.x * 0.7);
        const wy = Math.round(tw.y + cam.y * 0.7);
        r.fx.star(wx, wy, 2.2, tw.color, (pulse - 0.72) * 2.4, 0.5);
      }
    }

    // 4. 지구 대기권 후광
    r.fx.style({ blend: 'add', lit: false, gain: 1.05, z: 0.47 });
    r.fx.glow(earthWorldX - 3, earthWorldY - 2, this.earthR * 1.45, R_ATMO[5], 0.24, 2.1);

    // 5. 제트팩 추진 파티클 & 공중제비 별 버스트
    if (this.sparks.length > 0) {
      r.fx.style({ blend: 'add', lit: false, gain: 1.4, z: 0.25 });
      for (let i = 0; i < this.sparks.length; i++) {
        const s = this.sparks[i];
        const alpha = Math.max(0, 1 - s.life / s.maxLife);
        const wx = Math.round(cam.x + s.x);
        const wy = Math.round(cam.y + s.y);
        if (s.kind === 'star') {
          r.fx.star(wx, wy, 2.4, s.color, alpha, 0.6);
        } else {
          r.fx.rect(wx - 1, wy - 1, 2, 2, s.color, alpha * 0.85);
        }
      }
    }

    // 6. 유성(별똥별)
    if (this.meteors.length > 0) {
      r.fx.style({ blend: 'add', lit: false, gain: 1.5, z: 0.22 });
      for (let i = 0; i < this.meteors.length; i++) {
        const m = this.meteors[i];
        const t = m.life / m.maxLife;
        const alpha = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 0.8);
        const hx = Math.round(cam.x + m.x);
        const hy = Math.round(cam.y + m.y);
        const speed = Math.hypot(m.vx, m.vy) || 1;
        const tx = Math.round(hx - (m.vx / speed) * m.len);
        const ty = Math.round(hy - (m.vy / speed) * m.len);
        r.fx.band(tx, ty, hx, hy, 0.5, 1.8, R_METEOR[5], alpha * 0.85);
        r.fx.star(hx, hy, 3.2, R_METEOR[7], alpha, 0.7);
      }
    }

    r.end();
  }
}

const canvas = document.getElementById('space-canvas');
if (canvas instanceof HTMLCanvasElement) {
  const controller = new SpaceSceneController(canvas);
  controller.start();
}
