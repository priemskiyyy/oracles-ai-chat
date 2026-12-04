// The chat's laws, checked by TanStack Oracles after every event of generated
// histories against the model in expectedChat.
import {
  differs,
  oracleProperty,
  pass,
  type Observation,
  type Verdict,
} from "@tanstack/oracles";
import {
  CHAT_HISTORIES,
  CONSTRUCTED_HISTORIES,
  STATES,
  resolveChatHistory,
  statesReached,
} from "oracles/histories/chatHistory";
import { expectedChat } from "oracles/models/expectedChat";
import type { Answer, Message } from "reducers/chatReducer";
import type { ChatEvent } from "schemas/chatEventSchema";

type ExpectedAnswer = ReturnType<typeof expectedChat>["answers"][number];

const AUTHORITY =
  "The chat's design, in this repository's README: Stop ends an answer, and Retry starts it over.";

const GENERATED_HISTORIES = {
  arbitrary: CHAT_HISTORIES,
  runs: 300,
  fixedSeeds: [20261204],
  states: Object.values(STATES),
  constructed: CONSTRUCTED_HISTORIES,
};

// Each event goes in as JSON, as it would arrive, through receiveChatEvent.
// Production loads inside the try, so a module that throws while it loads,
// such as a broken schema, is recorded like any other throw, and the check
// rejects it.
const driveChat =
  (project: (messages: Message[]) => unknown) =>
  async (
    events: ChatEvent[],
    observe: (checkpoint: string, value: unknown) => void
  ) => {
    try {
      const [{ EMPTY_CHAT }, { receiveChatEvent }] = await Promise.all([
        import("reducers/chatReducer"),
        import("handlers/receiveChatEvent"),
      ]);
      let state = EMPTY_CHAT;
      for (const [index, event] of events.entries()) {
        const received: unknown = JSON.parse(JSON.stringify(event));
        state = receiveChatEvent(state, received);
        observe(
          `after event ${String(index + 1)}`,
          structuredClone(project(state.messages))
        );
      }
    } catch (error) {
      observe("threw", error instanceof Error ? error.message : "a non-error");
    }
  };

const afterEachEvent = <T>(
  events: ChatEvent[],
  expected: (events: ChatEvent[]) => T
) => events.map((_, index) => expected(events.slice(0, index + 1)));

const afterEveryEvent =
  (law: string) =>
  (events: ChatEvent[], trace: Observation[], expected: unknown[]): Verdict => {
    for (const [index, observation] of trace.entries()) {
      const verdict = differs(
        observation.checkpoint,
        law,
        observation.value,
        expected[index]
      );
      if (verdict !== undefined) {
        return verdict;
      }
    }
    return (
      differs(
        "events",
        law,
        trace.length,
        events.length,
        "one observation per event"
      ) ?? pass
    );
  };

// A calibration's wrong answer: what the chat should show after the last
// event, changed.
const replaceLast = (trace: Observation[], value: unknown) =>
  trace.map((observation, index) =>
    index === trace.length - 1 ? { ...observation, value } : observation
  );

const answersIn = (messages: Message[]) =>
  messages.filter((message): message is Answer => message.type === "ANSWER");

const textsOf = (answers: (Answer | ExpectedAnswer)[]) =>
  answers.map(({ id, text }) => ({ id, text }));

const toolCallsOf = (answers: (Answer | ExpectedAnswer)[]) =>
  answers.map(({ id, toolCalls }) => ({ id, toolCalls }));

const statusesOf = (answers: (Answer | ExpectedAnswer)[]) =>
  answers.map(({ id, status }) => ({ id, status }));

const listOf = (messages: Message[]) =>
  messages.map((message) =>
    message.type === "QUESTION"
      ? { type: message.type, id: message.id, text: message.text }
      : { type: message.type, id: message.id }
  );

oracleProperty({
  id: "chat.answer-text",
  law: {
    statement:
      "After every event, each answer shows exactly the text its latest run streamed before the run finished, failed or was stopped, in the order it arrived. Text from an earlier run of the same answer never shows, and neither does text that arrives after Stop.",
    authority: AUTHORITY,
    limits:
      "Only the answers' text: their tool calls and statuses have laws of their own.",
  },
  owns: [
    "src/schemas/chatEventSchema.ts",
    "src/reducers/chatReducer.ts",
    "src/handlers/receiveChatEvent.ts",
  ],
  histories: GENERATED_HISTORIES,
  resolve: resolveChatHistory,
  reached: statesReached,
  model: (events) =>
    afterEachEvent(events, (prefix) => textsOf(expectedChat(prefix).answers)),
  driver: driveChat((messages) => textsOf(answersIn(messages))),
  check: (events, trace, expected) =>
    afterEveryEvent("answer text")(events, [...trace], expected),
  calibrations: [
    {
      name: "a token too many shows",
      law: "answer text",
      history: { constructed: "late token after Retry" },
      corrupt: (trace, events) =>
        replaceLast(
          [...trace],
          textsOf(expectedChat(events).answers).map((answer) => ({
            ...answer,
            text: `${answer.text} sunny`,
          }))
        ),
    },
  ],
});

oracleProperty({
  id: "chat.tool-calls",
  law: {
    statement:
      "After every event, each answer lists the tool calls its latest run made before the run ended, in order, each with the first result returned for it before then, or still running. A result for a call that was never made changes nothing.",
    authority: AUTHORITY,
    limits:
      "Only tool calls: what the assistant does with a result isn't modelled.",
  },
  owns: [
    "src/schemas/chatEventSchema.ts",
    "src/reducers/chatReducer.ts",
    "src/handlers/receiveChatEvent.ts",
  ],
  histories: GENERATED_HISTORIES,
  resolve: resolveChatHistory,
  reached: statesReached,
  model: (events) =>
    afterEachEvent(events, (prefix) =>
      toolCallsOf(expectedChat(prefix).answers)
    ),
  driver: driveChat((messages) => toolCallsOf(answersIn(messages))),
  check: (events, trace, expected) =>
    afterEveryEvent("tool calls")(events, [...trace], expected),
  calibrations: [
    {
      name: "a result for a call never made shows up as a call",
      law: "tool calls",
      history: { constructed: "a result for a call never made" },
      corrupt: (trace, events) =>
        replaceLast(
          [...trace],
          toolCallsOf(expectedChat(events).answers).map((answer) => ({
            ...answer,
            toolCalls: [
              ...answer.toolCalls,
              {
                type: "RETURNED",
                id: "unknown-call",
                name: "weather",
                result: "?",
              },
            ],
          }))
        ),
    },
  ],
});

oracleProperty({
  id: "chat.status",
  law: {
    statement:
      "After every event, each answer is streaming while its latest run is going, and then done, failed with the run's error, or stopped: whichever ended the run first. Nothing the run sends afterwards changes it.",
    authority: AUTHORITY,
    limits: "Only the status of answers, not how a status is shown.",
  },
  owns: [
    "src/schemas/chatEventSchema.ts",
    "src/reducers/chatReducer.ts",
    "src/handlers/receiveChatEvent.ts",
  ],
  histories: GENERATED_HISTORIES,
  resolve: resolveChatHistory,
  reached: statesReached,
  model: (events) =>
    afterEachEvent(events, (prefix) =>
      statusesOf(expectedChat(prefix).answers)
    ),
  driver: driveChat((messages) => statusesOf(answersIn(messages))),
  check: (events, trace, expected) =>
    afterEveryEvent("status")(events, [...trace], expected),
  calibrations: [
    {
      name: "a stopped answer reads as done",
      law: "status",
      history: { constructed: "late token after Stop" },
      corrupt: (trace, events) =>
        replaceLast(
          [...trace],
          statusesOf(expectedChat(events).answers).map((answer) =>
            answer.status.type === "STOPPED"
              ? { ...answer, status: { type: "DONE" } }
              : answer
          )
        ),
    },
  ],
});

oracleProperty({
  id: "chat.messages",
  law: {
    statement:
      "After every event, the chat lists each question and each answer once, in the order it was sent or first started, each question with its text. Retry keeps an answer in its place.",
    authority: AUTHORITY,
    limits:
      "Only which messages show and in what order: what an answer shows is the other laws'.",
  },
  owns: [
    "src/schemas/chatEventSchema.ts",
    "src/reducers/chatReducer.ts",
    "src/handlers/receiveChatEvent.ts",
  ],
  histories: GENERATED_HISTORIES,
  resolve: resolveChatHistory,
  reached: statesReached,
  model: (events) =>
    afterEachEvent(events, (prefix) => expectedChat(prefix).messages),
  driver: driveChat(listOf),
  check: (events, trace, expected) =>
    afterEveryEvent("messages")(events, [...trace], expected),
  calibrations: [
    {
      name: "the messages come out in the wrong order",
      law: "messages",
      history: { constructed: "Retry after a failure" },
      corrupt: (trace, events) =>
        replaceLast([...trace], expectedChat(events).messages.toReversed()),
    },
  ],
});
