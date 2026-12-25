// 每个节点独立保存最近一次站点快照。时间统一使用毫秒，由调用方传入。
export function createNodes(nodes, staleAfterMs) {
  if (!Number.isFinite(staleAfterMs) || staleAfterMs <= 0) throw new RangeError('过期时间无效');
  const places = new Map(), snapshots = new Map();
  for (const { id, city, lat, lon } of nodes) {
    if (typeof id !== 'string' || !id.trim() || id.trim() !== id || places.has(id))
      throw new TypeError('节点标识为空、包含首尾空白或重复');
    if (typeof city !== 'string' || !city.trim() || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
        !Number.isFinite(lon) || Math.abs(lon) > 180) throw new RangeError('节点位置无效');
    places.set(id, Object.freeze({ id, city, lat, lon }));
  }
  function place(id) {
    if (!places.has(id)) throw new RangeError('未知节点');
    return places.get(id);
  }

  let current;
  return {
    // 每次切换都生成新凭证，A → B → A 时第一轮 A 的迟到响应也会被拒绝。
    select(id) {
      place(id);
      current = Object.freeze({ id });
      return current;
    },
    accept(selection, { nodeId, sampledAt, sites }) {
      if (!current || selection !== current || nodeId !== current.id) return false;
      if (!Number.isSafeInteger(sampledAt) || sampledAt < 0 ||
          sampledAt <= (snapshots.get(nodeId)?.sampledAt ?? -1) || !Array.isArray(sites)) return false;
      const byName = new Map();
      for (const site of sites) {
        if (typeof site?.name !== 'string' || !site.name.trim() || byName.has(site.name)) return false;
        byName.set(site.name, structuredClone(site));
      }
      snapshots.set(nodeId, { sampledAt, sites: byName });
      return true;
    },
    read(id, now) {
      const node = place(id), snapshot = snapshots.get(id);
      if (!Number.isSafeInteger(now) || now < 0) throw new RangeError('当前时间无效');
      if (!snapshot || snapshot.sampledAt > now) return { node, status: 'unknown', sites: new Map() };
      const status = now - snapshot.sampledAt >= staleAfterMs ? 'stale' : 'online';
      return { node, status, ...structuredClone(snapshot) };
    },
  };
}
