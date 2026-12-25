"""把 web/elev.bin（1440×721 的 Int16 海拔，米）重排成 web/elev-d.bin，内容无损。

每一行按经度做差分（相邻格海拔接近，差值多是小数字），再把低字节和高字节分开存：
gzip 后从 1.69 MB 降到 1.26 MB。globe.js 的 unpackElev() 负责还原。
用法：python3 tools/globe/elev_pack.py path/to/elev.bin   # 输出写到 web/elev-d.bin
"""
import array
import pathlib
import sys

NX, NY = 1440, 721
src = pathlib.Path(sys.argv[1])
out = pathlib.Path(__file__).resolve().parents[2] / 'web' / 'elev-d.bin'

e = array.array('h')
e.frombytes(src.read_bytes())
assert len(e) == NX * NY, len(e)
lo, hi = bytearray(NX * NY), bytearray(NX * NY)
for y in range(NY):
    p = 0
    for x in range(NX):
        i = y * NX + x
        d = (e[i] - p) & 0xffff
        lo[i], hi[i] = d & 0xff, d >> 8
        p = e[i]
out.write_bytes(bytes(lo) + bytes(hi))
print(out, out.stat().st_size)
