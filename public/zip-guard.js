/* Bound XLSX archives before passing them to the browser workbook reader. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BrewZip = factory();
})(globalThis, function () {
  'use strict';
  function validate(buffer) {
    const v = new DataView(buffer), n = v.byteLength;
    const invalid = () => { throw new Error('지원하지 않거나 너무 큰 엑셀 파일입니다. 새 양식으로 다시 저장해 주세요.'); };
    if (n < 22 || n > 3000000) invalid();
    let end = -1;
    for (let i = n - 22; i >= Math.max(0, n - 65557); i--) {
      if (v.getUint32(i, true) === 0x06054b50 && i + 22 + v.getUint16(i + 20, true) === n) { end = i; break; }
    }
    if (end < 0 || v.getUint16(end + 4, true) || v.getUint16(end + 6, true)) invalid();
    const count = v.getUint16(end + 10, true), size = v.getUint32(end + 12, true), offset = v.getUint32(end + 16, true);
    if (!count || count > 400 || count !== v.getUint16(end + 8, true) || offset + size !== end) invalid();
    let p = offset, total = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > end || v.getUint32(p, true) !== 0x02014b50) invalid();
      const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
      const compressed = v.getUint32(p + 20, true), expanded = v.getUint32(p + 24, true);
      const local = v.getUint32(p + 42, true);
      if ((flags & 1) || ![0, 8].includes(method) || expanded > 12000000 || compressed > n || local + 30 > offset || v.getUint32(local, true) !== 0x04034b50) invalid();
      total += expanded;
      p += 46 + v.getUint16(p + 28, true) + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
      if (p > end || total > 25000000) invalid();
    }
    if (p !== end) invalid();
    return true;
  }
  return { validate };
});
