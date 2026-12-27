import { requireIdentity } from "../../../cursor/identity.js";
import { liveModelEnabled } from "../../../lib/model.js";

export async function GET(request) {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  return Response.json(
    { live: liveModelEnabled() },
    { headers: { "cache-control": "private, no-store" } },
  );
}
