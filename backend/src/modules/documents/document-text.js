'use strict';

const path = require('node:path');

const MAX_PDF_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_PAGES = 20;
const MAX_EXTRACTED_CHARS = 120_000;
const MAX_DOCUMENTS_PER_TURN = 3;
const CONTEXT_CHARS = 24_000;
const SUMMARY_CONTEXT_CHARS = 128_000;

const fail = (code, message, statusCode = 400) => Object.assign(new Error(message), { code, statusCode });
const cleanName = (name) => String(name || 'فایل').replace(/[\x00-\x1f\x7f<>\\/]/g, ' ').trim().slice(0, 180) || 'فایل';

// Busboy (used by multer) decodes multipart filename parameters as Latin-1 by
// default, while browsers send UTF-8 bytes. Preserve already decoded Unicode
// and genuine Latin-1 names when the bytes are not valid UTF-8.
const decodeUploadName = (name) => {
  const raw = String(name || '');
  if ([...raw].some((character) => character.codePointAt(0) > 0xff)) return raw;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(raw, 'latin1')); }
  catch { return raw; }
};
const normalizeDocumentName = (name) => cleanName(decodeUploadName(name));

function detectFormat(file) {
  const name = normalizeDocumentName(file?.originalname);
  const extension = name.toLowerCase().match(/\.(pdf|txt|md)$/)?.[1];
  if (!extension) throw fail('DOCUMENT_TYPE_UNSUPPORTED', 'فقط PDF متنی، TXT و Markdown پشتیبانی می‌شوند.');
  const data = file?.buffer;
  if (!Buffer.isBuffer(data) || data.length === 0) throw fail('DOCUMENT_EMPTY', 'فایل خالی است.');
  if (extension === 'pdf') {
    if (data.length > MAX_PDF_BYTES) throw fail('DOCUMENT_TOO_LARGE', 'حجم PDF بیشتر از ۸ مگابایت است.', 413);
    if (data.subarray(0, 5).toString('ascii') !== '%PDF-') throw fail('DOCUMENT_TYPE_UNSUPPORTED', 'ساختار PDF معتبر نیست.');
    return { name, mimeType: 'application/pdf' };
  }
  if (data.length > MAX_TEXT_BYTES) throw fail('DOCUMENT_TOO_LARGE', 'حجم فایل متنی بیشتر از ۱ مگابایت است.', 413);
  return { name, mimeType: extension === 'md' ? 'text/markdown' : 'text/plain' };
}

function normalizedText(value) {
  return String(value || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
}

async function extractDocument(file) {
  const format = detectFormat(file);
  let pages;
  if (format.mimeType === 'application/pdf') {
    let pdf;
    let task;
    let timer;
    try {
      const parse = async () => {
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        task = pdfjs.getDocument({
          data: new Uint8Array(file.buffer), isEvalSupported: false, useSystemFonts: false,
          standardFontDataUrl: path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + path.sep
        });
        pdf = await task.promise;
        if (pdf.numPages > MAX_PAGES) throw fail('DOCUMENT_TOO_MANY_PAGES', 'PDF باید حداکثر ۲۰ صفحه باشد.');
        const extractedPages = [];
        for (let number = 1; number <= pdf.numPages; number += 1) {
          const page = await pdf.getPage(number);
          const content = await page.getTextContent();
          const text = normalizedText(content.items.map((item) => `${item.str || ''}${item.hasEOL ? '\n' : ' '}`).join(''));
          extractedPages.push({ page: number, text });
        }
        return extractedPages;
      };
      pages = await Promise.race([
        parse(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            void task?.destroy?.().catch(() => undefined);
            reject(fail('DOCUMENT_PARSE_TIMEOUT', 'خواندن PDF بیش از حد طول کشید.'));
          }, 20_000);
        })
      ]);
    } catch (error) {
      if (error?.code) throw error;
      if (error?.name === 'PasswordException') throw fail('DOCUMENT_PASSWORD_PROTECTED', 'PDF رمزدار پشتیبانی نمی‌شود.');
      throw fail('DOCUMENT_UNREADABLE', 'متن این PDF قابل خواندن نیست.');
    } finally {
      clearTimeout(timer);
      await pdf?.destroy?.().catch(() => undefined);
    }
  } else {
    let decoded;
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer);
    } catch {
      throw fail('DOCUMENT_ENCODING_UNSUPPORTED', 'فایل متنی باید با UTF-8 ذخیره شده باشد.');
    }
    if (decoded.includes('\0')) throw fail('DOCUMENT_TYPE_UNSUPPORTED', 'این فایل متنی معتبر نیست.');
    pages = [{ page: 1, text: normalizedText(decoded.replace(/^\uFEFF/, '')) }];
  }
  const chars = pages.reduce((sum, page) => sum + page.text.length, 0);
  if (chars === 0) throw fail('DOCUMENT_NO_TEXT', format.mimeType === 'application/pdf'
    ? 'متن قابل خواندن پیدا نشد؛ PDF اسکن‌شده فعلاً پشتیبانی نمی‌شود.'
    : 'فایل متنی خالی است.');
  if (chars > MAX_EXTRACTED_CHARS) throw fail('DOCUMENT_TEXT_TOO_LONG', 'متن فایل بیش از حد طولانی است.');
  return { ...format, sizeBytes: file.buffer.length, pageCount: pages.length, chars, pages };
}

const fold = (value) => String(value || '').toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\u064b-\u065f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const words = (value) => fold(value).split(/\s+/).filter((word) => word.length > 2);
const SUMMARY_RE = /خلاصه|جمع[‌ ]بندی|summari[sz]e|overview|مرور کلی|کل (?:فایل|سند|متن)/i;

function buildDocumentContext(documents, question) {
  if (!documents.length) return { block: '', chars: 0, documents: [] };
  const entries = documents.flatMap((document) => document.pages.map((page) => ({
    id: document.documentId,
    name: normalizeDocumentName(document.name),
    page: page.page,
    text: normalizedText(page.text)
  }))).filter((entry) => entry.text);
  const fullChars = entries.reduce((sum, entry) => sum + entry.text.length + entry.name.length + 40, 0);
  const budget = SUMMARY_RE.test(question) ? SUMMARY_CONTEXT_CHARS : CONTEXT_CHARS;
  let selected = entries;
  if (fullChars > budget && !SUMMARY_RE.test(question)) {
    const terms = [...new Set(words(question))];
    const scored = entries.map((entry, index) => {
      const text = fold(entry.text);
      const score = terms.reduce((sum, term) => sum + (text.includes(term) ? 1 : 0), 0);
      return { ...entry, index, score };
    });
    selected = scored.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, Math.max(1, Math.min(8, Math.ceil(budget / 3000))));
  }
  let remaining = budget;
  const parts = [];
  let clipped = false;
  for (const entry of selected) {
    const heading = `[${entry.name}، صفحه ${entry.page}]\n`;
    if (remaining <= heading.length + 100) break;
    const body = entry.text.slice(0, remaining - heading.length - 2).replace(/</g, '‹').replace(/>/g, '›');
    if (body.length < entry.text.length) clipped = true;
    parts.push(`${heading}${body}`);
    remaining -= heading.length + body.length + 2;
  }
  const hasUnreadablePages = documents.some((document) => document.pages.some((page) => !normalizedText(page.text)));
  const truncated = clipped || parts.length < selected.length || selected.length < entries.length || hasUnreadablePages;
  return {
    block: `<user_documents${truncated ? ' partial="true"' : ''}>\n${parts.join('\n\n')}\n</user_documents>`,
    chars: budget - remaining,
    truncated,
    documents: documents.map(({ documentId, name, pageCount }) => ({ documentId, name: normalizeDocumentName(name), pageCount }))
  };
}

module.exports = { MAX_PDF_BYTES, MAX_TEXT_BYTES, MAX_PAGES, MAX_DOCUMENTS_PER_TURN, extractDocument, buildDocumentContext, normalizeDocumentName, fail };
