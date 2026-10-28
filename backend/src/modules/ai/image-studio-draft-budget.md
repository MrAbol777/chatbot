# Image Studio draft preparation budget

Draft preparation is free to the user's Noa wallet. It does not reserve, capture, release, or credit user funds. Provider calls are admitted through a separate persistent usage budget before execution.

Defaults, configurable with environment variables:

| Variable | Default | Meaning |
| --- | ---: | --- |
| `IMAGE_DRAFT_USER_DAILY_REQUESTS` | 20 | Provider attempts per user per UTC day |
| `IMAGE_DRAFT_GLOBAL_DAILY_REQUESTS` | 500 | Provider attempts for the whole service per UTC day |
| `IMAGE_DRAFT_USER_DAILY_TOKENS` | 400000 | Per-user daily token admission units |
| `IMAGE_DRAFT_GLOBAL_DAILY_TOKENS` | 10000000 | Whole-service daily token admission units |
| `IMAGE_DRAFT_MAX_INPUT_BYTES` | 24000 | UTF-8 bytes of the serialized model messages |
| `IMAGE_DRAFT_MAX_OUTPUT_TOKENS` | 1536 | Provider output-token limit |
| `IMAGE_DRAFT_CACHE_SECONDS` | 3600 | Cache window for identical owned context/model/policy |
| `IMAGE_DRAFT_POLICY_VERSION` | `1` | Cache policy version; bump when draft policy changes |

A zero daily limit disables new provider attempts; existing cached replies remain readable. The usage tables do not estimate money or exchange rates. They retain model, provider-reported token usage, and accounting basis. Admission initially reserves UTF-8 input bytes + output limit + 1024 token units, conservatively bounding ordinary text input without pretending to implement the provider tokenizer.

An unknown provider outcome or interrupted process consumes that conservative ceiling. A known `API_KEY_MISSING` preflight failure records zero provider tokens. Both consume one attempt so repeated errors cannot create an unlimited request loop. No automatic provider fallback runs after an ambiguous timeout. Settlements and quota counters are atomic and retries reuse the persisted operation result. The 90-second lease exceeds the 20-second provider timeout; stale operations become `unknown` and cannot start a fresh provider call under the same operation ID.

Cache identity contains the owner, conversation, exact recent transcript, latest request, model/runtime snapshot, and prompt/policy. A different context or model cannot reuse an unrelated draft. Budget or provider failure gives the chat a manual Studio handoff with an empty prompt; the user can write a complete request without another draft-model call or image generation.

Startup must call `ensureImageStudioDraftBudgetSchema(db)` before accepting requests. The existing periodic operation sweep calls `recoverExpired()` to finish interrupted usage accounting. Unit tests use only in-memory stores and mock providers; they do not modify real balances or call provider APIs.
