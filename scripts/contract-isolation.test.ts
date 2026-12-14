// DATABASE_URL must point to a dedicated test schema. Run with npx tsx scripts/contract-isolation.test.ts.
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import * as list from "../src/app/api/contracts/route";
import * as item from "../src/app/api/contracts/[id]/route";
import { POST as assign } from "../src/app/api/employee-contracts/route";
import { POST as upload } from "../src/app/api/import/reference/route";
import { POST as clone } from "../src/app/api/scenarios/[id]/clone/route";
import { executeTool } from "../src/lib/ai/tool-executor";
import { prisma } from "../src/lib/db";
import { calculatePnl } from "../src/lib/pnl-calculator";
import { executeUndo, executeRedo } from "../src/lib/action-logger";

const req = (scenarioId: string, data?: unknown) =>
  new NextRequest("http://localhost/?scenarioId=" + scenarioId, data === undefined ? {} :
    { method: "POST", body: JSON.stringify(data) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const start = new Date("2026-01-01"), end = new Date("2026-12-31");
const card = { type: "REVENUE", status: "CONCLUDED", amount: 100000000,
  periodStart: "2026-01-01", periodEnd: "2026-12-31" };
const created: string[] = [];
async function run() {
  assert.match(new URL(process.env.DATABASE_URL!).searchParams.get("schema") ?? "", /^test/);
  const a = (await prisma.scenario.create({ data: { name: "Isolation A" } })).id;
  created.push(a);
  const b = (await prisma.scenario.create({ data: { name: "Isolation B" } })).id;
  created.push(b);
  const dept = await prisma.department.create({ data: { scenarioId: a, name: "Dept", shetilType: "REVENUE" } });
  const emp = await prisma.employee.create({ data: { scenarioId: a, departmentId: dept.id,
    fullName: "Test", position: "Test", category: "PP", costRate: 1000 } });
  const get = async (id: string) => (await list.GET(req(id))).json();
  const names = async (id: string) => (await get(id)).map((c: {name: string}) => c.name);
  const ca = await (await list.POST(req(a, { ...card, name: "A" }))).json();
  await list.POST(req(a, { ...card, name: "B" }));
  assert.equal((await list.POST(req(a, { ...card, name: " a " }))).status, 409);
  assert.equal((await list.GET(req(""))).status, 400);
  assert.deepEqual(await get(b), []);
  const cb = await (await list.POST(req(b, { ...card, name: "A", amount: 1 }))).json();
  assert.equal((await item.GET(req(b), ctx(ca.id))).status, 404);
  assert.equal((await item.PUT(req(b, {amount: 0}), ctx(ca.id))).status, 404);
  assert.equal((await item.DELETE(req(b), ctx(ca.id))).status, 404);
  const link = { employeeId: emp.id, contractId: cb.id, fte: 1, revenueStatus: "PLANNED" as const,
    periodStart: start, periodEnd: end };
  assert.equal((await assign(req(b, link))).status, 404);
  await assert.rejects(prisma.employeeContract.create({ data: { ...link, scenarioId: a } }), {code:"P2003"});
  await prisma.employeeContract.createMany({ data: Array.from({length: 12}, (_, i) => ({
    ...link, scenarioId: a, contractId: ca.id, periodStart: new Date(Date.UTC(2026, i, 1)),
    periodEnd: new Date(Date.UTC(2026, i + 1, 0)),
  })) });
  const copy = await (await clone(req(a, {name: "Copy"}), ctx(a))).json();
  created.push(copy.id);
  const ai = JSON.parse(await executeTool("clone_scenario", {newName: "AI copy"}, a));
  assert.ok(ai.id);
  created.push(ai.id);
  const pnl = (id: string) => Promise.all((["earning","fte","transfer"] as const).map(async mode =>
    (await calculatePnl(id, "combined", start, end, mode))[0].revenue));
  const original = await pnl(a);
  assert.equal(original[0], 100000000);
  for (const id of [copy.id, ai.id]) {
    const [c, empty] = await get(id);
    assert.notEqual(c.id, ca.id);
    assert.equal(c._count.employees, 12);
    assert.equal(empty._count.employees, 0);
    assert.deepEqual(await pnl(id), original);
    const periods = await prisma.employeeContract.findMany({where:{scenarioId:id},orderBy:{periodStart:"asc"}});
    periods.forEach((p,i) => {
      assert.notEqual(p.employeeId, emp.id);
      assert.equal(p.contractId, c.id);
      assert.equal(p.periodStart.getUTCMonth(), i);
      assert.equal(Number(p.fte), 1);
      assert.equal(p.revenueStatus, "PLANNED");
    });
    await item.PUT(req(id, {amount: 150000000}), ctx(c.id));
    assert.equal((await pnl(id))[0], 150000000);
    assert.deepEqual(await pnl(a), original);
    await item.DELETE(req(id), ctx(c.id));
    assert.deepEqual(await names(id), ["B"]);
    await executeUndo(id);
    assert.equal((await get(id))[0]._count.employees, 12);
    await executeRedo(id);
    assert.deepEqual(await names(id), ["B"]);
    assert.deepEqual(await pnl(a), original);
  }
  const send = (payload: object) => upload(req(a, {scenarioId: a, ...payload}));
  async function apply(format: string, rows: unknown[], mode="replace") {
    const input = {format, rows, mode};
    const preview = await (await send({...input, preview:true})).json();
    assert.ok(preview.token, JSON.stringify(preview));
    const result = await send({...input, preview:false, confirmed:true, token:preview.token});
    assert.equal(result.status, 201, await result.text());
    return preview;
  }
  const cards = [{name:"A", amount:42}, {...card, name:"C"}];
  await apply("cards", cards, "merge");
  assert.deepEqual(await names(a), ["A","B","C"]);
  await apply("cards", cards);
  assert.deepEqual(await names(a), ["A","C"]);
  assert.equal((await get(a))[0]._count.employees,12);
  const monthly = [{contractName:"A", employeeCode:"Test", month:"2026-02-01", fte:0.4}];
  await apply("monthly", monthly, "merge");
  assert.equal((await get(a))[0]._count.employees,12);
  const payload = {format:"monthly", rows:monthly, mode:"replace", preview:true};
  const {token} = await (await send(payload)).json();
  assert.equal((await send({...payload, token, preview:false})).status,400);
  assert.equal((await send({...payload, rows:[]})).status,400);
  assert.equal((await send({...payload, rows:[{...monthly[0],employeeCode:"unknown"}]})).status,400);
  assert.equal((await get(a))[0]._count.employees,12);
  assert.equal((await apply("monthly",monthly)).periodsDeleted,11);
  assert.equal((await apply("monthly",monthly)).periodsCreated,0);
  assert.equal((await get(a))[0]._count.employees,1);
  assert.equal((await send({...payload,token,confirmed:true,preview:false})).status,400);
  assert.equal(Number((await get(b))[0].amount),1);
  console.log("PASS isolation, clone API/AI, P&L boundaries, undo/redo, import modes");
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const id of created.reverse()) await prisma.scenario.delete({where:{id}});
  await prisma.$disconnect();
});
