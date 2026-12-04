import type { ConstructedHistory } from "@tanstack/oracles";
import fc from "fast-check";
import { match } from "ts-pattern";
import type { ChatEvent } from "schemas/chatEventSchema";

// A history is a list of abstract steps, which resolveChatHistory turns into
// events that could happen in that order. Keeping legality there keeps every
// generated and shrunk history legal: a token only arrives for a run the
// provider is still sending, Stop only for an answer that's streaming, Retry
// only for one that has ended. A step with nothing to act on is skipped. A
// pick chooses among the candidates newest first, so 0 is the latest.

export type ChatStep =
  | { type: "SEND"; text: string }
  | { type: "TOKEN"; pick: number; text: string }
  | { type: "CALL"; pick: number; name: string }
  | { type: "RETURN"; pick: number; result: string }
  | { type: "STRAY_RESULT"; pick: number }
  | { type: "FOREIGN_TOKEN"; text: string }
  | { type: "FINISH"; pick: number }
  | { type: "FAIL"; pick: number; error: string }
  | { type: "STOP"; pick: number }
  | { type: "RETRY"; pick: number };

export type ChatHistory = ChatStep[];

const PICK = fc.nat({ max: 3 });

export const CHAT_HISTORIES = fc.array(
  fc.oneof(
    {
      weight: 2,
      arbitrary: fc.record({
        type: fc.constant("SEND" as const),
        text: fc.constantFrom("Hi", "Weather in Paris?", "Thanks"),
      }),
    },
    {
      weight: 5,
      arbitrary: fc.record({
        type: fc.constant("TOKEN" as const),
        pick: PICK,
        text: fc.constantFrom("It", "'s", " sunny", " in", " Paris", "!"),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        type: fc.constant("CALL" as const),
        pick: PICK,
        name: fc.constantFrom("weather", "search"),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        type: fc.constant("RETURN" as const),
        pick: PICK,
        result: fc.constantFrom("18°C", "3 results"),
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        type: fc.constant("STRAY_RESULT" as const),
        pick: PICK,
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        type: fc.constant("FOREIGN_TOKEN" as const),
        text: fc.constantFrom("It", " sunny"),
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        type: fc.constant("FINISH" as const),
        pick: PICK,
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        type: fc.constant("FAIL" as const),
        pick: PICK,
        error: fc.constantFrom("rate limited", "timed out"),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({ type: fc.constant("STOP" as const), pick: PICK }),
    },
    {
      weight: 2,
      arbitrary: fc.record({ type: fc.constant("RETRY" as const), pick: PICK }),
    }
  ),
  { minLength: 1, maxLength: 30 }
);

type SimulatedRun = {
  id: string;
  answerId: string;
  /**
   * STOPPED: the user pressed Stop, and the provider is still sending.
   * ENDED: the provider finished or failed, and sends nothing more.
   */
  state: "STREAMING" | "STOPPED" | "ENDED";
  calls: string[];
  returned: Set<string>;
};

type SimulatedAnswer = { id: string; run: SimulatedRun };

const newestFirst = <T>(candidates: T[], pick: number) => {
  if (candidates.length === 0) {
    return undefined;
  }
  return candidates[candidates.length - 1 - (pick % candidates.length)];
};

export const resolveChatHistory = (history: ChatHistory) => {
  const events: ChatEvent[] = [];
  const runs: SimulatedRun[] = [];
  const answers: SimulatedAnswer[] = [];
  let lastId = 0;
  const nextId = (prefix: string) => {
    lastId += 1;
    return `${prefix}${String(lastId)}`;
  };
  const startRun = (answerId: string) => {
    const run: SimulatedRun = {
      id: nextId("run"),
      answerId,
      state: "STREAMING",
      calls: [],
      returned: new Set(),
    };
    runs.push(run);
    events.push({ type: "RUN_STARTED", runId: run.id, answerId });
    return run;
  };
  const sendingRun = (pick: number) =>
    newestFirst(
      runs.filter((run) => run.state !== "ENDED"),
      pick
    );

  for (const step of history) {
    match(step)
      .with({ type: "SEND" }, ({ text }) => {
        events.push({
          type: "QUESTION_SENT",
          questionId: nextId("question"),
          text,
        });
        const answerId = nextId("answer");
        answers.push({ id: answerId, run: startRun(answerId) });
      })
      .with({ type: "TOKEN" }, ({ pick, text }) => {
        const run = sendingRun(pick);
        if (run === undefined) {
          return;
        }
        events.push({ type: "TOKEN_RECEIVED", runId: run.id, text });
      })
      .with({ type: "CALL" }, ({ pick, name }) => {
        const run = sendingRun(pick);
        if (run === undefined) {
          return;
        }
        const callId = nextId("call");
        run.calls.push(callId);
        events.push({ type: "TOOL_CALLED", runId: run.id, callId, name });
      })
      .with({ type: "RETURN" }, ({ pick, result }) => {
        const waiting = runs.filter(
          (run) =>
            run.state !== "ENDED" &&
            run.calls.some((call) => !run.returned.has(call))
        );
        const run = newestFirst(waiting, pick);
        if (run === undefined) {
          return;
        }
        const callId = run.calls.find((call) => !run.returned.has(call));
        if (callId === undefined) {
          throw new Error(`run ${run.id} has no call waiting for a result`);
        }
        run.returned.add(callId);
        events.push({ type: "TOOL_RETURNED", runId: run.id, callId, result });
      })
      .with({ type: "STRAY_RESULT" }, ({ pick }) => {
        const run = sendingRun(pick);
        if (run === undefined) {
          return;
        }
        events.push({
          type: "TOOL_RETURNED",
          runId: run.id,
          callId: nextId("unknown-call"),
          result: "?",
        });
      })
      .with({ type: "FOREIGN_TOKEN" }, ({ text }) => {
        events.push({
          type: "TOKEN_RECEIVED",
          runId: "run-from-elsewhere",
          text,
        });
      })
      .with({ type: "FINISH" }, ({ pick }) => {
        const run = sendingRun(pick);
        if (run === undefined) {
          return;
        }
        run.state = "ENDED";
        events.push({ type: "RUN_FINISHED", runId: run.id });
      })
      .with({ type: "FAIL" }, ({ pick, error }) => {
        const run = sendingRun(pick);
        if (run === undefined) {
          return;
        }
        run.state = "ENDED";
        events.push({ type: "RUN_FAILED", runId: run.id, error });
      })
      .with({ type: "STOP" }, ({ pick }) => {
        const streaming = answers.filter(
          (answer) => answer.run.state === "STREAMING"
        );
        const answer = newestFirst(streaming, pick);
        if (answer === undefined) {
          return;
        }
        answer.run.state = "STOPPED";
        events.push({ type: "STOP_PRESSED", runId: answer.run.id });
      })
      .with({ type: "RETRY" }, ({ pick }) => {
        const ended = answers.filter(
          (answer) => answer.run.state !== "STREAMING"
        );
        const answer = newestFirst(ended, pick);
        if (answer === undefined) {
          return;
        }
        answer.run = startRun(answer.id);
      })
      .exhaustive();
  }
  return events;
};

export const STATES = {
  LATE_TOKEN_AFTER_STOP: "a token arrives after Stop",
  LATE_TOKEN_AFTER_RETRY: "a token from the old run arrives after Retry",
  RETRIED: "an answer is retried",
  STRAY_RESULT: "a tool result arrives for a call never made",
  FOREIGN_RUN: "an event arrives for a run this chat never started",
};

type EntersState = (events: ChatEvent[], index: number) => boolean;

const startOf = (events: ChatEvent[], runId: string) =>
  events.findIndex(
    (event) => event.type === "RUN_STARTED" && event.runId === runId
  );

const isLateTokenAfterStop: EntersState = (events, index) => {
  const event = events[index];
  if (event?.type !== "TOKEN_RECEIVED") {
    return false;
  }
  return events
    .slice(0, index)
    .some(
      (earlier) =>
        earlier.type === "STOP_PRESSED" && earlier.runId === event.runId
    );
};

const isLateTokenAfterRetry: EntersState = (events, index) => {
  const event = events[index];
  if (event?.type !== "TOKEN_RECEIVED") {
    return false;
  }
  const start = startOf(events, event.runId);
  const started = events[start];
  if (started?.type !== "RUN_STARTED") {
    return false;
  }
  return events
    .slice(start + 1, index)
    .some(
      (between) =>
        between.type === "RUN_STARTED" && between.answerId === started.answerId
    );
};

const isRetry: EntersState = (events, index) => {
  const event = events[index];
  if (event?.type !== "RUN_STARTED") {
    return false;
  }
  return events
    .slice(0, index)
    .some(
      (earlier) =>
        earlier.type === "RUN_STARTED" && earlier.answerId === event.answerId
    );
};

const isStrayResult: EntersState = (events, index) => {
  const event = events[index];
  if (event?.type !== "TOOL_RETURNED") {
    return false;
  }
  return !events
    .slice(0, index)
    .some(
      (earlier) =>
        earlier.type === "TOOL_CALLED" && earlier.callId === event.callId
    );
};

const isForeignRunEvent: EntersState = (events, index) => {
  const event = events[index];
  if (event === undefined) {
    return false;
  }
  if (event.type === "QUESTION_SENT") {
    return false;
  }
  if (event.type === "RUN_STARTED") {
    return false;
  }
  return startOf(events, event.runId) === -1;
};

const STATE_CHECKS = [
  { state: STATES.LATE_TOKEN_AFTER_STOP, isEntered: isLateTokenAfterStop },
  { state: STATES.LATE_TOKEN_AFTER_RETRY, isEntered: isLateTokenAfterRetry },
  { state: STATES.RETRIED, isEntered: isRetry },
  { state: STATES.STRAY_RESULT, isEntered: isStrayResult },
  { state: STATES.FOREIGN_RUN, isEntered: isForeignRunEvent },
];

export const statesReached = (events: ChatEvent[]) =>
  STATE_CHECKS.flatMap(({ state, isEntered }) =>
    events.some((_, index) => isEntered(events, index)) ? [state] : []
  );

// Each history is one the arbitrary could generate itself, after a generated
// start of at most 24 steps, so its failures shrink like any other.
export const CONSTRUCTED_HISTORIES = [
  {
    name: "late token after Retry",
    enters: [
      STATES.LATE_TOKEN_AFTER_STOP,
      STATES.LATE_TOKEN_AFTER_RETRY,
      STATES.RETRIED,
    ],
    build: (base) => [
      ...base.slice(0, 24),
      { type: "SEND", text: "Weather in Paris?" },
      { type: "TOKEN", pick: 0, text: "It" },
      { type: "STOP", pick: 0 },
      { type: "RETRY", pick: 0 },
      // Newest first, the retried run is 0 and the stopped one is 1.
      { type: "TOKEN", pick: 1, text: " sunny" },
    ],
  },
  {
    name: "late token after Stop",
    enters: [STATES.LATE_TOKEN_AFTER_STOP],
    build: (base) => [
      ...base.slice(0, 24),
      { type: "SEND", text: "Hi" },
      { type: "TOKEN", pick: 0, text: "It" },
      { type: "STOP", pick: 0 },
      { type: "TOKEN", pick: 0, text: " sunny" },
    ],
  },
  {
    name: "Retry after a failure",
    enters: [STATES.RETRIED],
    build: (base) => [
      ...base.slice(0, 24),
      { type: "SEND", text: "Hi" },
      { type: "FAIL", pick: 0, error: "rate limited" },
      { type: "RETRY", pick: 0 },
      { type: "TOKEN", pick: 0, text: "It" },
    ],
  },
  {
    name: "a result for a call never made",
    enters: [STATES.STRAY_RESULT],
    build: (base) => [
      ...base.slice(0, 24),
      { type: "SEND", text: "Weather in Paris?" },
      { type: "CALL", pick: 0, name: "weather" },
      { type: "STRAY_RESULT", pick: 0 },
    ],
  },
  {
    name: "a token for another chat's run",
    enters: [STATES.FOREIGN_RUN],
    build: (base) => [
      { type: "FOREIGN_TOKEN", text: "It" },
      ...base.slice(0, 24),
    ],
  },
] satisfies ConstructedHistory<ChatHistory>[];
