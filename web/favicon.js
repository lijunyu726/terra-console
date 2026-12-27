// 标签页图标：统一使用 Demo 原写实地球精确沿球缘裁切的透明圆球 PNG；站点异常时在右上角叠加告警红点
export const FAVICON_URL = 'terra-favicon.png?v=1';

const BAD_COLOR = {
  deep: '#ef6a5a',
  ink: '#a8322a',
};

const cur = { style: 'deep', bad: false };
const badCache = new Map();
let link = null;
let appliedHref = '';
let baseImg = null;
let baseState = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
let renderSeq = 0;

function resolveIconUrl() {
  try {
    return new URL(FAVICON_URL, import.meta.url).href;
  } catch {
    return FAVICON_URL;
  }
}

function ensureLink() {
  if (typeof document === 'undefined') return null;
  link ||= document.querySelector('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.append(link);
  }
  return link;
}

function applyHref(href, type = 'image/png') {
  const el = ensureLink();
  if (!el) return;
  if (appliedHref === href && el.type === type && el.getAttribute('href') === href) return;
  el.type = type;
  el.href = href;
  appliedHref = href;
}

// 告警态通过同源 Canvas 在透明地球 PNG 右上角镂空描边并绘制红点，输出 data:image/png（符合 CSP img-src 'self' data:）
function renderBadPng(style) {
  const key = style === 'ink' ? 'ink' : 'deep';
  const cached = badCache.get(key);
  if (cached) return cached;

  const size = Math.max(64, Math.min(128, baseImg?.naturalWidth || 128));
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  if (baseState === 'ready' && baseImg) {
    ctx.drawImage(baseImg, 0, 0, size, size);
  } else {
    // 底图加载失败时的兜底深色圆球，确保告警红点依然可见
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * (30 / 64), 0, Math.PI * 2);
    ctx.fillStyle = key === 'ink' ? '#2a2620' : '#141413';
    ctx.fill();
  }

  const bx = size * (51 / 64);
  const by = size * (13 / 64);
  const rOut = size * (12 / 64);
  const rDot = size * (9 / 64);

  // 透明镂空缝隙隔开球体与红点，适配深浅色浏览器标签栏
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(bx, by, rOut, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(bx, by, rDot, 0, Math.PI * 2);
  ctx.fillStyle = BAD_COLOR[key];
  ctx.fill();

  try {
    const url = canvas.toDataURL('image/png');
    if (baseState === 'ready') badCache.set(key, url);
    return url;
  } catch {
    return null;
  }
}

function loadBaseImage() {
  if (baseState === 'ready' || baseState === 'loading') return;
  baseState = 'loading';
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    if (baseImg !== img) return;
    baseState = 'ready';
    badCache.clear();
    // 仅在当前仍为告警态时用最新状态重绘，防止过期回调覆盖
    if (cur.bad) syncFavicon();
  };
  img.onerror = () => {
    if (baseImg !== img) return;
    baseState = 'error';
    if (cur.bad) syncFavicon();
  };
  baseImg = img;
  img.src = resolveIconUrl();
}

function syncFavicon() {
  const seq = ++renderSeq;
  if (typeof document === 'undefined') return;
  if (!cur.bad) {
    applyHref(FAVICON_URL, 'image/png');
    return;
  }
  if (baseState === 'ready' || baseState === 'error') {
    const png = renderBadPng(cur.style);
    if (seq !== renderSeq) return;
    applyHref(png || FAVICON_URL, 'image/png');
    return;
  }
  // 底图尚未就绪时保持显示版本化 PNG，待 onload 后无缝切换为红点态
  applyHref(FAVICON_URL, 'image/png');
  loadBaseImage();
}

export function setFavicon(o = {}) {
  const prevBad = cur.bad;
  if (o && typeof o === 'object') {
    if ('style' in o && o.style) cur.style = o.style;
    if ('bad' in o) cur.bad = !!o.bad;
  }
  // 告警重新触发且此前加载失败时允许重新尝试一次，避免永久卡在兜底态
  if (!prevBad && cur.bad && baseState === 'error') baseState = 'idle';
  syncFavicon();
}

if (typeof document !== 'undefined') {
  const existing = document.querySelector('link[rel="icon"]');
  if (existing && existing.getAttribute('href') === FAVICON_URL && existing.type === 'image/png') {
    link = existing;
    appliedHref = FAVICON_URL;
  } else {
    syncFavicon();
  }
}
