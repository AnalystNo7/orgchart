BEGIN;
LOCK TABLE "Contract", "EmployeeContract" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM "Contract") THEN
    RAISE EXCEPTION 'Existing contracts have no scenario. Back up the database and review the transition instructions in tasks/contract-scenario-isolation/REPORT.md before retrying.';
  END IF;
END $$;

-- DropForeignKey
ALTER TABLE "EmployeeContract" DROP CONSTRAINT "EmployeeContract_employeeId_fkey";

-- DropForeignKey
ALTER TABLE "EmployeeContract" DROP CONSTRAINT "EmployeeContract_contractId_fkey";

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "scenarioId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "EmployeeContract" ADD COLUMN     "scenarioId" TEXT NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Employee_id_scenarioId_key" ON "Employee"("id", "scenarioId");

-- CreateIndex
CREATE INDEX "Contract_scenarioId_idx" ON "Contract"("scenarioId");

-- CreateIndex
CREATE UNIQUE INDEX "Contract_id_scenarioId_key" ON "Contract"("id", "scenarioId");

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "Scenario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeContract" ADD CONSTRAINT "EmployeeContract_employeeId_scenarioId_fkey" FOREIGN KEY ("employeeId", "scenarioId") REFERENCES "Employee"("id", "scenarioId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "EmployeeContract" ADD CONSTRAINT "EmployeeContract_contractId_scenarioId_fkey" FOREIGN KEY ("contractId", "scenarioId") REFERENCES "Contract"("id", "scenarioId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Same key as Excel matching: case-insensitive, collapse whitespace.
CREATE UNIQUE INDEX "Contract_scenario_code_key" ON "Contract"
("scenarioId", lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))));
COMMIT;
