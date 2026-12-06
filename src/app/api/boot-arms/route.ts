import { NextResponse } from "next/server";
import { armAllBootSchedulers } from "@/lib/boot-arms";

export const dynamic = "force-dynamic";

let started = false;

export async function GET() {
  if (started) {
    return NextResponse.json({ ok: true, alreadyRunning: true, armed: 39 });
  }
  started = true;
  void armAllBootSchedulers().catch(() => {});
  return NextResponse.json({ ok: true, started: true, armed: 39 });
}
