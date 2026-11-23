'use strict';

const decode = (row) => row && ({ ...row, tokenUsage: typeof row.token_usage === 'string' ? JSON.parse(row.token_usage) : row.token_usage });
const resultOf = (row) => ({ reply: row.reply, model: row.model, tokenUsage: decode(row).tokenUsage });

function createImageStudioDraftBudgetRepository(db) {
  if (!db?.getConnection || !db?.query) throw new Error('IMAGE_DRAFT_BUDGET_STORE_REQUIRED');
  const transaction = async (work) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();
        const value = await work(connection);
        await connection.commit();
        return value;
      } catch (error) {
        await connection.rollback().catch(() => {});
        if (attempt === 2 || !['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT', 'ER_DUP_ENTRY'].includes(error.code)) throw error;
      } finally { connection.release(); }
    }
  };
  const lockedCounters = async (connection, date, userId) => {
    // The global row is always locked before the user row and operation row.
    const counters = [];
    for (const scope of ['global', `user:${userId}`]) {
      await connection.query('INSERT IGNORE INTO app_image_draft_budget_daily (budget_date,scope_key) VALUES (?,?)', [date, scope]);
      const [rows] = await connection.query('SELECT * FROM app_image_draft_budget_daily WHERE budget_date=? AND scope_key=? FOR UPDATE', [date, scope]);
      counters.push(rows[0]);
    }
    return counters;
  };
  const finish = async ({ operationHash, result, actualTokens = null, status = 'succeeded', errorCode = null, accountingBasis }) => {
    const [locators] = await db.query('SELECT user_id,budget_date FROM app_image_draft_operations WHERE operation_hash=?', [operationHash]);
    if (!locators[0]) throw new Error('IMAGE_DRAFT_OPERATION_NOT_FOUND');
    const locator = locators[0];
    return transaction(async (connection) => {
      await lockedCounters(connection, locator.budget_date, locator.user_id);
      const [rows] = await connection.query('SELECT * FROM app_image_draft_operations WHERE operation_hash=? FOR UPDATE', [operationHash]);
      const operation = rows[0];
      if (operation.status !== 'pending') return { changed: false, status: operation.status };
      // Unknown provider outcomes consume the conservative ceiling; they are
      // never retried for free or treated as proof that the provider charged zero.
      const tokens = actualTokens === null ? Number(operation.token_ceiling) : actualTokens;
      for (const scope of ['global', `user:${operation.user_id}`]) {
        const [changed] = await connection.query(`UPDATE app_image_draft_budget_daily
          SET reserved_tokens=reserved_tokens-?,used_tokens=used_tokens+?,updated_at=UTC_TIMESTAMP(6)
          WHERE budget_date=? AND scope_key=? AND reserved_tokens>=?`,
        [operation.token_ceiling, tokens, operation.budget_date, scope, operation.token_ceiling]);
        if (changed.affectedRows !== 1) throw new Error('IMAGE_DRAFT_BUDGET_INVARIANT');
      }
      await connection.query(`UPDATE app_image_draft_operations SET status=?,accounted_tokens=?,reply=?,model=?,token_usage=?,accounting_basis=?,error_code=?,lease_until=NULL,updated_at=UTC_TIMESTAMP(6)
        WHERE operation_hash=? AND status='pending'`, [status, tokens, result?.reply || null, result?.model || operation.model || null,
        result?.tokenUsage ? JSON.stringify(result.tokenUsage) : null, accountingBasis || (actualTokens === null ? 'conservative_unknown' : 'provider_usage'),
        errorCode, operationHash]);
      return { changed: true, status };
    });
  };
  return {
    async claim(input) {
      return transaction(async (connection) => {
        const counters = await lockedCounters(connection, input.date, input.userId);
        const [existing] = await connection.query('SELECT * FROM app_image_draft_operations WHERE operation_hash=? FOR UPDATE', [input.operationHash]);
        if (existing[0]) {
          if (existing[0].payload_hash !== input.payloadHash || existing[0].user_id !== input.userId) return { status: 'conflict' };
          if (['succeeded', 'cached'].includes(existing[0].status)) return { status: 'cached', result: resultOf(existing[0]) };
          return { status: existing[0].status };
        }
        const [matches] = await connection.query(`SELECT * FROM app_image_draft_operations
          WHERE user_id=? AND payload_hash=? AND status IN ('succeeded','cached','pending')
            AND updated_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL ? SECOND)
          ORDER BY created_at ASC LIMIT 1`, [input.userId, input.payloadHash, input.cacheSeconds]);
        if (matches[0]?.status === 'pending') return { status: 'pending' };
        if (matches[0]) {
          const source = matches[0];
          await connection.query(`INSERT INTO app_image_draft_operations
            (operation_hash,user_id,conversation_id,payload_hash,budget_date,status,token_ceiling,accounted_tokens,reply,model,token_usage,accounting_basis,parent_operation_hash)
            VALUES (?,?,?,?,?,'cached',0,0,?,?,?,'cache',?)`,
          [input.operationHash, input.userId, input.conversationId, input.payloadHash, input.date, source.reply, source.model,
            source.token_usage && typeof source.token_usage !== 'string' ? JSON.stringify(source.token_usage) : source.token_usage, source.operation_hash]);
          return { status: 'cached', result: resultOf(source) };
        }
        const checks = [
          [counters[0], input.limits.globalRequests, input.limits.globalTokens, 'global_limit'],
          [counters[1], input.limits.userRequests, input.limits.userTokens, 'user_limit']
        ];
        for (const [counter, requests, tokens, status] of checks) {
          if (Number(counter.request_count) >= requests || Number(counter.used_tokens) + Number(counter.reserved_tokens) + input.tokenCeiling > tokens) return { status };
        }
        await connection.query(`INSERT INTO app_image_draft_operations
          (operation_hash,user_id,conversation_id,payload_hash,budget_date,status,token_ceiling,model,lease_until)
          VALUES (?,?,?,?,?,'pending',?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL ? SECOND))`,
        [input.operationHash, input.userId, input.conversationId, input.payloadHash, input.date, input.tokenCeiling, input.model || null, input.leaseSeconds]);
        for (const scope of ['global', `user:${input.userId}`]) {
          await connection.query(`UPDATE app_image_draft_budget_daily SET request_count=request_count+1,reserved_tokens=reserved_tokens+?,updated_at=UTC_TIMESTAMP(6)
            WHERE budget_date=? AND scope_key=?`, [input.tokenCeiling, input.date, scope]);
        }
        return { status: 'admitted' };
      });
    },
    finish,
    async recoverExpired(limit = 25) {
      const [rows] = await db.query("SELECT operation_hash FROM app_image_draft_operations WHERE status='pending' AND lease_until<UTC_TIMESTAMP(6) ORDER BY lease_until LIMIT ?", [Math.max(1, Math.min(100, limit))]);
      for (const row of rows) await finish({ operationHash: row.operation_hash, status: 'unknown', errorCode: 'PROCESS_INTERRUPTED' });
      return rows.length;
    }
  };
}

module.exports = { createImageStudioDraftBudgetRepository };
