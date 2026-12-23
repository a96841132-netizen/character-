const RESPONSES_URL = "https://api.x.ai/v1/responses";
const CHAT_URL = "https://api.x.ai/v1/chat/completions";

const SYSTEM = `You are Jarvis, a calm desktop assistant. You answer from the user's question and from the screen, worksheet, or PDF context you are given.
Rules:
- Be specific. If the screen shows a board, puzzle, or document, use what is actually visible.
- If you are unsure, say what you can see and what you cannot.
- If the user asks you to send or write an email, draft it. Never claim the email was sent.
- Keep the spoken line short.
- Reply with JSON only, no markdown fence, in this shape:
{"answer":"full answer","speak":"one short sentence","email":null}
or, for an email draft:
{"answer":"short note","speak":"one short sentence","email":{"to":"","subject":"","body":""}}
Leave email.to empty when the user did not give an address.`;

export function liveModelEnabled() {
  return Boolean(process.env.XAI_API_KEY);
}

export async function askModel({ question, contextText, images, history }) {
  const model = process.env.XAI_MODEL || "grok-4.6";
  const userText = buildUserText({ question, contextText, history });
  const content = [];
  for (const image of images) {
    content.push({ type: "input_image", image_url: image, detail: "high" });
  }
  content.push({ type: "input_text", text: userText });

  const response = await fetch(RESPONSES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.XAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      input: [
        { role: "system", content: SYSTEM },
        { role: "user", content },
      ],
    }),
  });

  if (response.status === 404) {
    return askChat({ model, question, contextText, images, history });
  }

  const data = await readJson(response);
  if (!response.ok) {
    throw new Error(publicModelError(response.status));
  }
  return parseModelText(extractResponseText(data));
}

async function askChat({ model, question, contextText, images, history }) {
  const userContent = [];
  for (const image of images) {
    userContent.push({ type: "image_url", image_url: { url: image, detail: "high" } });
  }
  userContent.push({ type: "text", text: buildUserText({ question, contextText, history }) });

  const response = await fetch(CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.XAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: userContent },
      ],
    }),
  });
  const data = await readJson(response);
  if (!response.ok) {
    throw new Error(publicModelError(response.status));
  }
  const text = data?.choices?.[0]?.message?.content;
  return parseModelText(typeof text === "string" ? text : "");
}

function buildUserText({ question, contextText, history }) {
  const prior = (history || [])
    .slice(-6)
    .map((turn) => `${turn.role}: ${turn.text}`)
    .join("\n");
  return [
    prior ? `Earlier turns:\n${prior}` : "",
    contextText ? `Text from the page:\n${contextText.slice(0, 8000)}` : "No page text was attached.",
    `Question:\n${question}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function extractResponseText(data) {
  if (typeof data?.output_text === "string" && data.output_text.trim()) return data.output_text;
  const chunks = [];
  for (const item of data?.output || []) {
    for (const part of item?.content || []) {
      if (typeof part?.text === "string") chunks.push(part.text);
    }
  }
  return chunks.join("\n");
}

function parseModelText(text) {
  const trimmed = String(text || "").trim();
  const jsonText = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const parsed = JSON.parse(jsonText);
    const answer = typeof parsed.answer === "string" ? parsed.answer.trim() : "";
    if (!answer) throw new Error("empty");
    const email = cleanEmail(parsed.email);
    return {
      answer: answer.slice(0, 4000),
      speak: String(parsed.speak || answer).slice(0, 280),
      email,
      mode: "live",
    };
  } catch {
    if (!trimmed) throw new Error("The model returned an empty answer.");
    return {
      answer: trimmed.slice(0, 4000),
      speak: trimmed.slice(0, 280),
      email: null,
      mode: "live",
    };
  }
}

function cleanEmail(email) {
  if (!email || typeof email !== "object") return null;
  const to = typeof email.to === "string" ? email.to.trim().slice(0, 200) : "";
  const subject = typeof email.subject === "string" ? email.subject.trim().slice(0, 200) : "";
  const body = typeof email.body === "string" ? email.body.trim().slice(0, 4000) : "";
  if (!subject && !body) return null;
  return { to, subject, body };
}

async function readJson(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function publicModelError(status) {
  if (status === 401 || status === 403) return "The live model rejected the API key.";
  if (status === 429) return "The live model is rate limited. Try again in a moment.";
  return "The live model could not answer just now.";
}
