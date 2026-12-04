# oracles-ai-chat

An experiment with [TanStack Oracles](https://tanstack.com/blog/introducing-tanstack-oracles) (`@tanstack/oracles` 0.0.1, an early preview) on a small, realistic piece of code: the state behind a chat with an AI assistant.

The chat turns what happens into the messages the UI shows: the user's questions, answers streaming in token by token, tool calls and their results, and the **Stop** and **Retry** buttons. Events arrive as JSON and are parsed with a [zod](https://zod.dev) schema at the edge; the reducer behind it is written with [ts-pattern](https://github.com/gvergnaud/ts-pattern), so `.exhaustive()` makes TypeScript check that every event is handled.

The oracles found a real bug in it, the kind many chat UIs have, and then showed which of their own checks were too weak to catch mistakes.

## The bug

<img alt="Four steps: you send Hi, press Stop, press Retry, and a late token It arrives from the stopped run. The model says the retried answer shows nothing yet; the reducer showed It. Below, the real Oracles output: Property failed after 135 tests, shrunk 9 times, OracleViolation: chat.answer-text violated at checkpoint after event 5 (law: answer text)." src="docs/the-bug.png">

You ask something, press **Stop**, then **Retry**. A model provider keeps streaming a run for a moment after you stop it, so a token from the old run is still on its way. It lands in the new answer.

The reducer did check that an answer was still streaming before adding a token. But after Retry, the answer _is_ streaming again: just a different run. Oracles generated histories of events, found one that broke the law after 135 of them, and shrank it to four steps:

```text
Property failed after 135 tests · Shrunk 9 time(s)
OracleViolation: chat.answer-text violated at checkpoint "after event 5" (law: answer text).
History: [{"type":"SEND","text":"Hi"},{"type":"STOP","pick":0},{"type":"RETRY","pick":0},{"type":"TOKEN","pick":3,"text":"It"}]

- Expected
+ Received
    {
      "id": "answer2",
-     "text": "",
+     "text": "It",
    },
```

The last step's `pick` chooses among the runs still sending, and lands on the stopped one. The same four steps broke the other laws too: a late tool call from the old run showed up in the new answer, and the old run's late "finished" marked the new answer **done** while it was still streaming. The fix is one condition: an event only applies to the answer that is streaming _its_ run.

## What's here

```text
src/
  schemas/chatEventSchema.ts       what a chat receives, as a zod schema
  handlers/receiveChatEvent.ts     parses a received event, then reduces it
  reducers/chatReducer.ts          the chat's state, and how each event changes it
  utils/assertUnreachable.ts       ends an if-chain over a union
  oracles/
    chat.oracle.property.test.ts   the four laws
    models/expectedChat.ts         the model
    histories/chatHistory.ts       the histories, and the situations they reach
```

## How the oracles work here

Each law gets an `oracleProperty` in [`chat.oracle.property.test.ts`](src/oracles/chat.oracle.property.test.ts):

| Oracles calls it          | Here                                                                                                                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Law**                   | A rule in plain English. "After every event, each answer shows exactly the text its latest run streamed before the run finished, failed or was stopped, in the order it arrived." Four laws: answer text, tool calls, status, and the list of messages.                   |
| **History**               | A sequence of steps: send, a token, a tool call, a result, finish, fail, Stop, Retry, and events that shouldn't change anything. fast-check generates them, and [`chatHistory.ts`](src/oracles/histories/chatHistory.ts) turns each into events that could really happen. |
| **Model**                 | What each answer should show, worked out from the whole list of events at once: an answer's latest run, where that run ended, and the events in between. The reducer works event by event; [the model](src/oracles/models/expectedChat.ts) doesn't.                       |
| **Driver**                | Sends each event as JSON through `receiveChatEvent`, and records each law's view of the chat after every event, or the error if anything throws.                                                                                                                          |
| **Check**                 | Compares the two after every event, and names the law that broke.                                                                                                                                                                                                         |
| **Constructed histories** | The situations the laws are about, reached on purpose: a token after Stop, a token from the old run after Retry, a result for a tool call never made, an event for a run this chat never started.                                                                         |
| **Calibrations**          | Wrong answers fed to each check on purpose, such as the right text plus a token too many, that it has to reject.                                                                                                                                                          |

## Testing the tests

`oracle-gaps` changes the chat's code in small ways, such as returning nothing, deleting a condition, or dropping a schema field, and reports every change that no law catches. On the first run, 80 of its 147 changes got past every law:

| Gap                                       | What it showed                                                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **crashed, setup error**                  | A throw broke no law, nor did a schema that fails while its module loads. The driver now loads the chat inside its `try` and records any throw, and the check rejects it. |
| **not distinguished**                     | Nothing judged the user's messages. A fourth law now covers the whole list.                                                                                               |
| **not distinguished, branch never taken** | After the fix, the map from runs to answers, and its guard, changed nothing: each answer already knows its run. They're gone, and the reducer is simpler.                 |

<img alt="The gap check: on the first run, 67 of 147 changes were caught and 80 were gaps. After fixing the oracles, all 133 changes to the simpler chat were caught, with 0 gaps. Below, what the gaps showed: crashes didn't count, nothing judged the questions, and the map from runs to answers was dead code." src="docs/the-gap-check.png">

Now every one of its 133 changes is caught:

```text
oracle-gaps: summary: 133 mutants, 133 killed, 0 gaps
```

The commits tell it in order: [the chat and its oracles, failing](../../commit/f8e9e5b), [the fix](../../commit/40cd51d), and [the gaps closed](../../commit/b7bd405).

## Running it

With Node 20 or later and pnpm:

```sh
pnpm install
pnpm test        # the four oracles: 84 tests
pnpm gaps        # the gap check
pnpm typecheck
pnpm lint        # the house style, in eslint.config.mjs
pnpm format:check
```

To see the bug caught, check out the first commit and run `pnpm test` there.

## License

MIT
