import { NextResponse } from "next/server";
import { getCatalogue } from "@/lib/channels";

export async function GET() {
  const { data } = await getCatalogue();
  return NextResponse.json(data, {
    headers: { "cache-control": "public, max-age=1800" },
  });
}
