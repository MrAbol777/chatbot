'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractDocument, buildDocumentContext } = require('./document-text');

function pdfWithText(text) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(body, 'ascii');
}

test('extracts PDF text with page numbers and rejects a scanned PDF', async () => {
  const result = await extractDocument({ originalname: 'lesson.pdf', buffer: pdfWithText('Hello from a readable document page') });
  assert.equal(result.pageCount, 1);
  assert.match(result.pages[0].text, /Hello from a readable document page/);
  await assert.rejects(extractDocument({ originalname: 'scan.pdf', buffer: pdfWithText('') }), { code: 'DOCUMENT_NO_TEXT' });
});

test('accepts UTF-8 Persian text, rejects binary and wrong PDF signatures', async () => {
  const result = await extractDocument({ originalname: 'یادداشت.txt', buffer: Buffer.from('این متن فارسی برای بررسی فایل متنی است.') });
  assert.equal(result.pages[0].page, 1);
  assert.match(result.pages[0].text, /فارسی/);
  await assert.rejects(extractDocument({ originalname: 'bad.md', buffer: Buffer.from([0xff, 0xfe, 0]) }), { code: 'DOCUMENT_ENCODING_UNSUPPORTED' });
  await assert.rejects(extractDocument({ originalname: 'bad.pdf', buffer: Buffer.from('not a pdf') }), { code: 'DOCUMENT_TYPE_UNSUPPORTED' });
});

test('document context cites pages, bounds ordinary questions, and labels partial evidence', () => {
  const documents = [{ documentId: 'd1', name: 'درس.pdf', pageCount: 2, pages: [
    { page: 1, text: 'اول ' + 'الف '.repeat(8000) },
    { page: 2, text: 'دوم ' + 'گیاه '.repeat(8000) }
  ] }];
  const context = buildDocumentContext(documents, 'گیاه چیست؟');
  assert.ok(context.chars <= 24_000);
  assert.match(context.block, /partial="true"/);
  assert.ok(context.block.includes('درس.pdf، صفحه 2'));
  assert.deepEqual(context.documents, [{ documentId: 'd1', name: 'درس.pdf', pageCount: 2 }]);
});

test('legacy Latin-1-decoded Persian filenames are readable in document context', () => {
  const name = 'قرارداد-نرم‌افزار.txt';
  const storedName = Buffer.from(name, 'utf8').toString('latin1');
  const context = buildDocumentContext([{
    documentId: 'd1', name: storedName, pageCount: 1,
    pages: [{ page: 1, text: 'متن قرارداد' }]
  }], 'این چیست؟');
  assert.match(context.block, /قرارداد-نرم‌افزار\.txt، صفحه 1/);
  assert.equal(context.documents[0].name, name);
});
