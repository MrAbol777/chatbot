# Financial recovery

The server ensures the draft-budget and chat-recovery schemas before listening.
Its financial sweep runs once at startup and every minute, without overlapping
within the process. Chat recovery runs before generic reservation expiry. Wallet
and ledger integrity is checked read-only at startup and hourly. Audit failures
and newly identified review cases are logged; audits never repair balances.

## Image retries

Image Studio journals an operation key before sending. Ambiguous failures reuse
that key, including after refresh. The server verifies the original payload from
the immutable reservation, serializes concurrent submissions under the wallet
lock, and returns the existing task even if it has already settled. A replay
never schedules another provider call. A changed payload cannot reuse a key.

## Abandoned chat execution

An execution owns a 120-second lease, renewed every 20 seconds. Final history and
successful-response proof are written in one transaction under that lease.
Unleased legacy operations require 15 minutes of inactivity before recovery.

- A captured operation with owned, current-attempt durable final proof becomes
  completed, without another charge.
- A captured operation without that proof becomes `needs_review`; it cannot
  automatically start another paid attempt or receive an automatic refund.
- A reserved operation with final proof captures its existing reservation;
  one without proof releases its reservation. Settlement, turn state and the
  recovery event commit together.

Dry-run only:

```sh
node backend/scripts/recover-stale-chat.js
node backend/scripts/reconcile-noa-ledger.js
```

`recover-stale-chat.js --ensure-schema` explicitly permits additive migration.
Each CLI requires `--apply` plus `--backup-dir` to change records. Chat recovery
also supports `--turn-id`; ledger reconciliation supports `--wallet-id`.
Pre-change snapshots are written before mutation. Ledger correction only appends
audited links for small, fully explained historical gaps; it never rewrites old
entries or changes a wallet balance. Unexplained discrepancies require review.

Free draft preparation has separate provider-call/token budgets and never debits
the user wallet; see `../ai/image-studio-draft-budget.md` for limits and failure
accounting. Receipt approval rules are outside this change.
