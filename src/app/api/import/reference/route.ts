import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { createContractSchema } from "@/lib/validations/contract";

const monthlyRow = z.object({
  employeeCode: z.string().trim().min(1),
  tariff: z.string().optional(),
  costRate: z.number().optional(),
  contractName: z.string().trim().min(1),
  contractDescription: z.string().optional(),
  contractAmount: z.number().nonnegative().optional(),
  month: z.union([z.number().positive(), z.string().min(1)]),
  fte: z.number().nonnegative(),
});
const card = createContractSchema.omit({ amountAutoCalc: true }).extend({
  type: z.enum(["REVENUE", "EXPENSE"]).optional(),
  status: z.enum(["CONCLUDED", "PLANNED"]).optional(),
  periodStart: z.iso.date().optional(),
  periodEnd: z.iso.date().optional(),
});
const request = z.object({
  scenarioId: z.string().min(1),
  mode: z.enum(["merge", "replace"]),
  preview: z.boolean(),
  token: z.string().optional(),
  confirmed: z.boolean().optional(),
}).and(z.discriminatedUnion("format", [
  z.object({ format: z.literal("cards"), rows: z.array(card).min(1) }),
  z.object({ format: z.literal("monthly"), rows: z.array(monthlyRow).min(1) }),
]));

type Input = z.infer<typeof request>;
type Card = z.infer<typeof card>;
type Period = Prisma.EmployeeContractCreateManyInput;
class InvalidImport extends Error {}
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const periodKey = (employee: string, code: string, start: Date) =>
  JSON.stringify([employee, code, start.toISOString()]);

function monthBounds(value: string | number) {
  const date = typeof value === "number" ? new Date((value - 25569) * 86400000)
    : new Date(value);
  const y = date.getUTCFullYear(), m = date.getUTCMonth();
  if (!Number.isFinite(y) || y < 1900 || y > 9999) throw new InvalidImport("Некорректный месяц");
  return [new Date(Date.UTC(y, m, 1)), new Date(Date.UTC(y, m + 1, 0))];
}

async function run(tx: Prisma.TransactionClient, input: Input) {
  const { scenarioId, mode, format, rows } = input;
  const replace = mode === "replace";
  const where = { scenarioId };
  const scenario = await tx.scenario.findUniqueOrThrow({ where: { id: scenarioId } });
  const existing = await tx.contract.findMany({ where, orderBy: { id: "asc" } });
  const old = new Map(existing.map(c => [norm(c.name), c]));
  const links = await tx.employeeContract.findMany({ where, orderBy: { id: "asc" } });
  const employees = format === "monthly" ? await tx.employee.findMany({
    where, select: { id: true, fullName: true, updatedAt: true }, orderBy: { id: "asc" },
  }) : [];
  const employeeIds = new Map<string, string | null>();
  for (const e of employees) {
    const key = norm(e.fullName);
    employeeIds.set(key, employeeIds.has(key) ? null : e.id);
  }

  const cards = new Map<string, Card>();
  const assignments = new Map<string, Period>();
  const missing = new Set<string>();
  const changes = new Map<string, { tariffId?: string; costRate?: number }>();
  if (input.format === "cards") {
    for (const row of input.rows) {
      const key = norm(row.name);
      if (cards.has(key)) throw new InvalidImport("Повтор кода " + row.name);
      cards.set(key, row);
    }
  } else {
    const tariffs = new Map((await tx.tariff.findMany()).map(t => [t.name, t.id]));
    for (const row of input.rows) {
      const [start, end] = monthBounds(row.month);
      const key = norm(row.contractName);
      const c = cards.get(key) ?? { name: row.contractName };
      const first = start.toISOString().slice(0, 10), last = end.toISOString().slice(0, 10);
      if (!c.periodStart || c.periodStart > first) c.periodStart = first;
      if (!c.periodEnd || c.periodEnd < last) c.periodEnd = last;
      if (row.contractAmount != null) c.expectedAmount = Math.max(c.expectedAmount ?? 0, row.contractAmount);
      if (row.contractDescription) c.description ||= row.contractDescription;
      cards.set(key, c);

      const employeeId = employeeIds.get(norm(row.employeeCode));
      if (!employeeId) {
        missing.add(row.employeeCode);
        continue;
      }
      const change = changes.get(employeeId) ?? {};
      const tariff = row.tariff?.toUpperCase().replace(/^([КK])-?([1-6])$/, "K-$2");
      if (tariff && tariffs.has(tariff)) change.tariffId ??= tariffs.get(tariff);
      if (row.costRate && row.costRate > 0) change.costRate ??= row.costRate;
      if (Object.keys(change).length) changes.set(employeeId, change);

      const id = periodKey(employeeId, key, start);
      if (assignments.has(id)) throw new InvalidImport("Повтор периода для " + row.employeeCode + " / " + row.contractName + " / " + first);
      // Resolve new contract IDs only after validation.
      assignments.set(id, { scenarioId, employeeId, contractId: key, periodStart: start, periodEnd: end,
        fte: row.fte, revenueStatus: "PLANNED" });
    }
    if (replace && missing.size) throw new InvalidImport(
      "Замена отменена. Не найдено однозначное соответствие сотрудникам (" + missing.size + "): " +
      [...missing].slice(0, 10).join(", "));
  }

  const ids = new Map<string, string>();
  const added: Prisma.ContractCreateManyInput[] = [];
  const updated: { id: string; data: Card }[] = [];
  for (const [key, c] of cards) {
    const prev = old.get(key);
    const periodStart = c.periodStart ? new Date(c.periodStart) : prev?.periodStart;
    const periodEnd = c.periodEnd ? new Date(c.periodEnd) : prev?.periodEnd;
    if (!periodStart || !periodEnd || periodStart > periodEnd)
      throw new InvalidImport("Проверьте даты договора " + c.name);
    const id = prev?.id ?? randomUUID();
    ids.set(key, id);
    if (prev) {
      // Monthly bounds describe the supplied rows, not a change to the signed term.
      if (format === "monthly") {
        delete c.periodStart;
        delete c.periodEnd;
      }
      updated.push({ id, data: c });
    } else {
      added.push({ ...c, id, scenarioId, type: c.type ?? "REVENUE",
        status: c.status ?? (format === "cards" ? "CONCLUDED" : "PLANNED"), periodStart, periodEnd });
    }
  }
  const removed = new Set(existing.filter(c => replace && !cards.has(norm(c.name))).map(c => c.id));
  const codes = new Map(existing.map(c => [c.id, norm(c.name)]));
  const obsolete: string[] = [];
  const revised: { id: string; fte: number; periodEnd: Date }[] = [];
  for (const link of links) {
    const key = periodKey(link.employeeId, codes.get(link.contractId)!, link.periodStart);
    const next = assignments.get(key);
    if (next) {
      assignments.delete(key);
      if (Number(link.fte) !== next.fte || (replace && +link.periodEnd !== +next.periodEnd)) {
        revised.push({ id: link.id, fte: Number(next.fte),
          periodEnd: replace ? new Date(next.periodEnd) : link.periodEnd });
      }
    } else if (removed.has(link.contractId) || (replace && format === "monthly")) {
      obsolete.push(link.id);
    }
  }

  const summary = {
    scenario: scenario.name, contractsCreated: added.length, contractsUpdated: updated.length,
    contractsDeleted: removed.size, periodsCreated: assignments.size, periodsUpdated: revised.length,
    periodsDeleted: obsolete.length, employeesUpdated: changes.size, employeesNotFound: missing.size,
    notFoundNames: [...missing].slice(0, 20),
  };
  const token = createHash("sha256").update(JSON.stringify([
    scenarioId, mode, format, rows, existing, links, employees, summary,
  ])).digest("hex");
  if (input.preview) return { ...summary, token };
  if (token !== input.token || (replace && !input.confirmed))
    throw new InvalidImport("Подтвердите актуальный предварительный просмотр.");

  if (obsolete.length) await tx.employeeContract.deleteMany({ where: { scenarioId, id: { in: obsolete } } });
  if (removed.size) await tx.contract.deleteMany({ where: { scenarioId, id: { in: [...removed] } } });
  await tx.contract.createMany({ data: added });
  for (const { id, data } of updated) {
    await tx.contract.update({ where: { id, scenarioId }, data: { ...data,
      periodStart: data.periodStart ? new Date(data.periodStart) : undefined,
      periodEnd: data.periodEnd ? new Date(data.periodEnd) : undefined } });
  }
  for (const [id, data] of changes) await tx.employee.update({ where: { id, scenarioId }, data });
  for (const { id, ...data } of revised) await tx.employeeContract.update({ where: { id, scenarioId }, data });
  await tx.employeeContract.createMany({
    data: [...assignments.values()].map(p => ({ ...p, contractId: ids.get(p.contractId)! })),
  });
  return summary;
}

export async function POST(req: NextRequest) {
  const parsed = request.safeParse(await req.json());
  if (!parsed.success) {
    const path = parsed.error.issues[0].path;
    return NextResponse.json({ error: "Проверьте данные импорта " +
      (typeof path[1] === "number" ? "(запись " + (path[1] + 1) + ", " + String(path[2]) + ")" : path.join(".")) },
      { status: 400 });
  }
  try {
    const result = await prisma.$transaction(tx => run(tx, parsed.data),
      { isolationLevel: "Serializable", timeout: 120000 });
    return NextResponse.json(result, { status: parsed.data.preview ? 200 : 201 });
  } catch (error) {
    if (error instanceof InvalidImport) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("Contract import rolled back", error);
    return NextResponse.json({ error: "Импорт отменён. Проверьте сценарий и повторите предпросмотр." }, { status: 409 });
  }
}
