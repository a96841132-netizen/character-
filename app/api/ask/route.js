import { requireIdentity } from "../../../cursor/identity.js";
import { allowRequest } from "../../../lib/limit.js";
import { askModel, liveModelEnabled } from "../../../lib/model.js";
import { sampleReply } from "../../../lib/sample.js";

const MAX_BODY = 4_500_000;
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/;
const SCENES = new Set(["chess", "worksheet", "mail", "screen", "pdf"]);

export async function POST(request) {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  if (identity.kind !== "person" && identity.kind !== "key") {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!allowRequest(identity.sub)) {
    return Response.json({ error: "Too many questions. Wait a few minutes and try again." }, { status: 429 });
  }

  const contentType = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return Response.json({ error: "Send a JSON question." }, { status: 415 });
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY) {
    return Response.json({ error: "That page image is too large. Capture a smaller view and try again." }, { status: 413 });
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Send a JSON question." }, { status: 400 });
  }

  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question || question.length > 2000) {
    return Response.json({ error: "Ask a question between 1 and 2000 characters." }, { status: 400 });
  }

  const scene = SCENES.has(body.scene) ? body.scene : "screen";
  const contextText = typeof body.contextText === "string" ? body.contextText.slice(0, 8000) : "";
  const images = Array.isArray(body.images) ? body.images.slice(0, 3) : [];
  for (const image of images) {
    if (typeof image !== "string" || image.length > 1_400_000 || !IMAGE_RE.test(image)) {
      return Response.json({ error: "Attach a JPEG, PNG, or WebP image of the page." }, { status: 400 });
    }
  }

  const history = Array.isArray(body.history)
    ? body.history
        .slice(-6)
        .filter((turn) => turn && (turn.role === "user" || turn.role === "assistant") && typeof turn.text === "string")
        .map((turn) => ({ role: turn.role, text: turn.text.slice(0, 1000) }))
    : [];

  try {
    if (!liveModelEnabled()) {
      return Response.json(sampleReply({ question, scene, contextText }), {
        headers: { "cache-control": "private, no-store" },
      });
    }
    const result = await askModel({ question, contextText, images, history });
    return Response.json(result, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Jarvis could not answer.";
    return Response.json({ error: message }, { status: 502 });
  }
}
