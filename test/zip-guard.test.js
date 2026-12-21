const test = require('node:test');
const assert = require('node:assert/strict');
const Excel = require('../public/vendor/exceljs.min.js');
const Zip = require('../public/zip-guard.js');
test('a generated workbook passes archive limits', async () => {
  const w = new Excel.Workbook(); w.addWorksheet('납품').addRow(['품목', '원두']);
  const b = await w.xlsx.writeBuffer();
  assert.equal(Zip.validate(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), true);
});
test('invalid archives and excessive declared sizes are rejected', async () => {
  assert.throws(() => Zip.validate(new ArrayBuffer(30)));
  const w = new Excel.Workbook(); w.addWorksheet('납품').addRow(['품목']);
  const b = await w.xlsx.writeBuffer(), bytes = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), v = new DataView(bytes);
  const end = bytes.byteLength - 22, central = v.getUint32(end + 16, true);
  v.setUint32(central + 24, 12000001, true);
  assert.throws(() => Zip.validate(bytes));
});
