// An OpenAI-style model with scripted answers. GET /requests returns what it was sent.
import { createServer } from "node:http";

const requests = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join(""));

createServer(async (request, response) => {
  if (request.method === "GET") return response.end(JSON.stringify(requests));
  let raw = "";
  for await (const chunk of request) raw += chunk;
  const body = JSON.parse(raw);
  requests.push(body);
  const last = body.messages.at(-1);
  // OpenClaw adds a runtime message after the question, so read the whole turn.
  const turn = body.messages.slice(body.messages.findLastIndex(({ role, tool_calls }) => role === "assistant" && !tool_calls) + 1);
  const question = turn.filter(({ role }) => role === "user").map(({ content }) => textOf(content)).join("\n");
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (delta, finish_reason = null) =>
    response.write(
      `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
    );
  const tool = /CALL (\w+) (\{.*\})/.exec(question);
  // A call to a tool that doesn't exist comes back as a user message.
  const ranTool = last.role === "tool" || textOf(last.content).startsWith("Tool results");
  if (tool && !ranTool) {
    send({ role: "assistant", tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: tool[1], arguments: tool[2] } }] });
    send({}, "tool_calls");
  } else {
    // A slow answer lasts a minute, so a test that stops it can't lose the race.
    const slow = question.includes("SLOW");
    if (question.includes("PAUSE")) {
      send({ role: "assistant", content: "Let me look. " });
      await sleep(9000);
    }
    if (question.includes("LATE")) await sleep(9000);
    const answer = question.includes("WHICH") ? "Which one?" : slow ? "Still thinking. ".repeat(30) : ranTool ? `Tool said: ${textOf(last.content)}` : "The answer is forty two.";
    for (const word of answer.split(/(?<= )/)) {
      send({ role: "assistant", content: word });
      await sleep(slow ? 1000 : 20);
    }
    send({}, "stop");
  }
  response.end("data: [DONE]\n\n");
}).listen(8080);
