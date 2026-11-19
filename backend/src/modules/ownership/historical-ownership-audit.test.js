'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runHistoricalOwnershipAudit, createReadOnlyQuery } = require('./historical-ownership-audit');

// Read-only audit over a tiny in-memory table set. No database, no files, no network.

const C1 = '11111111-1111-4111-8111-111111111111'; // one holder
const C2 = '22222222-2222-4222-8222-222222222222'; // two holders
const C3 = '33333333-3333-4333-8333-333333333333'; // already registered
const IMG = {
  clean: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  contaminated: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  shared: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  none: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  missing: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
};
const msg = (role, id) => JSON.stringify([{ role, images: [{ url: `/api/uploads/images/${id}` }] }]);

const ORPHAN = 'ffffffff-ffff-4fff-8fff-ffffffffffff'; // memory document, no conversation rows, no registry row
const MEM_SINGLE = C1; // memory document of a single-holder conversation
const MEM_AMBIG = C2; // memory document of a several-holder conversation
const MEM_REGISTERED = C3; // memory document of a registered conversation

const GHOST = 'a0a0a0a0-0000-4000-8000-000000000000'; // a record whose file does not exist
const defaultRecords = () => [
  { image_id: IMG.clean, storage_key: `${IMG.clean}.png`, status: 'active' },
  { image_id: GHOST, storage_key: `${GHOST}.png`, status: 'active' }
];

function makeDb({ noRegistries = false, records = defaultRecords() } = {}) {
  const rows = [
    { id: 1, user_id: 'u1', conversation_id: C1, messages: msg('user', IMG.clean) },
    { id: 2, user_id: 'u1', conversation_id: C2, messages: msg('user', IMG.contaminated) },
    { id: 3, user_id: 'u2', conversation_id: C2, messages: msg('assistant', IMG.shared) },
    { id: 4, user_id: 'u1', conversation_id: C3, messages: msg('user', IMG.shared) },
    { id: 5, user_id: 'u1', conversation_id: 'default', messages: JSON.stringify([]) },
    { id: 6, user_id: 'u3', conversation_id: C1.replace(/1/g, '9'), messages: msg('user', IMG.missing) },
    { id: 7, user_id: 'u1', conversation_id: C1, messages: 'not json' }
  ];
  const statements = [];
  return {
    statements,
    async query(sql, params = []) {
      statements.push(String(sql));
      if (/^SELECT COUNT\(\*\) AS n, MAX\(/.test(sql) || /^SELECT COUNT\(\*\) AS n FROM (conversation_owners|uploaded_images)$/.test(sql)) {
        if (noRegistries && /conversation_owners|uploaded_images/.test(sql)) throw Object.assign(new Error('no such table'), { code: 'ER_NO_SUCH_TABLE', errno: 1146 });
        return [[{ n: rows.length, max_id: 7, max_updated: null }]];
      }
      if (/^SELECT conversation_id, COUNT\(DISTINCT user_id\) AS holders FROM app_conversations WHERE conversation_id IN/.test(sql)) {
        const wanted = new Set(params[0]);
        const groups = new Map();
        for (const r of rows) if (wanted.has(String(r.conversation_id).toLowerCase())) groups.set(r.conversation_id, (groups.get(r.conversation_id) || new Set()).add(r.user_id));
        return [[...groups].map(([conversation_id, users]) => ({ conversation_id, holders: users.size }))];
      }
      if (/ AS audit_cursor,/.test(sql)) return [[]];
      if (noRegistries && /FROM (conversation_owners|uploaded_images)/.test(sql)) throw Object.assign(new Error('missing registry'), { code: 'ER_NO_SUCH_TABLE', errno: 1146 });
      if (/^SELECT DISTINCT conversation_id FROM/.test(sql)) return [[]];
      if (/^SELECT conversation_id, owner_user_id, status, claim_source FROM conversation_owners WHERE scope_user_id/.test(sql)) return [[]];
      if (/FROM app_conversations WHERE conversation_id > \?/.test(sql)) {
        const after = params[0];
        const groups = new Map();
        for (const r of rows) {
          if (String(r.conversation_id) <= after) continue;
          const g = groups.get(r.conversation_id) || { conversation_id: r.conversation_id, users: new Set() };
          g.users.add(r.user_id);
          groups.set(r.conversation_id, g);
        }
        const list = [...groups.values()].sort((a, b) => (a.conversation_id < b.conversation_id ? -1 : 1)).slice(0, params[1])
          .map((g) => ({ conversation_id: g.conversation_id, holders: g.users.size, only_user: [...g.users].sort()[0] }));
        return [list];
      }
      const noTable = () => Object.assign(new Error('no such table'), { code: 'ER_NO_SUCH_TABLE', errno: 1146 });
      if (/^SELECT status, claim_source, COUNT\(\*\) AS n FROM conversation_owners/.test(sql)) {
        if (noRegistries) throw noTable();
        return [[{ status: 'active', claim_source: 'first_use', n: 1 }, { status: 'tombstone', claim_source: 'deleted_owner', n: 2 }, { status: 'quarantined', claim_source: 'prior_use_evidence', n: 1 }]];
      }
      if (/^SELECT conversation_id, status, claim_source FROM conversation_owners/.test(sql)) {
        return [params[0].filter((id) => id === C3).map((id) => ({ conversation_id: id, status: 'active', claim_source: 'first_use' }))];
      }
      if (/^SELECT conversation_id, status FROM conversation_owners/.test(sql)) {
        const ids = params[0];
        return [ids.filter((id) => id === C3).map((id) => ({ conversation_id: id, status: 'active' }))];
      }
      if (/FROM conversation_documents WHERE conversation_id > \?/.test(sql)) {
        const docs = [MEM_SINGLE, MEM_AMBIG, MEM_REGISTERED, ORPHAN].sort().filter((id) => id > params[0]).slice(0, params[1]);
        return [docs.map((conversation_id) => ({ conversation_id }))];
      }
      if (/^SELECT status, COUNT\(\*\) AS n FROM uploaded_images/.test(sql)) {
        if (noRegistries) throw noTable();
        return [[{ status: 'active', n: 2 }, { status: 'pending', n: 1 }]];
      }
      if (/FROM uploaded_images WHERE status = 'pending'/.test(sql)) return [[{ n: 1 }]];
      if (/^SELECT image_id, storage_key, status FROM uploaded_images WHERE image_id > \?/.test(sql)) {
        return [records.filter((r) => r.image_id > params[0]).sort((a, b) => (a.image_id < b.image_id ? -1 : 1)).slice(0, params[1])];
      }
      if (/FROM app_conversations WHERE id > \?/.test(sql)) {
        return [rows.filter((r) => r.id > params[0]).slice(0, params[1])];
      }
      throw new Error(`unexpected statement: ${sql}`);
    }
  };
}

// A file API over a name list. Names listed in `files` exist as regular files; `links` are symlinks;
// `dirs` are directories; `denied` raise EACCES. realpath resolves the root to itself.
const fsApi = (names, { files = names, links = [], dirs = [], denied = [] } = {}) => {
  const has = (list, full) => list.some((n) => full.endsWith(`/${n}`) || full.endsWith(`\\${n}`));
  return {
    readdir: async () => names,
    realpath: async (p) => p,
    lstat: async (full) => {
      if (has(denied, full)) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      if (has(links, full)) return { isSymbolicLink: () => true, isFile: () => false, size: 10 };
      if (has(dirs, full)) return { isSymbolicLink: () => false, isFile: () => false, size: 0 };
      if (has(files, full)) return { isSymbolicLink: () => false, isFile: () => true, size: 10 };
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    }
  };
};

test('the audit sends SELECT statements only and refuses anything else', async () => {
  const db = makeDb();
  const select = createReadOnlyQuery({ query: async () => [[]] });
  for (const sql of ['DELETE FROM app_conversations', 'UPDATE app_users SET x=1', 'INSERT INTO conversation_owners VALUES (1)', 'DROP TABLE t', '  -- x\nSELECT 1', 'SET @a=1']) {
    await assert.rejects(() => select(sql), /only runs SELECT/);
  }
  await runHistoricalOwnershipAudit({ db, uploadsDir: '/u', fsApi: fsApi([]) });
  assert.ok(db.statements.length > 0);
  assert.ok(db.statements.every((s) => /^\s*SELECT\b/i.test(s)));
});

test('conversations are sorted into registered, single-holder, ambiguous and user-local', async () => {
  const { report } = await runHistoricalOwnershipAudit({ db: makeDb(), batchSize: 10 });
  assert.equal(report.readOnly, true);
  assert.equal(report.conversations.localIdConversations, 1);
  assert.equal(report.conversations.globalIds, 4);
  assert.equal(report.conversations.registered.active, 1);
  assert.equal(report.conversations.unregisteredAmbiguous, 1);
  assert.equal(report.conversations.unregisteredSingleHolder, 2);
});

test('images are matched with chat references: reliable, contaminated, several candidates, none, missing', async () => {
  const names = [IMG.clean, IMG.contaminated, IMG.shared, IMG.none].map((id) => `${id}.png`).concat(['readme.txt', '../x.png']);
  const { report } = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names), batchSize: 10 });
  assert.equal(report.images.filesOnDisk, 4);
  assert.deepEqual(report.images.oneCandidateOwner, { reliable: 1, contaminated: 0 + 1 });
  assert.equal(report.images.multipleCandidateOwners, 1);
  assert.equal(report.images.filesWithNoReference, 1);
  assert.equal(report.images.referencedButMissingFromDisk, 1);
});

test('the report holds masked examples only; real ids appear only when explicitly requested', async () => {
  const names = [IMG.shared, IMG.none, IMG.clean].map((id) => `${id}.png`);
  const plain = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names) });
  const text = JSON.stringify(plain);
  for (const secret of [C1, C2, IMG.none, IMG.shared, 'u1', 'u2']) assert.equal(text.includes(secret), false, `leaked ${secret}`);
  assert.equal(plain.candidates, undefined);
  const withIds = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names), includeIds: true });
  assert.ok(withIds.candidates.multipleOwners.some((c) => c.imageId === IMG.shared));
  assert.equal(JSON.stringify(withIds.report).includes(IMG.shared), false, 'the report itself stays masked');
});

test('an unreadable uploads directory is reported, not fatal; no directory means no image section work', async () => {
  const broken = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: { readdir: async () => { throw new Error('nope'); } } });
  assert.equal(broken.report.images.unreadableDirectory, true);
  const none = await runHistoricalOwnershipAudit({ db: makeDb() });
  assert.equal(none.report.images.filesOnDisk, 0);
});

test('paging covers every row with a small batch size', async () => {
  const small = await runHistoricalOwnershipAudit({ db: makeDb(), batchSize: 10, uploadsDir: '/u', fsApi: fsApi([`${IMG.clean}.png`]) });
  const big = await runHistoricalOwnershipAudit({ db: makeDb(), batchSize: 5000, uploadsDir: '/u', fsApi: fsApi([`${IMG.clean}.png`]) });
  const strip = (r) => ({ ...r, consistency: { ...r.consistency, startedAt: null, finishedAt: null } });
  assert.deepEqual(strip(small.report), strip(big.report));
});

test('INVENTORY: registry, memory documents and image records, sorted into four evidence classes', async () => {
  const names = [IMG.clean, IMG.shared, IMG.none].map((id) => `${id}.png`);
  const { report } = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names), batchSize: 10 });
  assert.deepEqual(report.registry.byStatus, { active: 1, tombstone: 2, quarantined: 1 });
  assert.equal(report.registry.tombstones, 2);
  assert.equal(report.registry.byClaimSource.prior_use_evidence, 1);
  // memory documents: orphan has no conversation rows; single / ambiguous follow their conversation; registered is separate
  assert.equal(report.memoryDocuments.total, 4);
  assert.equal(report.memoryDocuments.orphanNoConversationRows, 1);
  assert.equal(report.memoryDocuments.withSingleHolderConversation, 1);
  assert.equal(report.memoryDocuments.withAmbiguousConversation, 1);
  assert.equal(report.memoryDocuments.registered.active, 1);
  // image records vs files on disk
  assert.deepEqual(report.uploadedImageRecords.byStatus, { active: 2, pending: 1 });
  assert.equal(report.uploadedImageRecords.pendingOlderThanOneHour, 1);
  assert.equal(report.uploadedImageRecords.filesOnDiskWithoutRecord, 2, 'shared and none have no record');
  assert.equal(report.uploadedImageRecords.recordsWithoutFileOnDisk, 1, 'the second record has no file');
  // the four classes: one app_conversations row is a CANDIDATE, never "supported"
  const classes = report.evidenceClasses;
  assert.equal(classes.supported.conversations, 0, 'historical first_use is candidate provenance');
  assert.equal(classes.candidate.conversations, 2);
  assert.equal(classes.conflicting.conversations, 1);
  assert.equal(classes.noEvidence.memoryDocuments, 1);
  assert.equal(classes.conflicting.memoryDocuments, 1);
  assert.equal(classes.supported.images, 0, 'active alone does not prove image provenance');
  assert.equal(classes.noEvidence.images, 1);
  assert.ok(report.limits.some((line) => /does NOT prove ownership/.test(line)));
});

test('a database from before the registries is reported as such, not as an error; any other failure is an error', async () => {
  const { report } = await runHistoricalOwnershipAudit({ db: makeDb({ noRegistries: true }), uploadsDir: '/u', fsApi: fsApi([]) });
  assert.equal(report.registry.present, false);
  assert.equal(report.uploadedImageRecords.present, false);
  const broken = makeDb();
  const original = broken.query;
  broken.query = async (sql, params) => { if (/FROM conversation_documents/.test(sql)) throw new Error('connection reset'); return original(sql, params); };
  await assert.rejects(() => runHistoricalOwnershipAudit({ db: broken }), /connection reset/);
});

test('orphan memory ids appear only in the explicit candidate output, never in the masked report', async () => {
  const result = await runHistoricalOwnershipAudit({ db: makeDb(), includeIds: true });
  assert.deepEqual(result.candidates.orphanMemory, [{ conversationId: ORPHAN }]);
  assert.equal(JSON.stringify(result.report).includes(ORPHAN), false);
});

// ─── Task 3: the REGISTERED storage_key is what is checked ────────────────

const recordsOf = (list) => list.map(([image_id, storage_key, status = 'active']) => ({ image_id, storage_key, status }));
const auditWith = async (records, fs_, extra = {}) => (await runHistoricalOwnershipAudit({ db: makeDb({ records }), uploadsDir: '/u', fsApi: fs_, batchSize: 10, ...extra })).report;
const V1 = 'abcdef01-0000-4000-8000-000000000001';
const V2 = 'abcdef02-0000-4000-8000-000000000002';
const V3 = 'abcdef03-0000-4000-8000-000000000003';

test('STORAGE_KEY: a valid key and a missing file are told apart even when another file is present', async () => {
  // V2 registers "<V2>.png", which does NOT exist, although a file named after another id is there.
  // The old audit looked the image_id up in the directory listing.
  const report = await auditWith(recordsOf([[V1, `${V1}.png`], [V2, `${V2}.png`]]), fsApi([`${V1}.png`, `${V3}.png`]));
  assert.deepEqual(report.uploadedImageRecords.storageKeyCheck, { ok: 1, missing_file: 1, invalid_path: 0, inaccessible: 0, inconsistent_metadata: 0, not_regular_file: 0 });
  assert.equal(report.uploadedImageRecords.recordsWithoutFileOnDisk, 1);
});

test('STORAGE_KEY: a file named after the image_id exists but the registered storage_key points elsewhere => never "present"', async () => {
  const report = await auditWith(recordsOf([[V1, `${V2}.png`]]), fsApi([`${V1}.png`, `${V2}.png`]));
  assert.equal(report.uploadedImageRecords.storageKeyCheck.inconsistent_metadata, 1);
  assert.equal(report.uploadedImageRecords.storageKeyCheck.ok, 0);
});

test('STORAGE_KEY: unsafe keys are invalid_path and are never looked up (traversal, absolute, NUL, separators, extension)', async () => {
  const lookups = [];
  const base = fsApi([`${V1}.png`]);
  const spy = { ...base, lstat: async (p) => { lookups.push(p); return base.lstat(p); } };
  const keys = ['../' + V1 + '.png', '/etc/' + V1 + '.png', V1 + '.png\u0000.txt', 'sub/' + V1 + '.png', 'sub\\' + V1 + '.png', V1 + '.exe', V1 + '.png/..', '', null, undefined, 42, V1];
  // distinct image ids: the audit pages records by image_id
  const report = await auditWith(recordsOf(keys.map((k, i) => [`abcdef90-0000-4000-8000-${String(100 + i).padStart(12, '0')}`, k])), spy);
  assert.equal(report.uploadedImageRecords.storageKeyCheck.invalid_path, keys.length);
  // the only lookup is the directory scan's own lstat of the one real entry; no unsafe key is ever resolved
  assert.ok(lookups.length <= 1 && lookups.every((p) => /abcdef01-0000-4000-8000-000000000001.png$/.test(p)), 'no file system access for an unsafe key');
});

test('STORAGE_KEY: a symbolic link is never followed; a directory and an unreadable file are classified', async () => {
  const report = await auditWith(
    recordsOf([[V1, `${V1}.png`], [V2, `${V2}.png`], [V3, `${V3}.png`]]),
    fsApi([], { files: [], links: [`${V1}.png`], dirs: [`${V2}.png`], denied: [`${V3}.png`] })
  );
  assert.deepEqual(report.uploadedImageRecords.storageKeyCheck, { ok: 0, missing_file: 0, invalid_path: 1, inaccessible: 1, inconsistent_metadata: 0, not_regular_file: 1 });
});

test('STORAGE_KEY: an empty file is inconsistent metadata; an unresolvable uploads root is flagged and the audit is not complete', async () => {
  const empty = { ...fsApi([]), lstat: async () => ({ isSymbolicLink: () => false, isFile: () => true, size: 0 }) };
  assert.equal((await auditWith(recordsOf([[V1, `${V1}.png`]]), empty)).uploadedImageRecords.storageKeyCheck.inconsistent_metadata, 1);
  const noRoot = { ...fsApi([]), realpath: async () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); } };
  const report = await auditWith(recordsOf([[V1, `${V1}.png`]]), noRoot);
  assert.equal(report.images.unreadableDirectory, true);
  assert.equal(report.complete, false);
});

test('STORAGE_KEY: the audit stays read-only: only lstat/realpath/readdir/opendir/pathExists are used on the file system', async () => {
  const used = new Set();
  const base = fsApi([`${V1}.png`]);
  const spy = new Proxy(base, { get: (target, prop) => { used.add(String(prop)); return target[prop]; } });
  await auditWith(recordsOf([[V1, `${V1}.png`]]), spy);
  for (const name of used) assert.ok(['readdir', 'realpath', 'lstat', 'opendir', 'pathExists', 'then'].includes(name), `unexpected file API use: ${name}`);
});

// Real file system (the symlink case is skipped where the platform refuses). A run on Windows does NOT
// prove Linux behaviour: see docs/ownership-integration-testing.md.
const realFs = require('fs-extra');
const os = require('node:os');
const path = require('node:path');
test('STORAGE_KEY (real files): regular file ok, missing, symlink rejected, directory rejected, nothing modified', async (t) => {
  const root = await realFs.mkdtemp(path.join(os.tmpdir(), 'danoa-audit-real-'));
  const outside = path.join(os.tmpdir(), `danoa-audit-outside-${process.pid}.png`);
  t.after(() => Promise.all([realFs.remove(root), realFs.remove(outside)]));
  await realFs.writeFile(path.join(root, `${V1}.png`), 'synthetic image bytes');
  await realFs.writeFile(outside, 'outside');
  await realFs.mkdir(path.join(root, `${V3}.png`));
  let symlinkMade = true;
  try { await realFs.symlink(outside, path.join(root, `${V2}.png`)); } catch (_error) { symlinkMade = false; }
  const V4 = 'abcdef04-0000-4000-8000-000000000004';
  const report = (await runHistoricalOwnershipAudit({ db: makeDb({ records: recordsOf([[V1, `${V1}.png`], [V2, `${V2}.png`], [V3, `${V3}.png`], [V4, `${V4}.png`]]) }), uploadsDir: root, fsApi: realFs, batchSize: 10 })).report;
  const check = report.uploadedImageRecords.storageKeyCheck;
  assert.equal(check.ok, 1);
  assert.equal(check.missing_file, symlinkMade ? 1 : 2);
  assert.equal(check.not_regular_file, 1);
  if (symlinkMade) assert.equal(check.invalid_path, 1, 'the symlink to a file outside the root was not followed');
  else t.diagnostic('symlink creation is not permitted here: the symlink case was NOT exercised on this platform');
  assert.equal(await realFs.readFile(path.join(root, `${V1}.png`), 'utf8'), 'synthetic image bytes', 'no file was modified');
  assert.equal(await realFs.readFile(outside, 'utf8'), 'outside');
});

// ─── Task 4: bounded memory and partitions ────────────────────────────────

test('PARTITIONS: running every bucket gives the same counts as one pass; a single bucket is independent and labelled', async () => {
  const names = [IMG.clean, IMG.contaminated, IMG.shared, IMG.none].map((id) => `${id}.png`);
  const strip = (r) => JSON.parse(JSON.stringify({ ...r, scope: null, consistency: null }));
  const one = (await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names), partitions: 1 })).report;
  const many = (await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names), partitions: 7 })).report;
  assert.deepEqual(strip(many), strip(one));
  let filesOnDisk = 0;
  for (let k = 0; k < 7; k += 1) {
    const part = (await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names), partitions: 7, partition: k })).report;
    assert.equal(part.scope.partition, k);
    assert.equal(part.scope.globalSectionsIncluded, k === 0);
    assert.equal(part.conversations.globalIds, k === 0 ? 4 : 0);
    assert.equal(part.complete, false, 'a partial scan never claims to be complete');
    filesOnDisk += part.images.filesOnDisk;
  }
  assert.equal(filesOnDisk, one.images.filesOnDisk);
  await assert.rejects(() => runHistoricalOwnershipAudit({ db: makeDb(), partitions: 4, partition: 4 }), /partition must be/);
});

test('PARTITIONS: the directory is streamed (opendir) and never listed as one array', async () => {
  const names = [IMG.clean, IMG.shared].map((id) => `${id}.png`);
  let listed = 0;
  const streaming = {
    ...fsApi(names),
    readdir: async () => { throw new Error('readdir must not be used when opendir exists'); },
    opendir: async () => ({ async *[Symbol.asyncIterator]() { for (const name of names) { listed += 1; yield { name }; } }, close: async () => undefined })
  };
  const report = (await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: streaming, partitions: 3 })).report;
  assert.equal(report.images.filesOnDisk, 2);
  assert.ok(listed >= 2 * 3, 'one incremental pass per bucket (images; the memory directory is not configured here)');
});

test('CONSISTENCY: the report states its snapshot limits and detects database drift during the scan', async () => {
  const db = makeDb();
  const original = db.query;
  let probes = 0;
  db.query = async (sql, params) => {
    if (/^SELECT COUNT\(\*\) AS n, MAX\(id\)/.test(sql)) { probes += 1; return [[{ n: 7 + (probes > 1 ? 1 : 0), max_id: 7, max_updated: null }]]; }
    return original(sql, params);
  };
  const report = (await runHistoricalOwnershipAudit({ db, uploadsDir: '/u', fsApi: fsApi([]) })).report;
  assert.equal(report.consistency.snapshot, 'none');
  assert.match(report.consistency.requirement, /quiesced|restored/);
  assert.equal(report.consistency.writesDetectedDuringScan, true);
  assert.equal(report.complete, false, 'a scan that saw writes is not complete');
});

test('no private file name, id, user or message text reaches the progress callback or the masked report', async () => {
  const events = [];
  const { report } = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi([`${IMG.shared}.png`]), onProgress: (e) => events.push(e) });
  const text = JSON.stringify([report, events]);
  for (const secret of [IMG.shared, C1, C2, 'u1', 'u2', 'not json']) assert.equal(text.includes(secret), false, secret);
});

test('FILE COUNT: a UUID-named directory or symlink is not a file in filesOnDisk (same rule as storageKeyCheck)', async () => {
  const names = [`${V1}.png`, `${V2}.png`, `${V3}.png`];
  const report = await auditWith([], fsApi(names, { files: [`${V1}.png`], dirs: [`${V2}.png`], links: [`${V3}.png`] }));
  assert.equal(report.images.filesOnDisk, 1);
  assert.equal(report.images.nonRegularEntries, 2);
  assert.equal(report.images.filesWithNoReference, 1, 'only the real file is judged');
});
