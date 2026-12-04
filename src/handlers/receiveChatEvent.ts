import { ChatEventSchema } from "schemas/chatEventSchema";
import { chatReducer, type ChatState } from "reducers/chatReducer";

// Events arrive as JSON from the user's client and the model provider, so they
// are parsed before the reducer, which trusts its types, sees them.
export const receiveChatEvent = (state: ChatState, received: unknown) =>
  chatReducer(state, ChatEventSchema.parse(received));
