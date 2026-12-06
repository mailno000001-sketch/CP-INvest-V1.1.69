import { NextResponse } from "next/server";
import { getCompanyList } from "@/lib/analytics-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const companies = await getCompanyList();
    return NextResponse.json({ companies });
  } catch (error) {
    console.error("companies error", error);
    return NextResponse.json({ ok: false, error: "Failed to load companies" }, { status: 500 });
  }
}
