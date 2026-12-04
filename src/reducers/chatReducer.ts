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

export type ChatState = {
  messages: Message[];
  /** The answer each run streams into, so its events can find it. */
  runs: Map<string, string>;
};

export const EMPTY_CHAT: ChatState = { messages: [], runs: new Map() };

const startRun = (state: ChatState, runId: string, answerId: string) => {
  const fresh = {
    type: "ANSWER",
    id: answerId,
    runId,
    text: "",
    status: { type: "STREAMING" },
    toolCalls: [],
  } satisfies Answer;
  const runs = new Map(state.runs).set(runId, answerId);
  const isRetry = state.messages.some((message) => message.id === answerId);
  if (!isRetry) {
    return { messages: [...state.messages, fresh], runs };
  }
  return {
    messages: state.messages.map((message) =>
      message.id === answerId ? fresh : message
    ),
    runs,
  };
};

// An event applies to its run's answer while that answer is streaming that
// run. After Retry, the stopped run's late events find the same answer
// streaming again, but a new run, so they change nothing.
const updateAnswer = (
  state: ChatState,
  runId: string,
  change: (answer: Answer) => Answer
) => {
  const answerId = state.runs.get(runId);
  if (answerId === undefined) {
    return state;
  }
  return {
    ...state,
    messages: state.messages.map((message) => {
      if (message.type !== "ANSWER") {
        return message;
      }
      if (message.id !== answerId) {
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
  };
};

export const chatReducer = (state: ChatState, event: ChatEvent) =>
  match(event)
    .returnType<ChatState>()
    .with({ type: "QUESTION_SENT" }, ({ questionId, text }) => ({
      ...state,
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
