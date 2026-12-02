import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "iacannabis-trazabilidad-mvp",
    timezone: "America/Asuncion",
    timestamp_utc: new Date().toISOString(),
  });
}
