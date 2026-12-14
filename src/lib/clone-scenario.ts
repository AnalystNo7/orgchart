import { randomUUID } from "node:crypto";
import { prisma } from "./db";

// Allocate keys before insertion so every reference points into the same snapshot.
export function cloneScenarioData(sourceId: string, name: string, description?: string | null) {
  return prisma.$transaction(async (tx) => {
    const source = await tx.scenario.findUniqueOrThrow({ where: { id: sourceId } });
    const copy = await tx.scenario.create({
      data: { name, description, status: "DRAFT", createdFromId: sourceId,
        columnNames: source.columnNames ?? undefined },
    });
    const scenarioId = copy.id;
    const where = { scenarioId: sourceId };
    const departments = await tx.department.findMany({ where });
    const employees = await tx.employee.findMany({ where });
    const contracts = await tx.contract.findMany({ where });
    const periods = await tx.employeeContract.findMany({ where });
    const keys = (rows: { id: string }[]) =>
      new Map(rows.map(row => [row.id, randomUUID()]));
    const deptIds = keys(departments);
    const empIds = keys(employees);
    const contractIds = keys(contracts);

    await tx.department.createMany({
      data: departments.map(d => ({
        scenarioId, id: deptIds.get(d.id)!, originId: d.originId ?? d.id,
        name: d.name, cfo: d.cfo, shetilType: d.shetilType, sortOrder: d.sortOrder,
        parentId: d.parentId ? deptIds.get(d.parentId) : null,
      })),
    });
    await tx.employee.createMany({
      data: employees.map(e => ({
        scenarioId, id: empIds.get(e.id)!, originId: e.originId ?? e.id,
        departmentId: deptIds.get(e.departmentId)!, fullName: e.fullName,
        position: e.position, category: e.category, fte: e.fte,
        costRate: e.costRate, tariffId: e.tariffId,
      })),
    });
    for (const d of departments) {
      if (d.headId) await tx.department.update({
        where: { id: deptIds.get(d.id)!, scenarioId },
        data: { headId: empIds.get(d.headId) },
      });
    }
    await tx.contract.createMany({
      data: contracts.map(c => ({
        scenarioId, id: contractIds.get(c.id)!, name: c.name, type: c.type,
        status: c.status, amount: c.amount, expectedAmount: c.expectedAmount,
        amountAutoCalc: c.amountAutoCalc, description: c.description, clientId: c.clientId,
        periodStart: c.periodStart, periodEnd: c.periodEnd,
      })),
    });
    await tx.employeeContract.createMany({
      data: periods.map(p => ({
        scenarioId, employeeId: empIds.get(p.employeeId)!, contractId: contractIds.get(p.contractId)!,
        periodStart: p.periodStart, periodEnd: p.periodEnd, fte: p.fte, revenueStatus: p.revenueStatus,
      })),
    });
    return copy;
  }, { isolationLevel: "RepeatableRead", timeout: 60000 });
}
