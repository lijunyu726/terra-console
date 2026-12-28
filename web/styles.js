// 面板的两种画法。每种风格是一个普通对象：一份配色、几段专属着色器片段、几个 HUD 钩子和一段页面样式。
// 引擎（globe.js）不认识具体风格，只按字段取用；字段和 GLSL 里能用的东西见 STYLES.md。
// 夜：深空；昼：水墨。
import { HOST } from './feed.js';
import { PLACE } from './sites.js';
const D2R = Math.PI / 180, TAU = Math.PI * 2;
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// 弧源头的记号（水墨的 hud.origin）：源头在这半球画一个点状符号；在背面就在弧冒出球边的地方画一个顺着弧的小箭头，
// 一眼看得出“从地平线那边飞过来”。o = { vis, dir, bot, burst, fresh }；fill 是符号的底色，line 是符号色（css）
function originMark(hx, x, y, o, line, fill) {
  const k = 1 + 0.6 * (o.fresh || 0);
  hx.save(); hx.shadowColor = 'transparent';
  if (!o.vis && o.dir) {
    const [dx, dy] = o.dir, px = -dy, py = dx, s = 6.5 * k, bx = x - dx * 2, by = y - dy * 2;
    hx.beginPath(); hx.moveTo(bx + dx * s, by + dy * s); hx.lineTo(bx - dx * s * 0.6 + px * s * 0.7, by - dy * s * 0.6 + py * s * 0.7); hx.lineTo(bx - dx * s * 0.6 - px * s * 0.7, by - dy * s * 0.6 - py * s * 0.7); hx.closePath();
    hx.lineJoin = 'round'; hx.lineWidth = 3; hx.strokeStyle = fill; hx.stroke(); hx.fillStyle = line; hx.fill();
  } else {                                             // 一粒朱砂，边上不齐
    const r = (o.burst ? 4.6 : 3.6) * k;
    hx.fillStyle = fill; hx.beginPath(); hx.arc(x, y, r + 1.8, 0, TAU); hx.fill();
    hx.fillStyle = line; hx.beginPath(); hx.ellipse(x, y, r * 1.08, r * 0.9, 0.5, 0, TAU); hx.fill();
    hx.globalAlpha *= 0.55; hx.beginPath(); hx.ellipse(x + r * 0.35, y - r * 0.2, r * 0.7, r * 0.55, -0.4, 0, TAU); hx.fill();
  }
  hx.restore();
}


// ═════════════════════════ 夜 ═════════════════════════

// ───────────────────────── 1 深空：从轨道上看的真地球 ─────────────────────────
// 线性光照、高动态范围，后期 ACES 色调映射 + 从 mip 取的自然光晕 + 胶片颗粒。参照 NASA Black Marble、EPIC、国际空间站的地球照片：
// 大气按瑞利 / 米氏单次散射算（受光侧边缘一道薄亮蓝、晨昏线上一道橙红、夜面只剩一线绿色气辉）；海面按菲涅尔反射天空，
// 太阳反光是按海浪坡度算的一团柔光（靠近边缘自然拉长）；地表是 NASA Blue Marble 当月的实拍，按此刻的太阳和山体起伏算明暗，云投下影子；
// 城市灯按片区分暖黄（钠灯）和偏白（LED），亮核冲到白；云（Blue Marble 云图 4K）慢慢飘，夜里只淡淡地压一点灯。
// 大气的标高比真实放大了约 8 倍，不然在这个尺寸上只有一像素。
const ATM = `
const float SUN_I = 3.2, HR = 0.0042, HM = 0.0017;
const vec3 BR = vec3(0.19, 0.44, 1.0) * 60.;
const float BM = 12.5;
float chap(float X, float h, float c){               // Schüler 的 Chapman 近似：从高度 h 沿天顶角余弦 c 一直到大气顶的相对光学厚度（单位：标高）
  float q = sqrt(X + h), e = exp(-h);
  if (c >= 0.) return q * e / (q * c + 1.);
  float x0 = sqrt(max(1. - c * c, 0.)) * (X + h);
  return 2. * sqrt(x0) * exp(min(X - x0, 60.)) - q * e / (1. - q * c);
}
vec3 tauTo(float r, float c){                        // 半径 r 处沿余弦 c 出大气的光学厚度（瑞利 + 米氏）
  float h = max(r - 1., 0.);
  return BR * HR * chap(1. / HR, h / HR, c) + BM * 1.1 * HM * chap(1. / HM, h / HM, c);
}
vec3 sunT(vec3 n, float r){ return exp(-tauTo(r, dot(n, uSun))); }   // 地面 / 云顶收到的阳光（低太阳时偏橙红，太阳落下去就是 0）
vec3 reliefN(vec3 n, float k){                       // 按海拔梯度算的地面法线（k：起伏夸大几倍），山体才有明暗
  vec3 east = normalize(cross(vec3(0., 1., 0.), n) + 1e-5), north = cross(n, east);
  const float d = 0.0045;
  float e0 = elevAt(lonlat(n)), eE = elevAt(lonlat(normalize(n + east * d))), eN = elevAt(lonlat(normalize(n + north * d)));
  return normalize(n - (east * (eE - e0) + north * (eN - e0)) / (d * 6371000.) * k);
}
vec3 dusk(float cs){ return vec3(1.0, 0.42, 0.20) * exp(-pow((cs + 0.012) / 0.022, 2.)) * 0.022 * SUN_I; }   // 晨昏线两边：被染红的天空自己照下来的那点光
`;
// 大气 + 云：沿视线在大气里取 12 个样（往最近点那里密），每个样的视线、阳光两段光学厚度用 Chapman 近似直接算。深空用
const atmoRay = o => `${ATM}${o.lib || ''}
vec2 sph(vec3 ro, vec3 rd, float r){ float b = dot(ro, rd), c = dot(ro, ro) - r * r, h = b * b - c; if (h < 0.) return vec2(1e9, -1e9); h = sqrt(h); return vec2(-b - h, -b + h); }
vec4 atmoRay(vec3 ro, vec3 rd){
  vec2 ta = sph(ro, rd, uAR), tp = sph(ro, rd, 1.);
  bool hit = tp.x > 0. && tp.x < 1e8;
  float t0 = max(ta.x, 0.), t1 = hit ? tp.x : ta.y;
  if (t1 <= t0) return vec4(0.);
  float tc = clamp(-dot(ro, rd), t0, t1), mu = dot(rd, uSun);
  float pR = 0.0597 * (1. + mu * mu);
  const float g = 0.78;
  float pM = 0.1194 * (1. - g * g) * (1. + mu * mu) / ((2. + g * g) * pow(1. + g * g - 2. * g * mu, 1.5));
  vec3 sR = vec3(0.), sM = vec3(0.);
  for (int sgn = 0; sgn < 2; sgn++) {
    float L = (sgn == 0 ? t0 : t1) - tc, prev = 0.;
    if (abs(L) < 1e-5) continue;
    for (int i = 1; i <= 6; i++) {
      float u = float(i) / 6., um = (float(i) - .5) / 6.;
      vec3 p = ro + rd * (tc + L * um * um); float r = length(p), ds = abs(L) * (u * u - prev); prev = u * u;
      vec3 up = p / r; float h = max(r - 1., 0.);
      vec3 T = exp(-(tauTo(r, dot(up, -rd)) + tauTo(r, dot(up, uSun))));
      sR += exp(-h / HR) * T * ds; sM += exp(-h / HM) * T * ds;
    }
  }
  vec3 ins = SUN_I * (BR * pR * sR + BM * pM * sM);
  if (hit) ins *= ${o.groundHaze || '1.'} * mix(0.22, 1., smoothstep(-0.10, 0.03, dot(normalize(ro + rd * t1), uSun)));   // 标高放大了，地面已入夜的那段天光要压下去，不然晨昏线外是一层褐雾；groundHaze：往下看到地面的那层蓝雾也跟着放大了，压一压海才是深蓝
  vec3 pe = ro + rd * t1; float re = length(pe);
  vec3 Tv = exp(-tauTo(re, dot(pe / re, -rd)));
  // 夜面的气辉：一层极薄的绿光，只有贴着边缘看才攒得够亮；高度跟着大气一起收（贴着球边，夜侧的轮廓是一道细线而不是一圈晕）
  float b = length(ro + rd * (-dot(ro, rd)));
  ins += vec3(0.10, 0.55, 0.24) * 0.013 * exp(-pow((b - 1.0068) / 0.0013, 2.)) * (hit ? 0.25 : 1.) * smoothstep(0.1, -0.25, dot(normalize(ro + rd * (-dot(ro, rd))), uSun));
  float ca = 0.;
  if (hit) {                                                                     // 云：白天是被太阳照亮的白，晨昏线上染橙红，夜里淡淡地压一点城市灯
    vec3 q = pe / re; float cs = dot(q, uSun), dayc = smoothstep(-0.14, 0.10, cs);
    float drift = LITE > .5 ? 0. : uTime * 0.00012;
    float cov = cloudAt(q, drift);
    vec3 qd = q * 70. + vec3(drift * 30., 0., 0.);
    float det = n3(qd) * .5 + n3(qd * 2.7) * .3 + n3(qd * 7.3) * .2;              // 云图放大后是糊的：拿分形噪声去推阈值，边缘才有云的碎边
    cov = smoothstep(${o.cEdge || '0.14, 0.70'}, cov + (det - .5) * ${o.cDet || '0.42'} * smoothstep(0.02, 0.35, cov));
    ca = cov * mix(${o.nightCloud}, ${o.dayCloud}, dayc);
    vec3 cc = SUN_I * sunT(q, 1.011) * (max(cs + 0.06, 0.) / 1.06 * 0.80 + 0.05 * dayc) * 0.85 + ${o.cloudFill || 'vec3(0.0016, 0.0020, 0.0032)'};   // 云顶比地面高（同样放大），太阳落山后还被染红的余光照着
    ins += Tv * ca * (cc + dusk(cs) * 0.35);
  }
  float tg = dot(Tv, vec3(0.25, 0.5, 0.25));
  ${o.out || 'return vec4(ins, 1. - tg * (1. - ca));'}
}`;
const deep = {
  id: 'deep', key: '1', group: 'night', zh: '深空', en: 'Deep Space', swatch: ['#0a0a09', '#e8cf9f', '#a3a6ad'], accent: [0.91, 0.81, 0.62],
  clear: [0.0011, 0.0010, 0.0009], stars: { a: 0 }, sky: { a: 0.6, src: 'starfield.webp', lo: 'starfield-s.webp' }, ink: false,
  hdr: true, linear: true, clouds: true, needsElev: true,
  pal: {
    // 站点色：不按站名写，按名册里的次序取（web/sites.js）；站比这里的颜色多时，globe.js 的 siteCol 按同样的明度接着往下配
    sites: [
      [0.95, 0.88, 0.74], [0.98, 0.62, 0.66], [0.98, 0.74, 0.40], [0.74, 0.66, 1.00], [0.62, 0.90, 0.76], [0.66, 0.80, 0.98], [1.00, 0.84, 0.52],
      [0.56, 0.86, 0.90], [0.92, 0.70, 0.90], [0.80, 0.92, 0.58], [0.98, 0.72, 0.58], [0.72, 0.76, 0.94],
    ],
    bare: [0.64, 0.65, 0.68],
    scan: [0.64, 0.65, 0.68], crawl: [0.68, 0.67, 0.69], warm: [0.91, 0.81, 0.62], bad: [0.94, 0.42, 0.35], home: [0.96, 0.93, 0.86],
    cityHuman: [0.91, 0.81, 0.62], cityBot: [0.64, 0.65, 0.68], gate: [0.76, 0.75, 0.72], gateA: 0.30,
  },
  arc: { w: [3, 3], wb: [0, 0], base: 1, denseW: 1 },     // 带子固定 3 个 CSS 像素宽（半宽），线、包、粒子的粗细都在 arcF 里按像素画
  rings: { a: 0.35 },
  glsl: {
    // 地面：NASA Blue Marble 当月的实拍地表（earthAt），按此刻的太阳、山体起伏（海拔梯度，夸大 6 倍）和云影现算明暗；
    // 海陆按地表颜色判（waterOf），比 0.25° 的海拔格子细；海 = 水色（深海压暗、浅海和河口留着原色）+ 菲涅尔反射的天空 + 太阳反光。
    // 贴图没到之前（uEarthK = 0）退回原来的地色和按海拔切的海岸
    surface: `${ATM}
vec4 surface(vec3 n, vec3 v, float sd){
  vec3 ec = earthAt(n);
  float land = mix(smoothstep(-25., 25., elevAt(lonlat(n))), 1. - waterOf(ec), uEarthK);
  vec3 Ts = sunT(n, 1.), E = SUN_I * Ts * max(sd, 0.);
  float nv = max(dot(n, v), 1e-3), nl = max(sd, 0.);
  // 云影：云顶比地面高，影子落在背着太阳的那边（太阳越低挪得越远）；只取原始云量，影子边是软的
  float drift = LITE > .5 ? 0. : uTime * 0.00012;
  vec3 ns = normalize(n + (uSun - n * sd) * (0.004 / max(sd, 0.15)));
  float sh = 1. - 0.6 * cloudAt(ns, drift) * smoothstep(0., .15, sd);
  vec3 seaAlb = max(vec3(0.0030, 0.0085, 0.0190), pow(ec, vec3(2.2)) * mix(1., 0.9, uEarthK));
  vec3 col = seaAlb * E * sh;
  col += (0.02 + 0.98 * pow(1. - nv, 5.)) * vec3(0.05, 0.11, 0.26) * SUN_I * Ts * smoothstep(-0.12, 0.35, sd) * 0.35;   // 反射的天空
  vec3 h = normalize(uSun + v); float nh = max(dot(n, h), 0.), vh = max(dot(v, h), 0.);
  const float A2 = 0.03;                                                            // 海浪坡度（GGX 的 α²）：一片柔和的银白反光，从轨道上看就是这样
  float dd = nh * nh * (A2 - 1.) + 1., D = A2 / (PI * dd * dd), Fh = 0.02 + 0.98 * pow(1. - vh, 5.);
  float G = nl / (nl * .89 + .11) * (nv / (nv * .89 + .11));
  col += SUN_I * Ts * D * Fh * G / (4. * nv) * (1. - land) * 0.5 * sh;
  vec3 alb = mix(pow(toneAt(n).rgb, vec3(2.2)), pow(ec, vec3(2.2)), uEarthK);
  vec3 El = SUN_I * Ts * max(dot(reliefN(n, 6.), uSun), 0.) * sh;
  col = mix(col, alb * El * 0.40, land) + dusk(sd) * mix(0.10, alb.r * 0.9 + 0.05, land);
  col += mix(vec3(0.0013, 0.0017, 0.0028), vec3(0.0030, 0.0034, 0.0044), land) * (0.8 + 0.4 * n3(n * 30.));   // 夜里：月光和气辉，大陆轮廓隐约看得出
  return vec4(col, 1.);
}`,
    // 陆地上只在有访客的地方点一个点（地表已经是实拍的，不再铺点阵）：真人暖橙、机器冷蓝，主要在夜面看得出
    land: [{
      blend: 'over',
      vs: `${ATM}
void landV(vec3 n, float facing, float sd, vec2 heat, vec4 at, inout vec3 col, inout float a, inout float size){
  float w = min(heat.x, 1.), k = min(heat.y, 1.), night = 1. - smoothstep(-0.10, 0.12, sd) * 0.85;
  col = w >= k * .6 ? vec3(0.91, 0.72, 0.45) * (0.10 + 0.08 * w) : vec3(0.64, 0.65, 0.68) * 0.06;
  a *= clamp(max(w * 0.9, k * 0.5) * night, 0., 1.);
  float hh = h3(n * 997.);
  size *= (0.8 + 0.45 * max(w, k * .6)) * (1. + 0.5 * at.z);
  OFF = (vec2(hh, h3(n * 613.)) - .5) * uGapL * 0.32;
}`,
      fs: `vec4 landF(vec2 lp, vec2 pc, vec3 col, float a){ float m = smoothstep(.5, .12, length(pc)) * a; if (m < .01) discard; return vec4(col * m, m); }`,
    }],
    // 城市灯：Black Marble 的亮度；颜色按片区（低频噪声）在钠灯暖黄和 LED 偏白之间取，越亮的核越白，亮核冲过 1 交给后期出光晕
    lights: {
      blend: 'add',
      vs: `void lightV(vec3 n, float b, float night, float facing, inout vec3 col, inout float a, inout float size){
  float led = smoothstep(0.42, 0.66, n3(n * 38.)) * 0.8 + 0.2 * h3(n * 811.);
  vec3 sodium = vec3(1.0, 0.36, 0.075), white = vec3(1.0, 0.78, 0.52), ledc = vec3(0.86, 0.90, 1.0);
  col = mix(mix(sodium, white, smoothstep(0.35, 0.95, b)), ledc, led * smoothstep(0.15, 0.6, b) * 0.75);
  a *= 0.08 + 0.95 * b * b * b + 0.55 * b;                                       // 亮度压一点动态范围：城市核心不过曝，郊区留暗黄细粒
  size *= 1.1 + 1.3 * b;
}`,
      fs: `vec4 lightF(vec2 q, vec3 col, float a){ float r2 = dot(q, q); return vec4(col * (exp(-r2 * 26.) + exp(-r2 * 5.) * .22) * a, 0.); }`,   // 软的尾巴让相邻的灯连成片、连成路
    },
    atmoR: 1.03,
    atmoRay: atmoRay({ nightCloud: 0.55, dayCloud: 0.9, cDet: '0.08', cEdge: '0.03, 0.85', groundHaze: '0.5', cloudFill: 'vec3(0.0030, 0.0036, 0.0055)' }),   // 夜里的云被月光照出一点灰，压住下面的灯；云图是 4K 的，噪声只补一点碎边
    // 光点、弧：同 v2 的形状，颜色换成线性、亮一点（后期会压回来）
    glowF: `
vec4 glowF(vec2 q, vec3 col, float a, float role, vec2 k, float seed){
  float r2 = dot(q, q) * 4., g = exp(-r2 * 6.) * .35 + exp(-r2 * 40.) * 1.4;
  return vec4(pow(col, vec3(2.2)) * g * a * 1.5, 0.);
}`,
    // 弧：一道发丝粗细的线，不发胖、不过曝。请求是线上的东西——
    //   每条请求一枚“包”：前缘利落的一小段亮线，后面拖一条渐细渐暗的尾；
    //   同一条线上来得密（uRate）时，线上另有一串小光粒顺着往上海流，越密粒越多（一条弧最多只带 4 枚包，其余的量靠这串粒子看出来）。
    // 沿线的距离都换成屏幕像素算（uOm 弧的角度 × uPxRad 每弧度多少像素），远近的弧上包和粒子一样大；D 是一个 CSS 像素合多少设备像素
    arc: `
vec4 arcF(float t, float vs){
  float D = uW / 3., px = abs(vs) * uW, along = uOm * uPxRad, bot = step(.5, uBot);
  float on = step(t, uDraw);
  float hair = 1. - smoothstep(0.30 * D, 1.00 * D, px);
  vec3 lc = pow(uCol, vec3(2.2));
  vec3 c = lc * hair * on * (0.13 + 0.15 * uEnergy) * mix(0.45, 1., t) * mix(1., .65, bot) * uBase;
  // 流动的光粒：格子沿线往上海走，每格按密度决定有没有一粒
  float sp = mix(54., 15., uRate) * D, u = (t * along - uTime * 78. * D) / sp, cell = floor(u);
  float has = step(h2(vec2(cell, uSeed * 37.)), mix(0.30, 0.92, uRate));
  float dx = (fract(u) - .5) * sp, r2 = (dx * dx * .32 + px * px) / (D * D);
  c += lc * exp(-r2 * 1.5) * has * on * smoothstep(0., .06, t) * smoothstep(1., .93, t) * (0.55 + 0.75 * uRate) * step(1e-3, uRate) * mix(1., .7, bot);
  for (int i = 0; i < 4; i++) {
    float h = uHead[i]; if (h < 0.) continue;
    float d = (h - t) * along, L = mix(52., 26., bot) * D;                // d：落在包后面多少像素；L：尾巴长
    float tail = d >= 0. ? exp(-d / L) : exp(-d * d / (1.3 * D * D));
    float w = mix(0.40, 1.05, tail * step(0., d) + step(d, 0.)) * D;      // 越往后越细
    float body = (1. - smoothstep(w - .6 * D, w + .6 * D, px)) * tail;
    float nuc = exp(-(d * d * .5 + px * px) / (1.7 * D * D)) * uHeadK[i];   // 包本身：一粒小而实的亮点
    c += pow(uHeadC[i], vec3(2.2)) * (body * 0.62 + nuc * 2.0) + pow(uHeadS[i], vec3(2.2)) * body * .22;
  }
  return vec4(c, 1.);
}`,
    // 光点：城市的来访热度、包头都收小收实（包的形状在弧上已经画了，这里只垫一点点晕）
    glowV: `
void glowV(float role, float x, float y, inout vec3 col, inout float a, inout float size, inout vec2 k){
  if (role < .5)      { a = 0.42 * x + 0.75 * y; size = 5. + 13. * x + 9. * y; }      // 0 城市 · 人
  else if (role < 1.5) { a = 0.18 * x + 0.5 * y; size = 4. + 7. * x + 6. * y; }       // 1 城市 · 机器
  else if (role < 2.5) { a = 0.22 + 0.16 * x; size = 9. + 5. * x; }                   // 2 包 · 人
  else if (role < 3.5) { a = 0.20; size = 9.; }                                       // 3 伪装的壳
  else if (role < 4.5) { a = 0.20; size = 4.; }                                       // 4 伪装的芯
  else if (role < 5.5) { a = 0.14; size = 6.; }                                       // 5 扫描 / 爬虫
  else if (role < 6.5) { a = x * .55; size = 16.; }                                    // 6 上海 · 外晕
  else if (role < 7.5) { a = .8; size = 5.; }                                         // 7 上海 · 芯
  else if (role < 8.5) { a = 0.95 * x; size = 2.6 + 1.6 * x; }                        // 8 碎片
  else { a = 0.6 * x; size = 26.; }                                                   // 9 点中的城市
}`,
    // 后期：从 mip 第 2–6 层取光晕（每层 4 个错开的采样，免得出方块），曝光、ACES、转 sRGB，再加一层极轻的胶片颗粒防色带
    post: `
vec3 aces(vec3 x){ return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }
vec3 post(sampler2D t, vec2 uv){
  vec3 c = texture(t, uv).rgb;
  vec2 px = 1. / vec2(textureSize(t, 0));
  vec3 b = vec3(0.); float wsum = 0.;
  for (int l = 2; l <= 6; l++) {
    float L = float(l), s = exp2(L) * .5, w = 1. / (1. + abs(L - 4.) * .6);
    vec2 o = px * s;
    b += (textureLod(t, uv + vec2(o.x, o.y * .4), L).rgb + textureLod(t, uv - vec2(o.x, o.y * .4), L).rgb
        + textureLod(t, uv + vec2(-o.x * .4, o.y), L).rgb + textureLod(t, uv - vec2(-o.x * .4, o.y), L).rgb) * .25 * w;
    wsum += w;
  }
  b /= wsum;
  c = c + b * 0.07 + max(b - 0.35, 0.) * 0.16;                                    // 光晕收一点：灯是连成片的丝，不是一团团过曝的白
  c = aces(c * 1.25);
  c = pow(c, vec3(1. / 2.2));
  float gr = h2(gl_FragCoord.xy + (LITE > .5 ? vec2(0.) : vec2(floor(uTime * 24.) * 17.31, floor(uTime * 24.) * 9.71)));
  return c + (gr - .5) * (1.6 / 255.);
}`,
  },
  hud: {
    font: '"PingFang SC",sans-serif', mono: 'ui-monospace,"SF Mono",Menlo,monospace',
    st: { ok: [95, 192, 142], slow: [227, 160, 70], down: [239, 106, 90] },
    label: [236, 235, 231], note: 'rgba(165,162,155,.72)', shadow: 'rgba(8,7,6,.95)',
    halo: 'rgba(8,7,6,.82)',   // 字压在云上：一圈细的深色描边（不垫底色块）
    homeLine: 'rgba(236,235,231,.45)', homeText: 'rgba(236,235,231,.95)', homeSub: 'rgba(165,162,155,.82)', homeName: `${PLACE.city} · ${HOST.short}`,
    cityHuman: [232, 207, 159], cityBot: [163, 166, 173], cityNum: [165, 162, 155], pickLine: 'rgba(232,207,159,.55)',
  },
  hist: { human: [232, 207, 159], bot: [163, 166, 173], night: [140, 134, 124], nightA: 0.05, axis: 'rgba(255,255,250,.10)', tick: 'rgba(255,255,250,.20)', label: 'rgba(165,162,155,.55)', cursor: '#ecebe7' },
  cssText: '',
};

// ═════════════════════════ 昼 ═════════════════════════
// 亮色的场景画在透明底上，背景（宣纸）由 post 在屏幕上画好再垫到下面：成品 = 场景 + 背景 ×（1 − 场景不透明度）

// ───────────────────────── 2 水墨：宣纸上的一幅米点山水 ─────────────────────────
// 参照宋元山水：米友仁《潇湘奇观图》的米点、范宽《溪山行旅图》的雨点皴、黄公望《富春山居图》的淡墨渲染与大片留白。
// 海和平地是留白，只在岸边用清墨渲一道、往外化开；山按真实海拔和坡向用横向的米点一层层积墨（高处、背光坡焦浓，低处淡），
// 中间有云雾把山腰断开留白；海岸是一笔淡墨勾线，有飞白、有断处。夜是一层淡墨渲染，干了的边缘积成一道水痕，
// 城市灯是在夜色里留出来的纸白。弧是起笔重、收笔轻的毛笔；外圈一笔枯笔圆相，站点是一方方朱印，有人到站在上海旁盖一方印。
const INKC = [0.075, 0.07, 0.065], ZHU = hex('#c4382b');
const HOME_SEAL = PLACE.city;                                // 上海那一方印：刻“上海”两个字（白文，竖排），不刻站名
const sealCache = new Map();
function sealTile(px, hollow) {   // 一方竖长的朱印：朱红底白字（hollow：朱文空心，有请求被挡下时那一下），边缘不齐、印泥不匀
  const key = px + '|' + hollow;
  if (sealCache.has(key)) return sealCache.get(key);
  const h = Math.ceil(px * 2 * 2), wd = Math.ceil(h * 0.64), c = document.createElement('canvas'); c.width = wd; c.height = h;
  const g = c.getContext('2d'), r = rng(911 + px * 7 + (hollow ? 3 : 0)), m = h * 0.07, red = '#c4382b', fs = (wd - m * 2) * 0.80;
  const jag = () => (r() - .5) * h * 0.02;
  g.fillStyle = red; g.strokeStyle = red;
  g.font = `700 ${fs}px "Songti SC","STSong",serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (hollow) {
    g.lineWidth = h * 0.045; g.strokeRect(m + g.lineWidth / 2, m + g.lineWidth / 2, wd - m * 2 - g.lineWidth, h - m * 2 - g.lineWidth);
    [...HOME_SEAL].forEach((ch, i) => g.fillText(ch, wd / 2, h / 2 + (i - .5) * fs * 1.02));
  } else {
    g.beginPath(); g.moveTo(m + jag(), m + jag()); g.lineTo(wd - m + jag(), m + jag()); g.lineTo(wd - m + jag(), h - m + jag()); g.lineTo(m + jag(), h - m + jag()); g.closePath(); g.fill();
    g.globalCompositeOperation = 'destination-out';
    [...HOME_SEAL].forEach((ch, i) => g.fillText(ch, wd / 2, h / 2 + (i - .5) * fs * 1.02));
  }
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < h * 1.4; i++) { g.fillStyle = `rgba(0,0,0,${0.15 + r() * 0.5})`; g.beginPath(); g.arc(r() * wd, r() * h, r() * h * 0.02, 0, TAU); g.fill(); }
  sealCache.set(key, c);
  return c;
}
// 上海那方印放哪：上海东南（标签在东北，弧的出处多在球边，不在这儿）；有站停着时上海外面有两道呼吸的红圈（G.alarmR），
// 印顺着同一个方向往外挪到红圈外面，不压着警报
function sealAt(G) {
  const { home, mobile, alarmR } = G, px = mobile ? 11 : 15, h = px * 1.22, w = h * 0.64, ux = 0.655, uy = 0.756;
  let t = mobile ? 28 : 40;
  if (alarmR) while (Math.hypot(ux * t - w, uy * t - h) < alarmR + 3) t += 1;
  return { x: home.x + ux * t, y: home.y + uy * t, px, w, h };
}
function seal(hx, x, y, px, alpha, rot, sc = 1, hollow = false) {
  if (alpha <= 0.01) return;
  const tile = sealTile(px, hollow), dh = px * sc, dw = dh * tile.width / tile.height;
  hx.save(); hx.translate(x, y); hx.rotate(rot || 0); hx.globalAlpha *= alpha;
  hx.drawImage(tile, -dw, -dh, dw * 2, dh * 2);
  hx.restore();
}
const ink = {
  // 预热：常用的印先画好存着，第一次切过来不卡
  warm(dpr, mobile) { const px = mobile ? 11 : 15; sealTile(px, false); sealTile(px, true); },
  id: 'ink', key: '2', group: 'day', zh: '水墨', en: 'Ink Wash', swatch: ['#efe8d8', '#1f1a14', '#c4382b'], accent: ZHU, light: true,
  clear: [0, 0, 0], clearA: 0, stars: { a: 0.75, tint: INKC }, sky: { a: 0.2, tint: INKC, src: 'milkyway.webp' }, ink: true, needsElev: true, needsCoast: true,
  pal: {
    sites: [INKC], bare: [0.55, 0.53, 0.49],      // 各站都是墨色；只有一种颜色时不再往下配
    scan: [0.42, 0.40, 0.37], crawl: [0.50, 0.47, 0.43], warm: [0.61, 0.35, 0.17], bad: ZHU, home: ZHU,     // warm 用赭石：伪装是赭石的壳、淡墨的芯
    cityHuman: INKC, cityBot: [0.43, 0.44, 0.47], gate: [0.12, 0.11, 0.10], gateA: 0.45,
  },
  glow: { dayDim: 0 },
  arc: { w: [5.6, 3.8], wb: [1.8, 0.6], base: 1.4, taper: true, caseA: 0.72, caseC: [0.95, 0.93, 0.88], casePx: 2.2, hold: 1.8, denseW: 1.7 },   // denseW：成串来时弧最多加粗几倍（毛笔不宜太粗）
  rings: { th: 1.8, a: 0.6, dry: 1 },
  trans: { noise: 1 },
  glsl: {
    surface: `
vec4 surface(vec3 n, vec3 v, float sd){
  vec2 ll = lonlat(n);
  float facing = max(dot(n, v), 0.), wash = fbm(n * 3.2), drift = LITE > .5 ? 0. : uTime * 0.0025;
  vec3 paper = vec3(0.950, 0.928, 0.880) - vec3(0.022, 0.024, 0.026) * n3(n * 9.);
  float cd = coastAt(n), pc = max(fwidth(cd), 1e-5), land = smoothstep(pc, -pc, cd);
  // 海：留白；只在岸边用清墨渲一道，往外化开，边上不齐
  float k = exp(-max(cd, 0.) / (0.45 + 0.5 * wash)) * (0.035 + 0.04 * n3(n * 26.)) * (1. - land);
  // 陆：平地几乎留白，山按海拔和背光坡一层淡墨渲染；云雾把山腰断开
  vec3 east = normalize(cross(vec3(0., 1., 0.), n) + 1e-5), north = cross(n, east);
  const float dd = 0.011;                                                             // 差分跨三格：海拔图是 0.25° 双线性插值，跨一格算坡度会出一道道波纹
  float el = elevAt(ll), gE = elevAt(lonlat(normalize(n + east * dd))) - el, gN = elevAt(lonlat(normalize(n + north * dd))) - el;
  vec3 nn = normalize(n - (east * gE + north * gN) / (dd * 6371000.) * 10.);
  const float dr = 0.02;                                                             // 离周围 1° 高出多少：山脊、山峰是正的，盆地是负的
  float around = (elevAt(lonlat(normalize(n + east * dr))) + elevAt(lonlat(normalize(n - east * dr))) + elevAt(lonlat(normalize(n + north * dr))) + elevAt(lonlat(normalize(n - north * dr)))) * .25;
  float ridge = smoothstep(80., 1100., el - around) * smoothstep(200., 1200., el);
  float slope = length(vec2(gE, gN)) / (dd * 6371000.), rid = smoothstep(0.004, 0.028, slope) * smoothstep(100., 1500., el);
  float mt = clamp(ridge * 0.7 + rid * 0.45 + smoothstep(1500., 5000., el) * 0.12, 0., 1.), back = clamp((dot(n, uSun) - dot(nn, uSun)) * 6., 0., 1.);
  float mist = smoothstep(0.50, 0.66, fbm(n * 4.3 + vec3(drift, 0., drift * .4))) * smoothstep(0.05, 0.4, mt);
  k = max(k, (0.02 + 0.30 * mt + 0.18 * back * rid + 0.06 * n3(n * 30.) * mt) * (1. - 0.85 * mist) * land);
  // 夜：海上一遍极淡的清墨渲染，边缘随水化开、干后积一道水痕；陆地只罩一层更淡的，夜主要交给米点
  float sdw = sd + 0.11 * (fbm(n * 3.6) - .5) * 2. + 0.025 * (n3(n * 17.) - .5);   // 渲染的边随水走，参差不齐，不是一条直的明暗线
  float kn = smoothstep(0.03, -0.06, sdw) * ((0.13 + 0.07 * wash + 0.05 * smoothstep(-0.1, -0.6, sd)) * (1. - land) + 0.045 * land)
           + exp(-pow((sdw + 0.012) / 0.012, 2.)) * (0.4 + 0.6 * smoothstep(0.3, 0.6, n3(n * 13.))) * 0.11 * (1. - land);
  float night = smoothstep(0.02, -0.40, sd);
  k = 1. - (1. - k) * (1. - kn);
  vec3 col = mix(paper, vec3(0.16, 0.155, 0.15), clamp(k, 0., 1.));
  // 海岸：一笔淡墨勾线，粗细浓淡沿岸起伏，偶尔干笔断开（飞白）
  float fe = max(fwidth(el), 2.5);                                                   // 按（平滑过的）海拔 0 米线勾，比距离场顺
  if (abs(cd) < 0.45 && abs(el) < fe * 14.) {                                       // 只在真海岸附近：内陆平地上 fwidth 在格子边上会跳，会勾出假线
    float nz = n3(n * 40.), nz2 = n3(n * 8. + 3.), dryb = smoothstep(0.20, 0.45, n3(n * 5.5 + 9.));
    float w = 0.6 + 1.9 * nz * nz2 + 0.5 * nz2;
    float stroke = 1. - smoothstep(w, w + 1.4, abs(el) / fe + (h2(gl_FragCoord.xy * .37) - .5) * 1.4 * (1. - dryb));
    float bleed = exp(-max(el, 0.) / (fe * 4.)) * step(0., el) * (0.03 + 0.04 * nz2);
    col = mix(col, vec3(0.085, 0.08, 0.075), clamp(max(stroke * (0.38 + 0.42 * nz) * mix(0.2, 1., dryb), bleed) * smoothstep(0.02, 0.22, facing), 0., 1.));
  }
  return vec4(col, 1.);
}`,
    // 米点：陆地点阵画成横向的湿墨点，一层层叠上去（积墨）；高处、背光坡点大而浓，平地几乎不点；云雾处留白。
    // 有人来过的地方墨晕开一点；小岛是一粒小墨点
    land: [{
      blend: 'over',
      vs: `
void landV(vec3 n, float facing, float sd, vec2 heat, vec4 at, inout vec3 col, inout float a, inout float size){
  vec3 east = normalize(cross(vec3(0., 1., 0.), n) + 1e-5), north = cross(n, east);
  const float d = 0.011;
  float el = elevAt(lonlat(n)), gE = elevAt(lonlat(normalize(n + east * d))) - el, gN = elevAt(lonlat(normalize(n + north * d))) - el;
  vec3 nn = normalize(n - (east * gE + north * gN) / (d * 6371000.) * 10.);
  const float dr = 0.02;
  float around = (elevAt(lonlat(normalize(n + east * dr))) + elevAt(lonlat(normalize(n - east * dr))) + elevAt(lonlat(normalize(n + north * dr))) + elevAt(lonlat(normalize(n - north * dr)))) * .25;
  float ridge = smoothstep(80., 1100., el - around) * smoothstep(200., 1200., el);
  float slope = length(vec2(gE, gN)) / (d * 6371000.), rid = smoothstep(0.004, 0.028, slope) * smoothstep(150., 1500., el);
  float mt = clamp(ridge * 0.8 + rid * 0.4 + smoothstep(2000., 5500., el) * 0.08, 0., 1.), back = clamp((dot(n, uSun) - dot(nn, uSun)) * 6., 0., 1.);
  float drift = LITE > .5 ? 0. : uTime * 0.0025;
  float mist = smoothstep(0.50, 0.66, fbm(n * 4.3 + vec3(drift, 0., drift * .4))) * smoothstep(0.05, 0.4, mt);
  float hh = h3(n * 997.), w = min(heat.x, 1.), k = min(heat.y, 1.);
  float clump = smoothstep(0.35, 0.75, n3(n * 16.) * .65 + n3(n * 47.) * .35);           // 点成簇，不排成行
  float tone = min(1., mt * 1.45 * (0.7 + 0.8 * back) * (0.55 + 0.9 * clump)) * (1. - 0.9 * mist);
  tone = max(tone, smoothstep(700., 4200., el) * (0.30 + 0.45 * clump) * (1. - 0.9 * mist));   // 白天山也常驻：高处按海拔落米点
  // 夜：不涂一层灰，是陆地上一层层落米点——晨昏线那边稀而淡，越往夜里点得越密越浓（积墨）；边界随笔参差。海不点，留给淡墨渲
  float nt = smoothstep(0.05, -0.45, sd + 0.07 * (n3(n * 4.5) - .5) + 0.03 * (n3(n * 19.) - .5));
  float nclump = smoothstep(0.25, 0.70, n3(n * 11. + 5.) * .6 + n3(n * 37.) * .4);
  float hi = clamp(smoothstep(150., 2000., el) * 0.75 + mt * 0.6, 0., 1.);          // 按地形积墨：山上点得密、墨浓，平原稀而淡，谷地和云雾处留白
  float ntone = nt * (0.38 + 0.62 * hi * nt) * (0.7 + 0.5 * nclump) * (0.85 + 0.3 * n3(n * 7.)) * (1. - 0.85 * mist);
  float pickN = step(hh, nt * (0.30 + 0.62 * hi) * (0.6 + 0.6 * nclump) * (1. - 0.7 * mist));
  float tone0 = tone; tone = max(tone, ntone * pickN);
  float pick = max(step(hh, (0.10 + 0.55 * tone) * (0.35 + 0.9 * clump)), pickN);    // 只点一部分格点，簇里密、簇外稀：不排成行，像一簇簇落笔
  float m = tone * (0.50 + 0.40 * h3(n * 331.)) * pick * step(0.12, tone);
  m = max(m, max(0.55 * w, max(0.26 * k, 0.55 * at.z)));
  col = mix(vec3(0.06, 0.055, 0.05), vec3(0.50, 0.48, 0.45), max(k * 0.8 * (1. - w), pow(1. - tone, 1.3) * 0.85 * (1. - w)) * (0.75 + 0.5 * h3(n * 57.)));   // 淡墨、浓墨相间：淡的多、焦墨只在簇心
  a = clamp(m, 0., 0.85) * smoothstep(0.0, 0.32, facing);
  size = max(uSize, uGap) * (1.3 + 1.9 * max(tone0, tone * 0.5) + 0.5 * w) * (0.55 + 0.9 * h3(n * 123.) * h3(n * 71.)) * mix(1., 0.45, at.z) * (0.82 + 0.18 * smoothstep(0., .5, facing));
  OFF = (vec2(hh, h3(n * 613.)) - .5) * uGapL * 1.8;
}`,
      fs: `vec4 landF(vec2 lp, vec2 pc, vec3 col, float a){
  float r = length(lp * vec2(1.0, 2.7)) * 2. + (n2(pc * 7.3 + col.r * 40.) - .5) * 0.35;   // 横向的米点，边缘毛
  if (r > 1.) discard;
  float m = smoothstep(1., .62, r) * (0.78 + 0.22 * smoothstep(0.55, 0.95, r)) * a;          // 湿墨干了边上积深一点
  return vec4(col * m, m);
}`,
    }],
    // 城市灯：只有大城市落一点淡墨（夜里的米点已经够密，灯不另起颜色，不出白点也不出橙点）
    lights: {
      blend: 'over',
      vs: `void lightV(vec3 n, float b, float night, float facing, inout vec3 col, inout float a, inout float size){ col = vec3(0.30, 0.28, 0.26); a = min(0.45, a * smoothstep(0.35, 0.8, b) * 0.5 * night); size *= 1.2 + 1.6 * b; }`,
      fs: `vec4 lightF(vec2 q, vec3 col, float a){ float r = length(q) * 2.; float m = exp(-pow(r + (n2(q * 4.1 + col.r * 31.) - .5) * .5, 2.) * 3.2) * smoothstep(1., .8, r) * a; if (m < .004) discard; return vec4(col * m, m); }`,
    },
    atmo: null,
    // 光点：墨点（边缘不齐、墨色不匀）；上海是一点朱砂
    glowV: `
void glowV(float role, float x, float y, inout vec3 col, inout float a, inout float size, inout vec2 k){
  if (role < .5)      { a = 0.45 + 0.35 * x + 0.3 * y; size = 6. + 12. * x + 8. * y; }
  else if (role < 1.5) { a = 0.22 + 0.18 * x + 0.2 * y; size = 4. + 6. * x + 5. * y; }
  else if (role < 2.5) { a = 0.92; size = 7. + 5. * x; }
  else if (role < 3.5) { a = 0.75; size = 10.; }
  else if (role < 4.5) { a = 0.9; size = 4.; k.x = 1.; }
  else if (role < 5.5) { a = 0.6; size = 5.; }
  else if (role < 6.5) { a = 0.9; size = 13. + 2. * x; }
  else if (role < 7.5) { a = 1.; size = 4.5; k.x = 1.; }
  else if (role < 8.5) { a = 0.85 * x; size = 3. + 4. * x; }
  else { a = 0.75 * x; size = 26.; k.x = 2.; }
}`,
    glowF: `
vec4 glowF(vec2 q, vec3 col, float a, float role, vec2 k, float seed){
  float r = length(q) * 2., m;
  if (k.x > 1.5) m = exp(-pow((r - .8) / .08, 2.)) * step(.22, fract(sin(floor(atan(q.y, q.x) * 9.) * 91.7) * 4375.85));
  else if (k.x > .5) m = smoothstep(1., .8, r);
  else { float nz = n2(q * 6.2 + seed * 40.); m = smoothstep(0.95, 0.55, r + (nz - .5) * 0.45) * (0.7 + 0.45 * nz); }
  m = clamp(m * a, 0., 1.); if (m < .003) discard;
  return vec4(col * m, m);
}`,
    // 毛笔：边缘毛、越往后越枯（飞白）。真人是湿墨一笔；机器是焦墨的干笔——同样浓，只是丝丝缕缕地露白（飞白），
    // 两边由引擎垫一道纸色的留白（衬底），压在夜面的积墨上也看得见。源头点一粒朱砂（HUD 的 origin）
    arc: `
vec4 arcF(float t, float vs){
  float s = vs * vs, drawn = step(t, uDraw), bot = step(.5, uBot);
  float edge = 1. - smoothstep(0.5, 1.0, abs(vs) + (n2(vec2(t * 70., uSeed)) - .5) * 0.4);
  float dry = bot > .5 ? n2(vec2(t * 16. + uSeed * 7., vs * 6.5 + uSeed)) * .7 + n2(vec2(t * 60. + uSeed, vs * 2.)) * .3   // 干笔的丝：顺着笔走（沿 t 慢、横着快）
                      : n2(vec2(t * 240. + uSeed * 7., vs * 2.4 + uSeed));
  float keep = bot > .5 ? smoothstep(0.18 + 0.2 * t, 0.34 + 0.2 * t, dry + 0.2) : smoothstep(0.16 + 0.55 * t, 0.42 + 0.5 * t, dry + 0.32);
  float a = edge * keep * drawn * (bot > .5 ? 0.95 - 0.15 * t : (0.97 - 0.42 * t)) * (0.85 + 0.15 * uEnergy);
  vec3 P = mix(uCol, vec3(0.085, 0.08, 0.075), bot * 0.9) * a; float A = a;
  for (int i = 0; i < 4; i++) {
    float h = uHead[i]; if (h < 0.) continue;
    float d = h - t, tip = exp(-d * d * 14000.) * exp(-s * 2.) * 0.9;
    P += uHeadC[i] * tip; A += tip;
  }
  if (A > 1.) { P /= A; A = 1.; }
  return vec4(P, A);
}`,
    // 宣纸：深浅不匀的纸色、几个方向的纤维、细颗粒；地球后面一圈极淡的水晕
    post: `
float fbm2(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++){ s += a * n2(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
float fiber(vec2 p, float ang){ vec2 d = vec2(cos(ang), sin(ang)); vec2 r = vec2(dot(p, d), dot(p, vec2(-d.y, d.x))); return smoothstep(0.80, 0.93, n2(r * vec2(0.07, 0.85))); }
vec3 post(sampler2D t, vec2 uv){
  vec4 s = texture(t, uv);
  // 球的外沿：一笔淡墨勾的圆，粗细浓淡沿圈起伏，有几处干笔断开
  vec2 rel = gl_FragCoord.xy - uGlobe.xy; float de = (length(rel) - uGlobe.z) / uGlobe.w, an = atan(rel.y, rel.x);
  float bw = 0.7 + 2.6 * n2(vec2(an * 2.2, 3.1)) * n2(vec2(an * 5.1, 7.7)), dryo = smoothstep(0.22, 0.48, n2(vec2(an * 7.3, 1.9)));
  float ol = (1. - smoothstep(bw, bw + 1.1, abs(de + 0.4 + (h2(gl_FragCoord.xy * .41) - .5) * 0.8))) * mix(0.12, 0.72, dryo);
  if (s.a > 0.996) return mix(s.rgb, vec3(0.10, 0.095, 0.09), ol);                  // 场景不透明的地方不用画背景
  vec2 p = gl_FragCoord.xy / uGlobe.w;
  vec3 bg = vec3(0.937, 0.910, 0.847) + vec3(0.05, 0.045, 0.035) * (fbm2(p * 0.0045 + 3.7) - .5) * 0.9;
  bg -= vec3(0.055, 0.048, 0.034) * (fiber(p, 0.4) + fiber(p + 91., 2.1) * 0.8) * 0.55;
  bg += vec3(0.03) * fiber(p * 1.3 + 47., 1.2);
  bg += (hash(floor(gl_FragCoord.xy)) - .5) * 0.022;
  float d = length(gl_FragCoord.xy - uGlobe.xy) / uGlobe.z;
  bg = mix(bg, vec3(0.47, 0.42, 0.345), 0.05 * (1. - smoothstep(0.98, 1.25, d)));
  return mix(s.rgb + bg * (1. - s.a), vec3(0.10, 0.095, 0.09), ol);
}`,
  },
  hud: {
    font: '"Kaiti SC","STKaiti","Songti SC",serif', mono: '"Kaiti SC","STKaiti",serif',
    st: { ok: [63, 125, 92], slow: [146, 96, 19], down: [168, 50, 42] },
    label: [31, 26, 20], note: 'rgba(90,81,69,.68)', halo: 'rgba(246,242,235,.82)',
    homeLine: 'rgba(31,26,20,.55)', homeText: 'rgba(31,26,20,.95)', homeSub: 'rgba(90,81,69,.62)', homeName: `${PLACE.city} · ${HOST.short}`, homeSize: 14,
    cityHuman: [31, 26, 20], cityBot: [110, 113, 120], cityBurst: [31, 26, 20], cityNum: [90, 81, 69], citySize: 13, pickLine: 'rgba(155,90,43,.75)',
    origin(G, x, y, o) { originMark(G.hx, x, y, o, 'rgba(196,56,43,.95)', 'rgba(242,236,222,.85)'); },   // 来访的源头点一粒朱砂
    markBox(G) {        // 印占的框：globe.js 拿去让弧的出处和城市名避开
      const p = sealAt(G); return [p.x - p.w - 2, p.y - p.h - 2, p.w * 2 + 4, p.h * 2 + 4];
    },
    marks(G) {          // 上海只盖一方印（“上海”）；真人到站时这方印重新按一下（略大、一压就实），被挡下的那一下是空心的朱文印
      const { hx, marks, clockNow, home } = G;
      if (!home.visible) return;
      const m = marks[marks.length - 1], age = m ? clockNow - m.t0 : 1e9, p = sealAt(G);
      const press = age < 0 ? 1 : Math.min(1, age / 170), s = age < 600 ? 1.22 - 0.22 * (1 - Math.pow(1 - press, 3)) : 1;
      seal(hx, p.x, p.y, p.px, 0.94, -0.05, s, !!(m && m.blocked && age < 1600));
    },
  },
  hist: { human: [155, 90, 43], bot: [110, 113, 120], night: [40, 34, 28], nightA: 0.06, axis: 'rgba(31,26,20,.24)', tick: 'rgba(31,26,20,.36)', label: 'rgba(90,81,69,.65)', cursor: '#1f1a14', pastA: [0.85, 0.5], futA: [0.2, 0.12] },
  cssText: `
html[data-style=ink]{--bg:#efe8d8;--surface:#f6f1e6;--ink:#1f1a14;--dim:#5a5145;--faint:#716653;--line:rgba(31,26,20,.10);--accent:#1f1a14;--human:#9b5a2b;--machine:#6e7178;--warm:var(--human);--cold:var(--machine);--bad:#a8322a;--seal:#c4382b;
  --sans:"Kaiti SC","STKaiti","Songti SC",serif;--head:"Songti SC","Kaiti SC",serif;
  --ink2:rgba(31,26,20,.78);--ink3:rgba(31,26,20,.64);--hi:#1f1a14;--cold-h:rgba(110,113,120,.88);--cold-b:#6e7178;--bad-b:#a8322a;--tag:#6e7178;--tag-line:rgba(110,113,120,.32);--shade:239,232,216;--scrim:rgba(36,28,18,.32);--glass:blur(10px) saturate(80%);
  --cap-line:#9b5a2b;--cap-ink:#1f1a14;--cap-shadow:0 0 8px rgba(239,232,216,.95);--cap-w:400;
  --card-bg:rgba(244,238,226,.86);--card-line:rgba(31,26,20,.18);--card-r:0;--card-shadow:3px 3px 0 rgba(31,26,20,.07);
  --ok:#3f7d5c;--slow:#926013;--meter-bg:rgba(31,26,20,.10);--meter:#3f7d5c;
  --btn-line:rgba(31,26,20,.28);--btn-hi:#1f1a14;--btn-bg:rgba(31,26,20,.04);--spd-on:rgba(31,26,20,.08);
  --ui-r:0px;--ui-r-s:0px;--ui-r-win:0px;--ui-surface:rgba(244,238,226,.96);
  --ui-band:color-mix(in srgb,var(--ink) 4%,transparent);--ui-band-hi:color-mix(in srgb,var(--ink) 7%,transparent);
  --ui-edge:color-mix(in srgb,var(--ink) 16%,transparent);--ui-edge-hi:color-mix(in srgb,var(--ink) 30%,transparent);
  --ui-field-bg:color-mix(in srgb,var(--surface) 78%,transparent);--ui-field-line:color-mix(in srgb,var(--ink) 30%,transparent);
  --ui-chip:color-mix(in srgb,var(--ink) 9%,transparent);--ui-shadow:none;
  --ui-halo:0 0 3px var(--bg),0 0 10px var(--bg),0 0 18px var(--bg);
  --ui-scrim-top:linear-gradient(to bottom,color-mix(in srgb,var(--bg) 84%,transparent) 0%,color-mix(in srgb,var(--bg) 74%,transparent) 46%,transparent 100%);
  --ui-accent-bar:var(--seal)}
html[data-style=ink] .ttl b{letter-spacing:.5em}
html[data-style=ink] .clock{font-weight:200}
html[data-style=ink] .flow li i{border-radius:1px}
html[data-style=ink] .flow li:not(.human) i:not(.dg){background:none!important;box-shadow:inset 0 0 0 1px var(--cold)}
html[data-style=ink] .from li i{height:2px;opacity:.28}
html[data-style=ink] .from li .c em{border-radius:1px}
html[data-style=ink] .side h3{letter-spacing:.4em}
html[data-style=ink] .cap .k{color:var(--human);opacity:1;letter-spacing:.5em}
html[data-style=ink] .cap .t{font-size:16px}
html[data-style=ink] .card{backdrop-filter:var(--glass);-webkit-backdrop-filter:var(--glass);border-width:1.5px}
html[data-style=ink] .card .ch b{font-family:"Kaiti SC","STKaiti",serif;font-size:19px;font-weight:600}
html[data-style=ink] .tally .x b{font-weight:600}
@media (max-width:760px){html[data-style=ink] .side h3{letter-spacing:.2em}}
`,
};

export const STYLES = [deep, ink];
export const styleById = id => STYLES.find(s => s.id === id) || deep;
