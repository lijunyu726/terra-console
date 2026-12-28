// 只在单击时采样可见弧段。使用屏幕像素，沿用渲染器的投影与遮挡判定。
export function hitArc(arcs, x, y, tolerance, screenPoint) {
  let closest = tolerance * tolerance, match = null;
  for (const arc of arcs) {
    if (arc.fade < 0.2 || !(arc.drawn > 0) || !arc.sample) continue;
    const steps = Math.max(2, Math.ceil(48 * arc.drawn));
    let prev = null;
    for (let i = 0; i <= steps; i++) {
      const next = screenPoint(arc, arc.drawn * i / steps);
      if (prev && next) {
        const dx = next[0] - prev[0], dy = next[1] - prev[1];
        const px = x - prev[0], py = y - prev[1];
        const t = Math.min(1, Math.max(0, (px*dx + py*dy) / (dx*dx + dy*dy || 1)));
        const d = (px - t*dx)**2 + (py - t*dy)**2;
        if (d < closest) { match = arc; closest = d; }
      }
      prev = next;
    }
  }
  return match;
}
