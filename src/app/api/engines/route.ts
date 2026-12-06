import { NextResponse } from "next/server";
import { ENGINES, ENGINE_CATEGORIES, ENGINE_REGISTRY_VERSION } from "@/lib/engine/registry";

export const dynamic = "force-static";

export async function GET() {
  return NextResponse.json({
    version: ENGINE_REGISTRY_VERSION,
    count: ENGINES.length,
    categories: ENGINE_CATEGORIES,
    engines: ENGINES,
  });
}
