import { assertUnreachable } from "utils/assertUnreachable";
import type { ChatEvent } from "schemas/chatEventSchema";
import type { AnswerStatus, ToolCall } from "reducers/chatReducer";

// The model the oracles judge the reducer against. It works the chat out from
// the whole list of events at once, where the reducer goes event by event, so
// the two are unlikely to share a mistake. An answer belongs to its latest
// run, and only that run's events, from its start to the first event that ends
// it, count.

const ENDING_TYPES = [
  "RUN_FINISHED",
  "RUN_FAILED",
  "STOP_PRESSED",
] satisfies ChatEvent["type"][];

type RunEnding = Extract<ChatEvent, { type: (typeof ENDING_TYPES)[number] }>;

type RunWindow = {
  answerId: string;
  runId: string;
  start: number;
  /** The index of the event that ended the run, or the list's length. */
  end: number;
  ending: RunEnding | undefined;
};

type IndexedEvent = { event: ChatEvent; index: number };

type ListedMessage =
  | { type: "QUESTION"; id: string; text: string }
  | { type: "ANSWER"; id: string };

const isRunEnding = (event: ChatEvent): event is RunEnding =>
  ENDING_TYPES.some((type) => type === event.type);

const runOf = (event: ChatEvent) =>
  "runId" in event ? event.runId : undefined;

const windowsOf = (events: ChatEvent[]) => {
  const starts = events.flatMap((event, index) =>
    event.type === "RUN_STARTED" ? [{ ...event, index }] : []
  );
  const answerIds = [...new Set(starts.map((start) => start.answerId))];
  return answerIds.map((answerId): RunWindow => {
    const latest = starts.findLast((start) => start.answerId === answerId);
    if (latest === undefined) {
      throw new Error(`answer ${answerId} has no run`);
    }
    const [ending] = events.flatMap((event, index) => {
      if (!isRunEnding(event)) {
        return [];
      }
      if (index <= latest.index) {
        return [];
      }
      return event.runId === latest.runId ? [{ event, index }] : [];
    });
    return {
      answerId,
      runId: latest.runId,
      start: latest.index,
      end: ending === undefined ? events.length : ending.index,
      ending: ending?.event,
    };
  });
};

const eventsIn = (events: ChatEvent[], runWindow: RunWindow) =>
  events.flatMap((event, index): IndexedEvent[] => {
    if (index <= runWindow.start) {
      return [];
    }
    if (index >= runWindow.end) {
      return [];
    }
    return runOf(event) === runWindow.runId ? [{ event, index }] : [];
  });

const textIn = (runEvents: IndexedEvent[]) =>
  runEvents
    .flatMap(({ event }) =>
      event.type === "TOKEN_RECEIVED" ? [event.text] : []
    )
    .join("");

// A call keeps the first result returned for it.
const toolCallsIn = (runEvents: IndexedEvent[]) => {
  const results = runEvents.flatMap(({ event, index }) =>
    event.type === "TOOL_RETURNED" ? [{ ...event, index }] : []
  );
  return runEvents.flatMap(({ event, index }): ToolCall[] => {
    if (event.type !== "TOOL_CALLED") {
      return [];
    }
    const returned = results.find(
      (result) => result.index > index && result.callId === event.callId
    );
    if (returned === undefined) {
      return [{ type: "RUNNING", id: event.callId, name: event.name }];
    }
    return [
      {
        type: "RETURNED",
        id: event.callId,
        name: event.name,
        result: returned.result,
      },
    ];
  });
};

const statusAfter = (ending: RunEnding | undefined): AnswerStatus => {
  if (ending === undefined) {
    return { type: "STREAMING" };
  }
  if (ending.type === "RUN_FINISHED") {
    return { type: "DONE" };
  }
  if (ending.type === "RUN_FAILED") {
    return { type: "FAILED", error: ending.error };
  }
  if (ending.type === "STOP_PRESSED") {
    return { type: "STOPPED" };
  }
  return assertUnreachable(ending);
};

// Each question and answer once, in the order it was sent or first started.
const listedIn = (events: ChatEvent[]) => {
  const listed = events.flatMap((event): ListedMessage[] => {
    if (event.type === "QUESTION_SENT") {
      return [{ type: "QUESTION", id: event.questionId, text: event.text }];
    }
    if (event.type === "RUN_STARTED") {
      return [{ type: "ANSWER", id: event.answerId }];
    }
    return [];
  });
  return listed.filter(
    (message, index) =>
      listed.findIndex((first) => first.id === message.id) === index
  );
};

export const expectedChat = (events: ChatEvent[]) => ({
  messages: listedIn(events),
  answers: windowsOf(events).map((runWindow) => {
    const runEvents = eventsIn(events, runWindow);
    return {
      id: runWindow.answerId,
      text: textIn(runEvents),
      toolCalls: toolCallsIn(runEvents),
      status: statusAfter(runWindow.ending),
    };
  }),
});
