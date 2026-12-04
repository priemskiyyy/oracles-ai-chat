import { match } from "ts-pattern";
import type { ChatEvent } from "schemas/chatEventSchema";

export type ToolCall =
  | { type: "RUNNING"; id: string; name: string }
  | { type: "RETURNED"; id: string; name: string; result: string };

export type AnswerStatus =
  | { type: "STREAMING" }
  | { type: "DONE" }
  | { type: "STOPPED" }
  | { type: "FAILED"; error: string };

export type Question = { type: "QUESTION"; id: string; text: string };

export type Answer = {
  type: "ANSWER";
  id: string;
  /** The run streaming into this answer: the latest one started for it. */
  runId: string;
  text: string;
  status: AnswerStatus;
  toolCalls: ToolCall[];
};

export type Message = Question | Answer;

export type ChatState = { messages: Message[] };

export const EMPTY_CHAT: ChatState = { messages: [] };

const startRun = (state: ChatState, runId: string, answerId: string) => {
  const fresh = {
    type: "ANSWER",
    id: answerId,
    runId,
    text: "",
    status: { type: "STREAMING" },
    toolCalls: [],
  } satisfies Answer;
  const isRetry = state.messages.some((message) => message.id === answerId);
  if (!isRetry) {
    return { messages: [...state.messages, fresh] };
  }
  return {
    messages: state.messages.map((message) =>
      message.id === answerId ? fresh : message
    ),
  };
};

// After Stop, Retry or the run's end, no answer is streaming that run, so its
// late events change nothing: not even after Retry, when the same answer is
// streaming again, but a new run.
const updateAnswer = (
  state: ChatState,
  runId: string,
  change: (answer: Answer) => Answer
) => ({
  messages: state.messages.map((message) => {
    if (message.type !== "ANSWER") {
      return message;
    }
    if (message.runId !== runId) {
      return message;
    }
    if (message.status.type !== "STREAMING") {
      return message;
    }
    return change(message);
  }),
});

export const chatReducer = (state: ChatState, event: ChatEvent) =>
  match(event)
    .returnType<ChatState>()
    .with({ type: "QUESTION_SENT" }, ({ questionId, text }) => ({
      messages: [...state.messages, { type: "QUESTION", id: questionId, text }],
    }))
    .with({ type: "RUN_STARTED" }, ({ runId, answerId }) =>
      startRun(state, runId, answerId)
    )
    .with({ type: "TOKEN_RECEIVED" }, ({ runId, text }) =>
      updateAnswer(state, runId, (answer) => ({
        ...answer,
        text: answer.text + text,
      }))
    )
    .with({ type: "TOOL_CALLED" }, ({ runId, callId, name }) =>
      updateAnswer(state, runId, (answer) => ({
        ...answer,
        toolCalls: [...answer.toolCalls, { type: "RUNNING", id: callId, name }],
      }))
    )
    .with({ type: "TOOL_RETURNED" }, ({ runId, callId, result }) =>
      updateAnswer(state, runId, (answer) => ({
        ...answer,
        toolCalls: answer.toolCalls.map((call) =>
          call.id === callId
            ? { type: "RETURNED", id: call.id, name: call.name, result }
            : call
        ),
      }))
    )
    .with({ type: "RUN_FINISHED" }, ({ runId }) =>
      updateAnswer(state, runId, (answer) => ({
        ...answer,
        status: { type: "DONE" },
      }))
    )
    .with({ type: "RUN_FAILED" }, ({ runId, error }) =>
      updateAnswer(state, runId, (answer) => ({
        ...answer,
        status: { type: "FAILED", error },
      }))
    )
    .with({ type: "STOP_PRESSED" }, ({ runId }) =>
      updateAnswer(state, runId, (answer) => ({
        ...answer,
        status: { type: "STOPPED" },
      }))
    )
    .exhaustive();
