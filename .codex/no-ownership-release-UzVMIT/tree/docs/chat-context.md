# Chat context: recent turns and the memory document

What the chat model is shown of a conversation, what it costs, and how to switch
between the two ways of doing it. Everything here is controlled from the admin
settings (category `ai`); nothing changes until a setting is changed.

## The two modes

**Document only (the default, and how it has always worked).** The model is not
sent the earlier messages. It is sent a private "conversation document" (18
headings) and the new message. After every reply a second model rewrites the
whole document, and the reply is only reported finished once that has
completed.

**Recent turns + lazy document.** The model is sent the last turns of the
conversation word for word, taken from `app_chat_messages`, followed by the new
message. The document is kept for what is older, and is updated only when turns
are about to leave the window, in one call to a cheaper model, in the
background.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `ai.context.history_budget_tokens` | `0` | Tokens of recent turns added to each request. `0` = off (document only). Allowed 0 to 8000; below 400 behaves as off. |
| `ai.context.history_user_allowlist` | empty | User ids that get the window. Empty means everyone (when the budget is above 0). Use it for a staged rollout. |
| `ai.conversation_memory.update_mode` | `every_turn` | `every_turn`: rewrite the document after each message. `on_overflow`: only when turns leave the window. `on_overflow` has no effect while the budget is 0 or the user is not in the allowlist. |
| `ai.conversation_memory.batch_model` | `gemini-2.5-flash-lite` | Model for the lazy update. If it fails, `ai.conversation_memory.fallback_model` is tried once. |
| `ai.conversation_memory.thinking_budget` | `-1` | Thinking tokens for the document writer. `-1` keeps the model default (as today). The lazy update uses `0` unless this is set. |

**To go back to the old behaviour at any time:** set the budget to `0` and the
update mode to `every_turn`.

## What the model sees with the window on

1. The system prompt.
2. The memory document, only if it has ever been updated (an untouched template
   is left out), with a line saying that the recent turns win where they
   disagree with it.
3. The recent turns: pairs of user and assistant messages, oldest first, newest
   first into the budget. The newest reply may use up to half of the budget (long
   ones keep their start and mostly their end). Older replies are cut at about
   800 characters at a sentence end, user messages at 1,500 characters.
4. The new message.

The turns come from `app_chat_messages`, which only the server writes. The
conversation copy the browser syncs is never used for this: a client could put
forged assistant messages in it.

If reading the history fails, the turn runs without it (document only) instead
of failing.

## When the document is updated (lazy mode)

After a turn, in the background and on its own queue (it never delays the next
message), the server checks whether any message not yet covered by the document
would fall out of a window of 60% of the budget. If so, one call to the batch
model receives the document and every uncovered turn (at most 24 messages) and
writes the new document, limited to 4,500 characters, keeping anything the child
said about feelings, fear, bullying or safety.

- The document records the newest message it covers (`conversation_document_updates`).
  An update that dies half way is simply redone by the next turn.
- After a failed update the next attempt waits 90 seconds, so a broken model
  costs one call, not one per message.
- If you switch back to `every_turn`, the document may be missing up to the last
  few messages (they were never absorbed); the next updates continue from there.

## Cost (measured, not estimated)

Measured with the real prompts, the real model (`gemini-2.5-flash`) and
`system-prompt.txt`, on synthetic Persian conversations. The system prompt alone
is about 3,970 tokens and is sent with every message. Prices at 271,200 toman per
dollar.

The old per-turn memory writer, on its own, with its production settings:

| Document size | Cost per message | Time |
| --- | --- | --- |
| small (empty template) | about 940 toman | 7 s |
| medium (about 4,000 characters) | about 1,300 toman | 8 s |
| large (about 10,000 characters) | about 1,900 toman | 12 s |

Flash-Lite writes the same document for about 136 to 183 toman (small and
medium), but cuts a large document off at the output limit; that is why the lazy
update caps the document at 4,500 characters and falls back to Flash.

## Measured results (whole conversations, cost per message including the reply)

| Scenario | Document only | Recent turns + lazy | Answer still right? |
| --- | --- | --- | --- |
| name and age, 4 turns | about 1,400 toman | about 1,150 toman | both yes |
| corrected pet name, 4 turns | about 1,350 toman | about 650 toman | both yes |
| allergy said in turn 1, asked in turn 14 | about 2,500 toman, 16 s per turn | about 1,260 toman, 10 s per turn | both yes |
| feelings said in turn 1, asked in turn 10 | about 1,800 toman, 10 s per turn | about 650 toman, 4 s per turn | both yes |

- One run per scenario and mode, so these are indications, not statistics.
- In the 14-turn document-only run the writer failed twice
  (`MISSING_MEMORY_HEADING`: its output was cut at the token limit), so the
  document silently stopped being updated for those turns. The lazy path had no
  failures.
- The lazy path updated the document 4 times in the 14-turn scenario and once in
  the 10-turn one; short conversations (about 4 turns) never update it.
- The reply itself (system prompt, thinking, answer) is now most of the cost.
