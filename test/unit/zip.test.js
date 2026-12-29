import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32, zip } from '../../src/lib/zip.js';

test('crc32 matches the published check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.from('')), 0);
});

test('an archive is readable by a real ZIP reader, byte for byte', () => {
  const json = Buffer.from(JSON.stringify({ hello: 'wörld' }), 'utf8');
  const image = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const buf = zip([
    { name: 'botesplit-my-data.json', data: json, date: new Date('2026-12-29T10:00:00Z') },
    { name: 'receipts/7.jpg', data: image, date: new Date('2026-12-28T08:30:00Z') },
  ]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botesplit-zip-'));
  const file = path.join(dir, 'export.zip');
  fs.writeFileSync(file, buf);
  const read = execFileSync('python3', ['-c', `
import json, zipfile
z = zipfile.ZipFile(${JSON.stringify(file)})
assert z.testzip() is None
print(json.dumps({'names': z.namelist(), 'json': z.read('botesplit-my-data.json').decode(), 'image': list(z.read('receipts/7.jpg'))}))
`]).toString();
  fs.rmSync(dir, { recursive: true, force: true });

  const out = JSON.parse(read);
  assert.deepEqual(out.names, ['botesplit-my-data.json', 'receipts/7.jpg']);
  assert.deepEqual(JSON.parse(out.json), { hello: 'wörld' });
  assert.deepEqual(Buffer.from(out.image), image);
});

test('an empty archive is still a valid ZIP', () => {
  const buf = zip([]);
  assert.equal(buf.length, 22);
  assert.equal(buf.readUInt32LE(0), 0x06054b50);
});

test('a date before 1980, which ZIP cannot hold, does not break the archive', () => {
  const buf = zip([{ name: 'a.txt', data: Buffer.from('a'), date: new Date('1970-01-01T00:00:00Z') }]);
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  assert.equal(buf.readUInt16LE(12), (0 << 9) | (1 << 5) | 1);
});
