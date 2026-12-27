import { requireIdentity } from "../../../cursor/identity.js";
import { allowRequest } from "../../../lib/limit.js";
import { liveModelEnabled } from "../../../lib/model.js";

const MAX_AUDIO = 8_000_000;
const TYPES = new Set(["audio/webm", "audio/ogg", "audio/wav", "audio/mpeg", "audio/mp4", "audio/x-wav"]);

export async function POST(request) {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  if (identity.kind !== "person" && identity.kind !== "key") {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!allowRequest(`voice:${identity.sub}`)) {
    return Response.json({ error: "Too many voice questions. Wait a few minutes and try again." }, { status: 429 });
  }
  if (!liveModelEnabled()) {
    return Response.json({ error: "Voice needs the live model. Type the question instead." }, { status: 503 });
  }

  const type = (request.headers.get("content-type") || "audio/webm").split(";")[0].trim().toLowerCase();
  if (!TYPES.has(type)) {
    return Response.json({ error: "Send a short voice recording." }, { status: 400 });
  }
  const audio = Buffer.from(await request.arrayBuffer());
  if (!audio.length || audio.length > MAX_AUDIO) {
    return Response.json({ error: "That recording is empty or too long. Ask a shorter question." }, { status: 400 });
  }

  const extension = type.includes("ogg") ? "ogg" : type.includes("wav") ? "wav" : type.includes("mpeg") ? "mp3" : type.includes("mp4") ? "mp4" : "webm";
  const form = new FormData();
  form.append("model", "grok-voice-transcribe-2.0");
  form.append("language", "en");
  form.append("format", "true");
  form.append("file", new Blob([audio], { type }), `question.${extension}`);

  try {
    const response = await fetch("https://api.x.ai/v1/stt", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.XAI_API_KEY}` },
      body: form,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return Response.json({ error: "Jarvis could not transcribe that. Type the question, or try Speak again." }, { status: 502 });
    }
    const text = typeof data.text === "string" ? data.text.trim().slice(0, 2000) : "";
    return Response.json({ text }, { headers: { "cache-control": "private, no-store" } });
  } catch {
    return Response.json({ error: "Jarvis could not transcribe that. Type the question, or try Speak again." }, { status: 502 });
  }
}
