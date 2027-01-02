# Continuity Check

When the shared setting "답변을 기억과 대조" is on, Hyperthymesia checks each finished story reply for contradictions against what the room remembers, and proposes corrected sentences when it finds some. The reply changes only when the player accepts them.

## Availability

The switch is on the shared settings screen under "판단 모델", off at first. It is disabled, and nothing is checked regardless of stored state, while there is no decision connection:

- None of the player's AI connections has decision models. A note then says which providers do.
- "판단 모델 연결" is "AI 학습 연결과 같음", and no learning connection is chosen or the chosen one has no decision models. A note then says that another connection may be chosen.

An app without the `ai` plugin does not show the section.

## Finding the memories to check

Hyperthymesia looks for memories the reply may contradict with these texts:

1. each sentence of the finished reply
2. the player's message it answers, as Crack stores it, also after a reroll or a restart
3. the two replies before the finished one, which are those [recall searched](recall.md#recalling-by-the-ais-last-replies) for that message; replies a reroll replaced do not count

These texts bring what [automatic recall](recall.md#automatic-recall) brings, by its rules and with no limit on how many:

- **With semantic search off:** each sentence and the message recall by their words as a draft does, and the earlier replies as they do for a draft.
- **With semantic search on:** every entry above the model's cutoff among those that have a vector, with the shared encoder model (on the device or in the cloud) and no fallback to word matching. When the texts cannot be encoded, or the model is paused, nothing is checked. A cloud model is therefore sent all of these texts (see [Data sent to cloud models](data-sent.md)).
- **Links:** what a sentence or the message recalls also brings [what the graph links to it](recall.md#graph-links). Earlier replies bring nothing linked.

Three things differ from recall:

- **Recent messages leave no entry out:** the check keeps entries that the last messages already hold or that were learned from them, since the reply can contradict those too. An entry that an earlier, still unlearned message changed can therefore be found to conflict. The text model that corrects the reply reads the last two exchanges and can drop it.
- How one character speaks to another is never checked, since it is about every line they say.
- A reply that already holds an entry's statement as written agrees with it, so that entry is skipped.

A reply for which nothing is found asks nothing.

When the chat's messages cannot be read, or do not hold the reply, the message as the player sent it is used, and no earlier replies.

## Decision request

All of these memories go in one request (15 s timeout) to the shared decision connection ("판단 모델 연결", or the learning connection when left as "AI 학습 연결과 같음"), using the chosen model or the connection's default decision model. Each becomes one yes-or-no question, and the player's message goes with them:

- An entry a sentence found is checked against that sentence, or the closest of several, sent with the ones around it (two before, one after).
- An entry only the message or an earlier reply found is checked against the whole reply, which the request then holds once. Earlier replies are not sent to the decision model.

Nothing limits how many one request asks, so in a chat with many memories one can run into the connection's rate limit.

The player may change the criteria ([Prompts](settings.md#prompts)). They go to the text model too.

Every memory answered with at least **0.9** counts as a conflict. Without one, nothing more is asked and nothing shows.

## Correction request

On a conflict, one request (60 s timeout, retried once) goes to the text model picked as "교정 AI 연결" and "교정 모델", or the learning connection and model while that is left as "학습 모델과 같음". It holds the reply, every conflicting memory with its sentence, and the last four messages before the reply, where a turn that was rerolled counts once. The input shows "답변 고치는 중" meanwhile, and the player can go on.

The model answers with passages to replace and the memory each follows, never with the reply. It may also answer that nothing contradicts, such as when the story explains the difference. Then nothing shows.

Each passage is looked up in the reply as it was checked, so two that swap names do not undo each other, and everything outside them stays as it was. The whole answer is refused when one passage:

- is not in the reply exactly once, or overlaps another
- holds a code block's fence, or its replacement adds or breaks one
- changes nothing, or names a memory the request did not hold

## What the player sees

A pill under the reply, or under its bubble in the bubble layout, says what was found. In a reply with several versions, it shows under the version it belongs to.

| Pill | Opens |
| --- | --- |
| "기억과 다른 곳 N · 고치기" | The sheet "기억에 맞게 고치기": each change in its sentence with its memory and a checkbox. "N곳 반영" makes the checked changes, and "원본 유지" drops them all. Closing the sheet any other way decides nothing. |
| "기억에 맞게 고침 N · 원본 보기" | The sheet "고친 내용", with "원본으로 되돌리기". |
| "기억과 다른 곳 N" | Shown when no usable correction came: the request failed, its answer was refused, or no model can write. A dialog lists the sentences and the memories they contradict, with "무시". |

In a chat that sends reminders, that dialog also offers **"기억 붙여 다시 생성"**. This triggers Crack's own reroll with the conflicting memories attached as automatic reminders ahead of what the reroll recalls. The message's pill then reads "자동" and its dialog notes that they came with a regeneration; a later reroll recalls afresh. Past Crack's five replies per message, it shows Crack's toast (`리롤 횟수를 초과했습니다`) instead.

## Saving and restoring

- **A newer text wins:** before it writes, Hyperthymesia reads the stored reply again. When it differs from the text that was checked, nothing is written and a toast says so. Crack has no request that saves only an unchanged message, so an edit from another device between that read and the save is lost.
- **Sending waits:** a message or reroll asked for during the save goes out after it, so the memories attached to the reply and the correction do not overwrite each other.
- **The original** is stored on the device before the reply changes (`correction`), and goes when the reply is restored, edited, or deleted. A branch made in this app gets a copy.
- **Restoring** follows the same rules. While the reply holds memories for a message, it waits until they are out, and a toast says so.
- **Learning** takes a corrected or restored reply as an edited one.

## Lifecycle

- What was found exists in memory only. A new send, a reroll, an edit or deletion of the reply, a change of these settings, or an app restart clears it and cancels the requests under way.
- A failed or timed-out decision request shows nothing.
