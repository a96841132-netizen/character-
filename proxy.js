import { NextResponse } from "next/server";

export function proxy(request) {
  if (process.env.CURSOR_APP_ID || process.env.VERCEL) return NextResponse.next();
  const secret = process.env.JARVIS_GATE_SECRET || "";
  const given = request.headers.get("x-jarvis-gate") || "";
  if (!secret || given.length !== secret.length || given !== secret) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  return NextResponse.next();
}
