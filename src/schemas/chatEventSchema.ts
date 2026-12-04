import { z } from "zod";

// What a chat receives, from the user and from a model provider. A provider
// keeps streaming a run for a moment after Stop, so a stopped run's events can
// still arrive. A run started for an answer that already has one is a Retry,
// and replaces the answer.
export const ChatEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("QUESTION_SENT"),
    questionId: z.string(),
    text: z.string(),
  }),
  z.object({ type: z.literal("STOP_PRESSED"), runId: z.string() }),
  z.object({
    type: z.literal("RUN_STARTED"),
    runId: z.string(),
    answerId: z.string(),
  }),
  z.object({
    type: z.literal("TOKEN_RECEIVED"),
    runId: z.string(),
    text: z.string(),
  }),
  z.object({ type: z.literal("RUN_FINISHED"), runId: z.string() }),
  z.object({
    type: z.literal("RUN_FAILED"),
    runId: z.string(),
    error: z.string(),
  }),
  z.object({
    type: z.literal("TOOL_CALLED"),
    runId: z.string(),
    callId: z.string(),
    name: z.string(),
  }),
  z.object({
    type: z.literal("TOOL_RETURNED"),
    runId: z.string(),
    callId: z.string(),
    result: z.string(),
  }),
]);

export type ChatEvent = z.infer<typeof ChatEventSchema>;
