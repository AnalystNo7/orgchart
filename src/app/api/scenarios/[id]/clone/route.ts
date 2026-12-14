import { cloneScenarioData } from "@/lib/clone-scenario";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createScenarioSchema } from "@/lib/validations/scenario";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: sourceId } = await params;
  const body = await req.json();
  const parsed = createScenarioSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const source = await prisma.scenario.findUnique({ where: { id: sourceId } });
  if (!source) {
    return NextResponse.json({ error: "Source scenario not found" }, { status: 404 });
  }

  const result = await cloneScenarioData(sourceId, parsed.data.name, parsed.data.description);
  return NextResponse.json(result, { status: 201 });
}
