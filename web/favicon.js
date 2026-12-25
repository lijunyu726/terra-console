// 标签页图标：统一使用 PWA 应用图标（studio/icon-192.png）；有站点停机时在右上角叠加红点提醒。
const BASE_ICON = new URL('./studio/icon-192.png', import.meta.url).href;
let link = document.querySelector('link[rel="icon"]');
if (!link) {
  link = document.createElement('link');
  link.rel = 'icon';
  document.head.append(link);
}

let badNow = false;
let badHref = null;

function renderBadIcon() {
  if (badHref) { link.href = badHref; return; }
  const img = new Image();
  img.onload = () => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, 64, 64);
    ctx.beginPath();
    ctx.arc(52, 12, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#e05246';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#05070b';
    ctx.stroke();
    badHref = cv.toDataURL('image/png');
    if (badNow) link.href = badHref;
  };
  img.src = BASE_ICON;
}

export function setFavicon(patch = {}) {
  if ('bad' in patch) badNow = !!patch.bad;
  if (badNow) renderBadIcon();
  else {
    link.type = 'image/png';
    link.href = BASE_ICON;
  }
}

setFavicon({ bad: false });
