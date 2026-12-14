import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createEmployeeContractSchema } from "@/lib/validations/employee-contract";
import { logAction } from "@/lib/action-logger";
import { recalcContractAmount } from "@/lib/contract-auto-calc";

export async function GET(req: NextRequest) {
  const scenarioId = req.nextUrl.searchParams.get("scenarioId");
  if (!scenarioId) return NextResponse.json({ error: "Выберите сценарий" }, { status: 400 });
  const employeeId = req.nextUrl.searchParams.get("employeeId");

  if (!employeeId) {
    return NextResponse.json({ error: "employeeId is required" }, { status: 400 });
  }

  const contracts = await prisma.employeeContract.findMany({
    where: { employeeId, scenarioId },
    include: {
      contract: true,
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(contracts);
}

export async function POST(req: NextRequest) {
  const scenarioId = req.nextUrl.searchParams.get("scenarioId");
  if (!scenarioId) return NextResponse.json({ error: "Выберите сценарий" }, { status: 400 });
  const body = await req.json();
  const parsed = createEmployeeContractSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  if (!await prisma.employee.findUnique({ where: { id: parsed.data.employeeId, scenarioId } })) {
    return NextResponse.json({ error: "Сотрудник не найден" }, { status: 404 });
  }
  // Validate period is within contract period
  const contract = await prisma.contract.findUnique({
    where: { id: parsed.data.contractId, scenarioId },
  });

  if (!contract) {
    return NextResponse.json({ error: "Договор не найден" }, { status: 404 });
  }

  const periodStart = new Date(parsed.data.periodStart);
  const periodEnd = new Date(parsed.data.periodEnd);

  if (periodStart < contract.periodStart || periodEnd > contract.periodEnd) {
    return NextResponse.json(
      { error: "Период обеспечения не должен выходить за срок договора" },
      { status: 400 }
    );
  }

  // Check for overlapping periods
  const overlapping = await prisma.employeeContract.findFirst({
    where: {
      employeeId: parsed.data.employeeId,
      contractId: parsed.data.contractId,
      OR: [
        { periodStart: { lt: periodEnd }, periodEnd: { gt: periodStart } },
      ],
    },
  });

  if (overlapping) {
    return NextResponse.json(
      { error: "Периоды не должны пересекаться. Уже существует период с " +
        new Date(overlapping.periodStart).toLocaleDateString("ru-RU") + " по " +
        new Date(overlapping.periodEnd).toLocaleDateString("ru-RU") },
      { status: 400 }
    );
  }

  const employeeContract = await prisma.employeeContract.create({
    data: {
      scenarioId,
      employeeId: parsed.data.employeeId,
      contractId: parsed.data.contractId,
      revenueStatus: parsed.data.revenueStatus,
      fte: parsed.data.fte,
      periodStart,
      periodEnd,
    },
    include: {
      contract: true,
    },
  });

  await logAction(
    scenarioId,
    "create_employee_contract",
    {
      employeeContract: {
        id: employeeContract.id,
        employeeId: employeeContract.employeeId,
        contractId: employeeContract.contractId,
        revenueStatus: employeeContract.revenueStatus,
        fte: employeeContract.fte.toString(),
        periodStart: employeeContract.periodStart.toISOString(),
        periodEnd: employeeContract.periodEnd.toISOString(),
      },
    },
    { employeeContractId: employeeContract.id }
  );

  // Recalculate contract amount if auto-calc is enabled
  await recalcContractAmount(parsed.data.contractId, scenarioId);

  return NextResponse.json(employeeContract, { status: 201 });
}
