import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse, readBoundedText, readBoundedBytes } from "@/lib/api-helpers";
import { importHoldingsCsv, ZerodhaCsvParseError, IMPORT_BROKER_OR_AUTO_VALUES } from "@/lib/portfolio-service";
import type { ImportBrokerOrAuto } from "@/lib/portfolio-service";

export const dynamic = "force-dynamic";

const MAX_BYTES = 1_048_576;

function normalizeBroker(raw: unknown): { broker: ImportBrokerOrAuto } | { error: string } {
  if (raw == null || raw === "") return { broker: "auto" };
  if (typeof raw !== "string" || !IMPORT_BROKER_OR_AUTO_VALUES.includes(raw as ImportBrokerOrAuto)) {
    return { error: `broker must be one of ${IMPORT_BROKER_OR_AUTO_VALUES.join(", ")} (or omitted for auto-detect)` };
  }
  return { broker: raw as ImportBrokerOrAuto };
}

export async function POST(request: Request) {
  try {
    let csvText = "";
    let brokerRaw: unknown = null;
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const bounded = await readBoundedBytes(request, { maxBytes: MAX_BYTES * 2 });
      if (!bounded.ok) {
        return NextResponse.json({ ok: false, error: "Upload too large (1 MB cap)" }, { status: 413 });
      }
      const bodyBytes = new Uint8Array(bounded.body.byteLength);
      bodyBytes.set(bounded.body);
      const form = await new Request(request.url, {
        method: "POST",
        headers: { "content-type": contentType },
        body: bodyBytes,
      })
        .formData()
        .catch(() => null);
      if (!form) {
        return NextResponse.json({ ok: false, error: "Could not read the multipart form" }, { status: 400 });
      }
      brokerRaw = form.get("broker");
      const file = form.get("file");
      if (file && typeof file !== "string") {
        csvText = await file.text();
      } else {
        const textField = form.get("csv") ?? form.get("text");
        if (typeof textField === "string") csvText = textField;
      }
    } else if (contentType.includes("application/json")) {
      const parsed = await readJsonBody<{ csv?: unknown; text?: unknown; broker?: unknown } | null>(request, { fallback: null });
      if (!parsed.ok) return jsonBodyErrorResponse(parsed);
      const body = parsed.body;
      if (typeof body?.csv === "string") csvText = body.csv;
      else if (typeof body?.text === "string") csvText = body.text;
      brokerRaw = body?.broker;
    } else {
      const parsedText = await readBoundedText(request);
      if (!parsedText.ok) return jsonBodyErrorResponse(parsedText);
      csvText = parsedText.body;
      brokerRaw = new URL(request.url).searchParams.get("broker");
    }

    const brokerCheck = normalizeBroker(brokerRaw);
    if ("error" in brokerCheck) {
      return NextResponse.json({ ok: false, error: brokerCheck.error }, { status: 400 });
    }

    if (!csvText.trim()) {
      return NextResponse.json({ ok: false, error: "Empty upload — no CSV content received" }, { status: 400 });
    }
    if (csvText.length > MAX_BYTES) {
      return NextResponse.json({ ok: false, error: "Upload too large (1 MB cap)" }, { status: 413 });
    }

    const result = await importHoldingsCsv(csvText, brokerCheck.broker);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ZerodhaCsvParseError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }
    console.error("portfolio import error", error);
    return NextResponse.json({ ok: false, error: "Portfolio import failed" }, { status: 500 });
  }
}
