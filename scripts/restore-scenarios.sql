-- For use only with restore-scenarios.mjs and a fresh migrated target.
\set ON_ERROR_STOP on
\set VERBOSITY terse
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '10s';

DO $$
BEGIN
  IF current_database() <> 'orgchart' OR
     NOT EXISTS (SELECT FROM dev_mvp5_restore._prisma_migrations
                 WHERE migration_name = '20261214000000_contract_scenario' AND finished_at IS NOT NULL)
     OR NOT EXISTS (SELECT FROM public."Scenario")
     OR NOT EXISTS (SELECT FROM public."User" WHERE "isAdmin") THEN
    RAISE EXCEPTION 'Check source database, admin and destination migrations';
  END IF;
END $$;

CREATE TEMP TABLE tally (entity text PRIMARY KEY, source_rows bigint, copied_rows bigint) ON COMMIT DROP;

-- Copy by column name. Cast schema-specific PostgreSQL enums through text.
-- The Department -> Employee -> Department cycle is closed after both inserts.
DO $$
DECLARE
  names text[] := string_to_array('User Scenario Tariff Department Employee Client GapPassport AiConversation KnowledgeDocument KnowledgeChunk PnlCache Competency RoleCompetency EmployeeCompetency Process ProcessKpi ProcessParticipant ProcessDiagram ProcessStep ProcessStepLink Goal GoalKpi GoalDepartmentLink PipelineDeal Budget BudgetLine AIInsight AIRecommendation LlmSetting AiPromptSetting ActionLog Contract EmployeeContract',' ');
  t text;
  cols text;
  vals text;
  n bigint;
  m bigint;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='dev_mvp5_restore' AND tablename <> '_prisma_migrations' LOOP
    IF NOT t = ANY(names) THEN RAISE EXCEPTION 'Unexpected target table %', t; END IF;
    EXECUTE format('LOCK TABLE dev_mvp5_restore.%I IN ACCESS EXCLUSIVE MODE',t);
    EXECUTE format('SELECT count(*) FROM dev_mvp5_restore.%I',t) INTO m;
    IF m <> 0 THEN RAISE EXCEPTION 'Target % is not empty', t; END IF;
  END LOOP;
  FOREACH t IN ARRAY names LOOP
    IF EXISTS (
      SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=t
      EXCEPT SELECT column_name FROM information_schema.columns WHERE table_schema='dev_mvp5_restore' AND table_name=t
    ) THEN RAISE EXCEPTION 'Unexpected source columns in %', t; END IF;
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
    INSERT INTO tally VALUES (t,n,NULL);
    IF t IN ('Contract','EmployeeContract') THEN CONTINUE; END IF;
    SELECT string_agg(format('%I',column_name),', ' ORDER BY ordinal_position),
           string_agg(CASE
             WHEN t='Department' AND column_name='headId' THEN 'NULL'
             WHEN udt_schema='dev_mvp5_restore' THEN format('%I::text::dev_mvp5_restore.%I',column_name,udt_name)
             ELSE format('%I',column_name) END,', ' ORDER BY ordinal_position)
      INTO cols, vals FROM information_schema.columns
      WHERE table_schema='dev_mvp5_restore' AND table_name=t;
    EXECUTE format('INSERT INTO dev_mvp5_restore.%I (%s) SELECT %s FROM public.%I',t,cols,vals,t);
    GET DIAGNOSTICS m = ROW_COUNT;
    IF m <> n THEN RAISE EXCEPTION 'Count mismatch in %', t; END IF;
    UPDATE tally SET copied_rows=m WHERE entity=t;
  END LOOP;
END $$;

UPDATE dev_mvp5_restore."Department" d SET "headId"=s."headId"
FROM public."Department" s WHERE d.id=s.id AND s."headId" IS NOT NULL;

CREATE TEMP TABLE owners ON COMMIT DROP AS
SELECT DISTINCT ec."contractId" AS old_id, e."scenarioId" AS owner_id
FROM public."EmployeeContract" ec JOIN public."Employee" e ON e.id=ec."employeeId";

-- Keep unassigned contracts outside operational scenarios.
WITH orphan AS (
  SELECT id FROM public."Contract" c WHERE NOT EXISTS (SELECT FROM owners WHERE old_id=c.id)
), archive AS (
  INSERT INTO dev_mvp5_restore."Scenario" (id,name,status,"updatedAt")
  SELECT gen_random_uuid()::text,'Archive - unassigned contracts','ARCHIVED',now()
  WHERE EXISTS (SELECT FROM orphan) RETURNING id
)
INSERT INTO owners SELECT orphan.id,archive.id FROM orphan CROSS JOIN archive;
CREATE TEMP TABLE mapping ON COMMIT DROP AS
SELECT old_id, owner_id, CASE WHEN row_number() OVER (PARTITION BY old_id ORDER BY owner_id)=1
  THEN old_id ELSE gen_random_uuid()::text END AS new_id FROM owners;
CREATE UNIQUE INDEX ON mapping(old_id,owner_id);

INSERT INTO dev_mvp5_restore."Contract"
(id,"scenarioId",name,type,status,amount,"expectedAmount","amountAutoCalc","periodStart","periodEnd",description,"clientId","createdAt","updatedAt")
SELECT m.new_id,m.owner_id,c.name,c.type::text::dev_mvp5_restore."ContractType",
 c.status::text::dev_mvp5_restore."ContractStatus",c.amount,c."expectedAmount",c."amountAutoCalc",
 c."periodStart",c."periodEnd",c.description,c."clientId",c."createdAt",c."updatedAt"
FROM public."Contract" c JOIN mapping m ON m.old_id=c.id;

INSERT INTO dev_mvp5_restore."EmployeeContract"
(id,"scenarioId","employeeId","contractId","revenueStatus",fte,"periodStart","periodEnd","createdAt","updatedAt")
SELECT p.id,e."scenarioId",p."employeeId",m.new_id,
 p."revenueStatus"::text::dev_mvp5_restore."RevenueProvisionStatus",
 p.fte,p."periodStart",p."periodEnd",p."createdAt",p."updatedAt"
FROM public."EmployeeContract" p JOIN public."Employee" e ON e.id=p."employeeId"
JOIN mapping m ON m.old_id=p."contractId" AND m.owner_id=e."scenarioId";

-- Keep the scenario's historical period operations pointing to the right copy.
UPDATE dev_mvp5_restore."ActionLog" a
SET payload=jsonb_set(a.payload,'{employeeContract,contractId}',to_jsonb(m.new_id))
FROM mapping m WHERE a."scenarioId"=m.owner_id AND m.old_id<>m.new_id
 AND a.payload#>>'{employeeContract,contractId}'=m.old_id;
UPDATE dev_mvp5_restore."ActionLog" a
SET "undoPayload"=jsonb_set(a."undoPayload",'{employeeContract,contractId}',to_jsonb(m.new_id))
FROM mapping m WHERE a."scenarioId"=m.owner_id AND m.old_id<>m.new_id
 AND a."undoPayload"#>>'{employeeContract,contractId}'=m.old_id;

UPDATE tally SET copied_rows=(SELECT count(*) FROM dev_mvp5_restore."Contract") WHERE entity='Contract';
UPDATE tally SET copied_rows=(SELECT count(*) FROM dev_mvp5_restore."EmployeeContract") WHERE entity='EmployeeContract';
UPDATE tally SET copied_rows=(SELECT count(*) FROM dev_mvp5_restore."Scenario") WHERE entity='Scenario';
DO $$
BEGIN
  IF (SELECT count(*) FROM public."Contract") <> (SELECT count(DISTINCT old_id) FROM mapping)
    OR (SELECT count(*) FROM mapping) <> (SELECT count(*) FROM dev_mvp5_restore."Contract")
    OR EXISTS (SELECT FROM tally WHERE entity NOT IN ('Contract','Scenario') AND source_rows IS DISTINCT FROM copied_rows)
    OR EXISTS (
      SELECT FROM mapping m JOIN public."Contract" s ON s.id=m.old_id
      LEFT JOIN dev_mvp5_restore."Contract" d ON d.id=m.new_id AND d."scenarioId"=m.owner_id
      WHERE (to_jsonb(d)-'scenarioId'-'id') IS DISTINCT FROM (to_jsonb(s)-'id')
    ) OR EXISTS (
      SELECT FROM public."EmployeeContract" s
      JOIN public."Employee" e ON e.id=s."employeeId"
      LEFT JOIN dev_mvp5_restore."EmployeeContract" d ON d.id=s.id AND d."scenarioId"=e."scenarioId"
      LEFT JOIN mapping m ON m.old_id=s."contractId" AND m.owner_id=e."scenarioId"
      WHERE m.new_id IS DISTINCT FROM d."contractId"
         OR (to_jsonb(d)-'scenarioId'-'contractId') IS DISTINCT FROM (to_jsonb(s)-'contractId')
    ) THEN RAISE EXCEPTION 'Reconciliation failed'; END IF;
END $$;
SELECT * FROM tally ORDER BY entity;
SELECT s.id, count(DISTINCT c.id) AS contracts, count(p.id) AS periods
FROM dev_mvp5_restore."Scenario" s LEFT JOIN dev_mvp5_restore."Contract" c ON c."scenarioId"=s.id
LEFT JOIN dev_mvp5_restore."EmployeeContract" p ON p."contractId"=c.id GROUP BY s.id ORDER BY periods DESC;
COMMIT;
