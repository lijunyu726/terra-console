"""MaxMind DB（.mmdb）读取器，只用标准库。traffic.py 用它查 DB-IP City Lite / ASN Lite。

格式见 https://maxmind.github.io/MaxMind-DB/ ：文件 = 二叉搜索树 + 16 个 0 字节 + 数据区 + 元数据。
用 mmap 打开，查询时只读走到的那几个节点和那一条记录，常驻内存很小。
同一条记录（同一座城市）会被很多 IP 共用，按数据区偏移缓存解码结果。
"""
import ipaddress
import mmap
import struct

_META_MARKER = b"\xab\xcd\xefMaxMind.com"


class Reader:
    def __init__(self, path):
        self._fh = open(path, "rb")
        self._buf = mmap.mmap(self._fh.fileno(), 0, access=mmap.ACCESS_READ)
        at = self._buf.rfind(_META_MARKER, max(0, len(self._buf) - 128 * 1024))
        if at < 0:
            self.close()
            raise ValueError("不是 MaxMind DB 文件：" + path)
        meta_start = at + len(_META_MARKER)
        self.metadata, _ = self._decode(meta_start, meta_start)
        self._nodes = self.metadata["node_count"]
        self._rsize = self.metadata["record_size"]
        if self._rsize not in (24, 28, 32):
            raise ValueError("不支持的 record_size：%s" % self._rsize)
        self._node_bytes = self._rsize // 4
        self._data_start = self._nodes * self._node_bytes + 16
        self._v6 = self.metadata["ip_version"] == 6
        self._v4_start = None
        self._cache = {}

    def close(self):
        self._buf.close()
        self._fh.close()

    # ---- 搜索树 ----
    def _record(self, node, bit):
        o = node * self._node_bytes
        b = self._buf
        if self._rsize == 24:
            o += bit * 3
            return (b[o] << 16) | (b[o + 1] << 8) | b[o + 2]
        if self._rsize == 28:
            mid = b[o + 3]
            if bit == 0:
                return ((mid & 0xF0) << 20) | (b[o] << 16) | (b[o + 1] << 8) | b[o + 2]
            return ((mid & 0x0F) << 24) | (b[o + 4] << 16) | (b[o + 5] << 8) | b[o + 6]
        o += bit * 4
        return int.from_bytes(b[o:o + 4], "big")

    def _ipv4_start(self):
        if self._v4_start is None:
            node = 0
            if self._v6:
                for _ in range(96):
                    if node >= self._nodes:
                        break
                    node = self._record(node, 0)
            self._v4_start = node
        return self._v4_start

    def get(self, ip):
        """返回 ip 对应的记录（dict），查不到返回 None。ip 认不出抛 ValueError。"""
        addr = ipaddress.ip_address(ip)
        if addr.version == 6 and not self._v6:
            return None
        packed = addr.packed
        bits = len(packed) * 8
        node = self._ipv4_start() if addr.version == 4 else 0
        i = 0
        while i < bits and node < self._nodes:
            bit = (packed[i >> 3] >> (7 - (i & 7))) & 1
            node = self._record(node, bit)
            i += 1
        if node <= self._nodes:
            return None  # == node_count 表示没有数据；< node_count 说明树走完了还没到叶子（不应出现）
        off = self._data_start + (node - self._nodes - 16)
        hit = self._cache.get(off)
        if hit is None:
            hit, _ = self._decode(off, self._data_start)
            if len(self._cache) > 50000:
                self._cache.clear()
            self._cache[off] = hit
        return hit

    # ---- 数据区解码 ----
    def _decode(self, off, base):
        b = self._buf
        ctrl = b[off]
        off += 1
        typ = ctrl >> 5
        if typ == 1:  # 指针
            ss = (ctrl >> 3) & 0x3
            v = ctrl & 0x7
            if ss == 0:
                p = (v << 8) | b[off]
                off += 1
            elif ss == 1:
                p = ((v << 16) | (b[off] << 8) | b[off + 1]) + 2048
                off += 2
            elif ss == 2:
                p = ((v << 24) | (b[off] << 16) | (b[off + 1] << 8) | b[off + 2]) + 526336
                off += 3
            else:
                p = int.from_bytes(b[off:off + 4], "big")
                off += 4
            val, _ = self._decode(base + p, base)
            return val, off
        if typ == 0:  # 扩展类型
            typ = 7 + b[off]
            off += 1
        size = ctrl & 0x1F
        if size >= 29:
            if size == 29:
                size = 29 + b[off]
                off += 1
            elif size == 30:
                size = 285 + ((b[off] << 8) | b[off + 1])
                off += 2
            else:
                size = 65821 + ((b[off] << 16) | (b[off + 1] << 8) | b[off + 2])
                off += 3
        if typ == 2:
            return b[off:off + size].decode("utf-8", "replace"), off + size
        if typ == 7:
            out = {}
            for _ in range(size):
                k, off = self._decode(off, base)
                v, off = self._decode(off, base)
                out[k] = v
            return out, off
        if typ == 11:
            arr = []
            for _ in range(size):
                v, off = self._decode(off, base)
                arr.append(v)
            return arr, off
        if typ == 3:  # double
            return struct.unpack(">d", b[off:off + 8])[0], off + 8
        if typ == 15:  # float
            return struct.unpack(">f", b[off:off + 4])[0], off + 4
        if typ in (5, 6, 9, 10):  # 无符号整数
            return int.from_bytes(b[off:off + size], "big"), off + size
        if typ == 8:  # int32
            return int.from_bytes(b[off:off + size], "big", signed=True) if size == 4 else int.from_bytes(b[off:off + size], "big"), off + size
        if typ == 14:
            return bool(size), off
        if typ == 4:
            return bytes(b[off:off + size]), off + size
        if typ in (12, 13):
            return None, off
        raise ValueError("未知的数据类型 %d @ %d" % (typ, off))
