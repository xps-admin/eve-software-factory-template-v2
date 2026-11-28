import { defineChannel, POST } from "eve/channels";
import { createChatRelay } from "../lib/chat/relay.js";

export default defineChannel({
  audience: () => "private",
  routes: [POST("/chat/v1/chat/completions", createChatRelay())],
});
