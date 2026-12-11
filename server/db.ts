import { Client, types } from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';

// Возвращает DATE как строку 'YYYY-MM-DD', чтобы избежать сдвига даты при конвертации часовых поясов
types.setTypeParser(1082, (val: string) => val);

export const REQUIRED_PROJECT_TABLES = [
  'GN_department',
  'GN_budget_network_item',
  'PAO__budget_network_item',
  'GN_contractor',
  'GN_dogovor',
  'GN_departament_object',
  'GN_primary_documents',
  'GN_primary_document_objects',
  'GN_primary_document_budget_items',
  'GN_primary_document_pao_budget_items',
  'GN_primary_document_expense_departments',
  'GN_primary_document_months',
  'GN_invest_okdp_tko_is_prit',
  'GN_invest_ogruz_rekvizit',
  'GN_equipment_manufacturer',
  'GN_equipment_type',
  'GN_import_substitution_history',
  'GN_equipment_model',
  'GN_contracts',
  'GN_gazprom_telecom',
  'GN_invest_program',
  'GN_contract_additional_agreements',
  'GN_bdr',
  'GN_bdr_objects',
  'GN_bdr_limit_calculation',
  'GN_satellite_gt_numbers',
  'GN_cellular_account',
  'GN_satellites',
  'GN_satellite_xml_monthly',
  'GN_cellular_identifier',
  'GN_cellular_tariff_plan',
  'GN_cellular',
  'GN_import_substitution',
  'app_notes_notebooks',
  'app_notes_sections',
  'app_notes_pages',
  'app_notes_tags',
  'app_notes_page_tags',
  'app_dashboard_tile_statuses',
  'app_dashboard_settings',
] as const;

// Таблицы, которые нужно создавать вручную: сервер их не создает при запуске
// (либо падает при их отсутствии, либо делает ALTER/FK к ним).
export const MANUAL_PROJECT_TABLES: ReadonlySet<string> = new Set([
  'PAO__budget_network_item',
  'GN_dogovor',
  'GN_invest_okdp_tko_is_prit',
  'GN_invest_ogruz_rekvizit',
  'GN_equipment_type',
  'GN_equipment_model',
  'GN_contracts',
  'GN_invest_program',
  'GN_contract_additional_agreements',
  'GN_bdr',
  'GN_bdr_limit_calculation',
  'GN_satellites',
  'GN_satellite_gt_numbers',
]);

// Создает подключение к базе PostgreSQL по переменным окружения.
export async function createDbClient(): Promise<Client> {
  const client = new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || '',
    database: process.env.PGDATABASE || 'postgres',
    connectionTimeoutMillis: 3000,
  });
  await client.connect();
  return client;
}

export async function ensureDatabaseTables(client: Client): Promise<void> {
  const requiredTables = [
    'GN_invest_okdp_tko_is_prit',
    'GN_invest_ogruz_rekvizit',
    'GN_contracts',
    'GN_invest_program',
    'GN_contract_additional_agreements',
    'GN_bdr_limit_calculation',
    'GN_satellite_gt_numbers',
    'GN_satellites',
  ];

  const result = await client.query<{ table_name: string }>(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = current_schema()
        AND table_name = ANY($1::text[])`,
    [requiredTables]
  );

  const existingTables = new Set(result.rows.map((row) => row.table_name));
  const missingTables = requiredTables.filter((tableName) => !existingTables.has(tableName));

  if (missingTables.length > 0) {
    throw new Error(`Required database tables are missing: ${missingTables.join(', ')}`);
  }
}

export async function ensureGazpromTelecomTable(client: Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS "GN_gazprom_telecom" (
      "GN_gazprom_telecom_id" SERIAL PRIMARY KEY,
      "tariff" TEXT NOT NULL DEFAULT '',
      "provided_services" TEXT NOT NULL DEFAULT '',
      "service_identifier" TEXT NOT NULL DEFAULT '',
      "description" TEXT NOT NULL DEFAULT '',
      "tariff_groups" TEXT NOT NULL DEFAULT '',
      "unit" TEXT NOT NULL DEFAULT '',
      "GN_dogovor_FK" INTEGER REFERENCES "GN_dogovor"("GN_dgv_id") ON DELETE SET NULL,
      "quantity" TEXT NOT NULL DEFAULT '',
      "monthly_tariff" NUMERIC(15, 2),
      "PAO_budget_network_item_FK" INTEGER REFERENCES "PAO__budget_network_item"("PAO_b_id") ON DELETE SET NULL,
      "GN_department_FK" INTEGER REFERENCES "GN_department"("GN_Dep_id") ON DELETE SET NULL,
      "GN_departament_object_FK" INTEGER REFERENCES "GN_departament_object"("GN_do_id") ON DELETE SET NULL,
      "note" TEXT NOT NULL DEFAULT ''
    )
  `);

  await client.query(`
    ALTER TABLE "GN_gazprom_telecom"
      ADD COLUMN IF NOT EXISTS "GN_dogovor_FK" INTEGER
        REFERENCES "GN_dogovor"("GN_dgv_id") ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS "GN_departament_object_FK" INTEGER
        REFERENCES "GN_departament_object"("GN_do_id") ON DELETE SET NULL
  `);

  const legacyColumn = await client.query<{ column_name: string }>(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'GN_gazprom_telecom'
      AND column_name = 'GN_contract_FK'
  `);

  await client.query('BEGIN');
  try {
    await client.query(`
      ALTER TABLE "GN_gazprom_telecom"
        ADD COLUMN IF NOT EXISTS "GN_dogovor_FK" INTEGER
          REFERENCES "GN_dogovor"("GN_dgv_id") ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS "GN_departament_object_FK" INTEGER
          REFERENCES "GN_departament_object"("GN_do_id") ON DELETE SET NULL
    `);
    if (legacyColumn.rows.length > 0) {
      await client.query(`
        UPDATE "GN_gazprom_telecom" gt
        SET "GN_dogovor_FK" = contracts."GN_contract_dogovor_FK"
        FROM "GN_contracts" contracts
        WHERE gt."GN_contract_FK" = contracts."GN_contract_id"
          AND gt."GN_dogovor_FK" IS NULL
      `);
      await client.query(`
        ALTER TABLE "GN_gazprom_telecom"
          DROP COLUMN "GN_contract_FK"
      `);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export async function ensureContractColumns(client: Client): Promise<void> {
  const dateColumns = [
    'GN_contract_date',
    'GN_contract_term_from',
    'GN_contract_term_to',
  ];

  const textColumns = [
    'GN_contract_side',
    'GN_contract_asez_number',
  ];

  const allRequired = [...dateColumns, ...textColumns];

  const result = await client.query<{ column_name: string }>(
    `SELECT column_name
       FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'GN_contracts'
        AND column_name = ANY($1::text[])`,
    [allRequired]
  );

  const existingColumns = new Set(result.rows.map((row) => row.column_name));

  for (const columnName of dateColumns) {
    if (!existingColumns.has(columnName)) {
      await client.query(`ALTER TABLE "GN_contracts" ADD COLUMN IF NOT EXISTS "${columnName}" DATE`);
    }
  }

  for (const columnName of textColumns) {
    if (!existingColumns.has(columnName)) {
      await client.query(`ALTER TABLE "GN_contracts" ADD COLUMN IF NOT EXISTS "${columnName}" TEXT DEFAULT ''`);
    }
  }

  await client.query(`
    ALTER TABLE "GN_contracts"
      ADD COLUMN IF NOT EXISTS "GN_contract_approval_status" TEXT NOT NULL DEFAULT 'действующий',
      ADD COLUMN IF NOT EXISTS "GN_contract_limit" NUMERIC,
      ADD COLUMN IF NOT EXISTS "GN_contract_vat" TEXT NOT NULL DEFAULT '22%',
      ADD COLUMN IF NOT EXISTS "GN_contract_fact" NUMERIC,
      ADD COLUMN IF NOT EXISTS "GN_contract_fact_date" DATE,
      ADD COLUMN IF NOT EXISTS "GN_contract_basis" TEXT NOT NULL DEFAULT '17.1.9'
  `);
}

export async function ensureDogovorColumns(client: Client): Promise<void> {
  await client.query(`
    ALTER TABLE "GN_dogovor"
      ADD COLUMN IF NOT EXISTS "GN_dogovor_date" DATE,
      ADD COLUMN IF NOT EXISTS "GN_dogovor_signer_FK" INTEGER
        REFERENCES "GN_department"("GN_Dep_id") ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS "GN_dogovor_note" TEXT,
      ADD COLUMN IF NOT EXISTS "GN_dogovor_personal_account" TEXT NOT NULL DEFAULT ''
  `);
}

export async function ensureBdrPersonalAccountColumn(client: Client): Promise<void> {
  await client.query(`
    DO $$
    BEGIN
      LOCK TABLE "GN_bdr" IN ACCESS EXCLUSIVE MODE;
      IF NOT EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = '"GN_bdr"'::regclass
          AND attname = 'GN_bdr_personal_account'
          AND NOT attisdropped
      ) THEN
        ALTER TABLE "GN_bdr" ADD COLUMN "GN_bdr_personal_account" TEXT NOT NULL DEFAULT '';
        UPDATE "GN_bdr" b
        SET "GN_bdr_personal_account" = COALESCE((
          SELECT CASE WHEN COUNT(DISTINCT account) = 1 THEN MIN(account) ELSE '' END
          FROM (
            SELECT btrim(value, E' \\t\\r\\n') AS account
            FROM regexp_split_to_table(d."GN_dogovor_personal_account", E'\\r?\\n') AS value
          ) accounts
          WHERE account <> ''
        ), '')
        FROM "GN_dogovor" d
        WHERE d."GN_dgv_id" = b."GN_dogovor_FK";
      END IF;
    END $$;
  `);
}

export async function ensureBdrOptionalCreationColumns(client: Client): Promise<void> {
  await client.query(`
    ALTER TABLE "GN_bdr"
      ALTER COLUMN "GN_bdr_kol-vo" DROP NOT NULL,
      ALTER COLUMN "GN_bdr_edin.limit" DROP NOT NULL,
      ALTER COLUMN "GN_bdr_limit" DROP NOT NULL
  `);
}

export async function ensureBdrExpenseDepartmentColumn(client: Client): Promise<void> {
  await client.query(`
    ALTER TABLE "GN_bdr"
      ADD COLUMN IF NOT EXISTS "GN_bdr_expense_department_FK" INTEGER
        REFERENCES "GN_department"("GN_Dep_id") ON DELETE SET NULL
  `);
}

export async function ensureBdrObjectsTable(client: Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS "GN_bdr_objects" (
      "GN_bdr_ID" INTEGER NOT NULL REFERENCES "GN_bdr"("GN_bdr_ID") ON DELETE CASCADE,
      "GN_do_id" INTEGER NOT NULL REFERENCES "GN_departament_object"("GN_do_id") ON DELETE RESTRICT,
      "sort_order" INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY ("GN_bdr_ID", "GN_do_id")
    )
  `);
  await client.query(`
    INSERT INTO "GN_bdr_objects" ("GN_bdr_ID", "GN_do_id", "sort_order")
    SELECT b."GN_bdr_ID", b."GN_departament_object_FK", 0
    FROM "GN_bdr" b
    WHERE b."GN_departament_object_FK" IS NOT NULL
    ON CONFLICT ("GN_bdr_ID", "GN_do_id") DO NOTHING
  `);
}

export async function ensurePrimaryDocumentsTables(client: Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS "GN_primary_documents" (
      "GN_primary_document_id" SERIAL PRIMARY KEY,
      "GN_department_FK" INTEGER REFERENCES "GN_department"("GN_Dep_id") ON DELETE SET NULL,
      "GN_dogovor_FK" INTEGER REFERENCES "GN_dogovor"("GN_dgv_id") ON DELETE SET NULL,
      "personal_account" TEXT NOT NULL DEFAULT '',
      "document_month" TEXT NOT NULL DEFAULT 'october',
      "amount_with_vat" NUMERIC(15, 2) NOT NULL DEFAULT 0,
      "details" TEXT NOT NULL DEFAULT '',
      "details_enabled" BOOLEAN NOT NULL DEFAULT FALSE,
      "general_note" TEXT NOT NULL DEFAULT '',
      "edo_arrival_date" DATE,
      "sed_launch_date" DATE,
      "sed_launched" BOOLEAN NOT NULL DEFAULT FALSE,
      "note" TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS "GN_primary_document_objects" (
      "primary_document_id" INTEGER NOT NULL REFERENCES "GN_primary_documents"("GN_primary_document_id") ON DELETE CASCADE,
      "object_id" INTEGER NOT NULL REFERENCES "GN_departament_object"("GN_do_id") ON DELETE RESTRICT,
      PRIMARY KEY ("primary_document_id", "object_id")
    );

    CREATE TABLE IF NOT EXISTS "GN_primary_document_budget_items" (
      "primary_document_id" INTEGER NOT NULL REFERENCES "GN_primary_documents"("GN_primary_document_id") ON DELETE CASCADE,
      "budget_item_id" INTEGER NOT NULL REFERENCES "GN_budget_network_item"("GN_b_id") ON DELETE RESTRICT,
      PRIMARY KEY ("primary_document_id", "budget_item_id")
    );

    CREATE TABLE IF NOT EXISTS "GN_primary_document_pao_budget_items" (
      "primary_document_id" INTEGER NOT NULL REFERENCES "GN_primary_documents"("GN_primary_document_id") ON DELETE CASCADE,
      "budget_item_id" INTEGER NOT NULL REFERENCES "PAO__budget_network_item"("PAO_b_id") ON DELETE RESTRICT,
      PRIMARY KEY ("primary_document_id", "budget_item_id")
    );

    CREATE TABLE IF NOT EXISTS "GN_primary_document_expense_departments" (
      "primary_document_id" INTEGER NOT NULL REFERENCES "GN_primary_documents"("GN_primary_document_id") ON DELETE CASCADE,
      "department_id" INTEGER NOT NULL REFERENCES "GN_department"("GN_Dep_id") ON DELETE RESTRICT,
      PRIMARY KEY ("primary_document_id", "department_id")
    );

    CREATE TABLE IF NOT EXISTS "GN_primary_document_months" (
      "primary_document_id" INTEGER NOT NULL REFERENCES "GN_primary_documents"("GN_primary_document_id") ON DELETE CASCADE,
      "document_month" TEXT NOT NULL,
      "amount_with_vat" NUMERIC(15, 2),
      "edo_arrival_date" DATE,
      "sed_launch_date" DATE,
      "sed_launched" BOOLEAN NOT NULL DEFAULT FALSE,
      "accepted_in_1c" BOOLEAN NOT NULL DEFAULT FALSE,
      "note" TEXT NOT NULL DEFAULT '',
      PRIMARY KEY ("primary_document_id", "document_month")
    )
  `);

  await client.query(`
    ALTER TABLE "GN_primary_documents"
      ADD COLUMN IF NOT EXISTS "general_note" TEXT NOT NULL DEFAULT ''
  `);

  await client.query(`
    ALTER TABLE "GN_primary_document_months"
      ADD COLUMN IF NOT EXISTS "accepted_in_1c" BOOLEAN NOT NULL DEFAULT FALSE
  `);

  await client.query(`
    ALTER TABLE "GN_primary_documents"
      ADD COLUMN IF NOT EXISTS "details_enabled" BOOLEAN;
    UPDATE "GN_primary_documents"
      SET "details_enabled" = (btrim("details") <> '')
      WHERE "details_enabled" IS NULL;
    ALTER TABLE "GN_primary_documents"
      ALTER COLUMN "details_enabled" SET DEFAULT FALSE,
      ALTER COLUMN "details_enabled" SET NOT NULL
  `);

  await client.query(`
    ALTER TABLE "GN_primary_documents"
      ADD COLUMN IF NOT EXISTS "sed_launched" BOOLEAN;
    UPDATE "GN_primary_documents"
      SET "sed_launched" = ("sed_launch_date" IS NOT NULL)
      WHERE "sed_launched" IS NULL;
    ALTER TABLE "GN_primary_documents"
      ALTER COLUMN "sed_launched" SET DEFAULT FALSE,
      ALTER COLUMN "sed_launched" SET NOT NULL
  `);

  const accountColumn = await client.query<{ column_name: string }>(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'GN_primary_documents'
      AND column_name = 'personal_account'
  `);
  if (accountColumn.rows.length === 0) {
    await client.query(`
      ALTER TABLE "GN_primary_documents"
        ADD COLUMN "personal_account" TEXT NOT NULL DEFAULT ''
    `);
    await client.query(`
      UPDATE "GN_primary_documents" primary_document
      SET "personal_account" = btrim(trim(BOTH E'\\r' FROM split_part(dogovor."GN_dogovor_personal_account", E'\\n', 1)))
      FROM "GN_dogovor" dogovor
      WHERE dogovor."GN_dgv_id" = primary_document."GN_dogovor_FK"
        AND dogovor."GN_dogovor_personal_account" <> ''
    `);
  }

  const monthColumn = await client.query<{ column_name: string }>(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'GN_primary_documents'
      AND column_name = 'document_month'
  `);
  if (monthColumn.rows.length === 0) {
    await client.query(`
      ALTER TABLE "GN_primary_documents"
        ADD COLUMN "document_month" TEXT NOT NULL DEFAULT 'october'
    `);
    await client.query(`
      UPDATE "GN_primary_documents"
      SET "document_month" = CASE EXTRACT(MONTH FROM "edo_arrival_date")
        WHEN 11 THEN 'november'
        WHEN 12 THEN 'december'
        ELSE 'october'
      END
      WHERE "document_month" = 'october'
    `);
  }

  await client.query(`
    INSERT INTO "GN_primary_document_months"
      ("primary_document_id", "document_month", "amount_with_vat", "edo_arrival_date", "sed_launch_date", "sed_launched", "note")
    SELECT "GN_primary_document_id", "document_month", "amount_with_vat", "edo_arrival_date", "sed_launch_date", "sed_launched", "note"
    FROM "GN_primary_documents"
    ON CONFLICT ("primary_document_id", "document_month") DO NOTHING
  `);

  await client.query(`
    INSERT INTO "GN_primary_document_pao_budget_items" ("primary_document_id", "budget_item_id")
    SELECT legacy_relation."primary_document_id", pao_item."PAO_b_id"
    FROM "GN_primary_document_budget_items" legacy_relation
    JOIN "GN_budget_network_item" legacy_item
      ON legacy_item."GN_b_id" = legacy_relation."budget_item_id"
    JOIN (
      SELECT "PAO__budget_network_item", MIN("PAO_b_id") AS "PAO_b_id"
      FROM "PAO__budget_network_item"
      GROUP BY "PAO__budget_network_item"
      HAVING COUNT(*) = 1
    ) pao_item
      ON pao_item."PAO__budget_network_item" = legacy_item."GN_budget_network_item"
    ON CONFLICT ("primary_document_id", "budget_item_id") DO NOTHING
  `);
}

export async function ensureNotesTables(client: Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS "app_notes_notebooks" (
      "id" BIGSERIAL PRIMARY KEY,
      "title" TEXT NOT NULL,
      "position" INTEGER NOT NULL DEFAULT 0,
      "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS "app_notes_sections" (
      "id" BIGSERIAL PRIMARY KEY,
      "notebook_id" BIGINT NOT NULL REFERENCES "app_notes_notebooks"("id") ON DELETE CASCADE,
      "title" TEXT NOT NULL,
      "position" INTEGER NOT NULL DEFAULT 0,
      "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS "app_notes_pages" (
      "id" BIGSERIAL PRIMARY KEY,
      "section_id" BIGINT NOT NULL REFERENCES "app_notes_sections"("id") ON DELETE CASCADE,
      "title" TEXT NOT NULL DEFAULT '',
      "content" JSONB NOT NULL DEFAULT '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb,
      "content_text" TEXT NOT NULL DEFAULT '',
      "search_vector" TSVECTOR NOT NULL DEFAULT ''::tsvector,
      "position" INTEGER NOT NULL DEFAULT 0,
      "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS "app_notes_tags" (
      "id" BIGSERIAL PRIMARY KEY,
      "name" TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS "app_notes_page_tags" (
      "page_id" BIGINT NOT NULL REFERENCES "app_notes_pages"("id") ON DELETE CASCADE,
      "tag_id" BIGINT NOT NULL REFERENCES "app_notes_tags"("id") ON DELETE CASCADE,
      PRIMARY KEY ("page_id", "tag_id")
    );

    CREATE UNIQUE INDEX IF NOT EXISTS "app_notes_tags_name_lower_uq"
      ON "app_notes_tags" (LOWER("name"));
    CREATE INDEX IF NOT EXISTS "app_notes_sections_notebook_position_idx"
      ON "app_notes_sections" ("notebook_id", "position", "id");
    CREATE INDEX IF NOT EXISTS "app_notes_pages_section_position_idx"
      ON "app_notes_pages" ("section_id", "position", "id");
    CREATE INDEX IF NOT EXISTS "app_notes_pages_search_idx"
      ON "app_notes_pages" USING GIN ("search_vector");

    UPDATE "app_notes_pages"
    SET "search_vector" = TO_TSVECTOR('simple', CONCAT_WS(' ', "title", "content_text"))
    WHERE "search_vector" = ''::tsvector;
  `);
}

export async function ensureDashboardTileStatusesTable(client: Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS "app_dashboard_tile_statuses" (
      "tile_key" TEXT PRIMARY KEY,
      "status" TEXT NOT NULL CHECK ("status" IN ('red', 'yellow', 'green')),
      "updated_by" TEXT NOT NULL,
      "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export async function ensureDashboardSettingsTable(client: Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS "app_dashboard_settings" (
      "setting_key" TEXT PRIMARY KEY,
      "setting_value" TEXT NOT NULL,
      "updated_by" TEXT NOT NULL,
      "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    INSERT INTO "app_dashboard_settings" ("setting_key", "setting_value", "updated_by")
    VALUES ('bdr_field', 'БДР26корр', 'system')
    ON CONFLICT ("setting_key") DO NOTHING;
  `);
}

// Приводит входное значение к конечному числу или выбрасывает ошибку для некорректных полей.
export function toFiniteNumber(value: unknown, fieldLabel: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ${fieldLabel}`);
  }
  return parsed;
}

export function buildFallbackCalculationLine(quantity: number, limit: number, unitLimit: number): import('./config.js').LimitCalculationResponseLine {
  if (quantity === 0) {
    return { lineOrder: 1, quantity: 0, tariff: 0, note: '' };
  }

  return {
    lineOrder: 1,
    quantity,
    tariff: (limit - unitLimit) / quantity,
    note: '',
  };
}

export async function ensureSatellitesXmlTable(client: Client): Promise<void> {
  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_satellite_xml_monthly" (
       "id" SERIAL PRIMARY KEY,
       "mac_norm" TEXT NOT NULL,
       "month_name" TEXT NOT NULL,
       "branch" TEXT,
       "tariff" TEXT,
       "tariff_note" TEXT,
       "status" TEXT NOT NULL DEFAULT 'склад',
       "amount_without_vat" NUMERIC(18,2) NOT NULL DEFAULT 0,
       "uploaded_by" TEXT NOT NULL,
       "uploaded_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
       UNIQUE ("mac_norm", "month_name")
     )`
  );

  await client.query(
    `ALTER TABLE "GN_satellite_xml_monthly"
     ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'склад'`
  );

  await client.query(
    `ALTER TABLE "GN_satellite_xml_monthly"
     ADD COLUMN IF NOT EXISTS "tariff_note" TEXT`
  );
}

export async function ensureSatelliteGtNumbersTable(client: Client): Promise<void> {
  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_satellite_gt_numbers" (
       "GN_satellite_gt_numbers_id" SERIAL NOT NULL UNIQUE,
       "GN_satellite_gt_number" TEXT NOT NULL,
       PRIMARY KEY("GN_satellite_gt_numbers_id")
     )`
  );
}

export async function ensureSatelliteColumns(client: Client): Promise<void> {
  await client.query(
    `ALTER TABLE "GN_satellites"
     ADD COLUMN IF NOT EXISTS "GN_satellite_description" TEXT`
  );

  await client.query(
    `ALTER TABLE "GN_satellites"
     ADD COLUMN IF NOT EXISTS "GN_satellite_gt_numbers_FK" INTEGER REFERENCES "GN_satellite_gt_numbers"("GN_satellite_gt_numbers_id") ON DELETE SET NULL`
  );

  await client.query(
    `ALTER TABLE "GN_satellites"
     ADD COLUMN IF NOT EXISTS "GN_satellite_diameter" TEXT`
  );

  await client.query(
    `ALTER TABLE "GN_satellites"
     ADD COLUMN IF NOT EXISTS "GN_satellite_power" TEXT`
  );

  await client.query(
    `ALTER TABLE "GN_satellites"
     ADD COLUMN IF NOT EXISTS "GN_satellite_model" TEXT`
  );

  await client.query(
    `ALTER TABLE "GN_satellites"
     ADD COLUMN IF NOT EXISTS "GN_satellite_modem" TEXT`
  );
}

function toNullableText(value: unknown): string | null {
  const normalized = String(value ?? '').trim();
  return normalized === '' ? null : normalized;
}

function excelSerialToDateString(value: unknown): string | null {
  if (value == null || value === '') return null;

  if (typeof value === 'number' && Number.isFinite(value)) {
    const converted = XLSX.SSF.parse_date_code(value);
    if (!converted) return null;

    const month = String(converted.m).padStart(2, '0');
    const day = String(converted.d).padStart(2, '0');
    return `${converted.y}-${month}-${day}`;
  }

  const text = String(value).trim();
  if (!text) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

  const asNumber = Number(text.replace(',', '.'));
  if (Number.isFinite(asNumber)) {
    const converted = XLSX.SSF.parse_date_code(asNumber);
    if (!converted) return null;
    const month = String(converted.m).padStart(2, '0');
    const day = String(converted.d).padStart(2, '0');
    return `${converted.y}-${month}-${day}`;
  }

  return null;
}

type CellularImportRow = {
  account: string | null;
  clientName: string | null;
  contractNumber: string | null;
  identifier: string;
  icc: string | null;
  status: string | null;
  activationDate: string | null;
  zone: string | null;
  tariffPlan: string;
  tariffPlanEnabledDate: string | null;
};

function parseCellularRowsFromXlsx(xlsxFilePath: string): CellularImportRow[] {
  const workbook = XLSX.readFile(xlsxFilePath);
  if (workbook.SheetNames.length === 0) {
    return [];
  }

  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json<Array<unknown>>(sheet, { header: 1, defval: '' });

  if (rawRows.length === 0) {
    return [];
  }

  const headers = rawRows[0].map((cell) => String(cell ?? '').trim());
  const columnIndexByHeader = new Map<string, number>();
  headers.forEach((header, index) => {
    columnIndexByHeader.set(header, index);
  });

  const requiredHeaders = ['Идентификатор', 'Тарифный план'];
  if (!requiredHeaders.every((header) => columnIndexByHeader.has(header))) {
    return [];
  }

  const rows: CellularImportRow[] = [];

  for (let rowIndex = 1; rowIndex < rawRows.length; rowIndex += 1) {
    const row = rawRows[rowIndex];

    const identifier = String(row[columnIndexByHeader.get('Идентификатор') ?? -1] ?? '').trim();
    const tariffPlan = String(row[columnIndexByHeader.get('Тарифный план') ?? -1] ?? '').trim();

    if (!identifier || !tariffPlan) {
      continue;
    }

    rows.push({
      account: toNullableText(row[columnIndexByHeader.get('Л/С') ?? -1]),
      clientName: toNullableText(row[columnIndexByHeader.get('Клиент') ?? -1]),
      contractNumber: toNullableText(row[columnIndexByHeader.get('Номер договора') ?? -1]),
      identifier,
      icc: toNullableText(row[columnIndexByHeader.get('ICC') ?? -1]),
      status: toNullableText(row[columnIndexByHeader.get('Статус') ?? -1]),
      activationDate: excelSerialToDateString(row[columnIndexByHeader.get('Дата активации') ?? -1]),
      zone: toNullableText(row[columnIndexByHeader.get('Зона') ?? -1]),
      tariffPlan,
      tariffPlanEnabledDate: excelSerialToDateString(row[columnIndexByHeader.get('Тарифный план включен') ?? -1]),
    });
  }

  return rows;
}

function findCellularXlsxPath(projectRoot: string): string | null {
  const scriptsDir = path.join(projectRoot, 'scripts');
  if (!fs.existsSync(scriptsDir)) {
    return null;
  }

  const candidates = fs.readdirSync(scriptsDir)
    .filter((name) => name.toLowerCase().endsWith('.xlsx'))
    .sort((a, b) => a.localeCompare(b, 'ru'));

  if (candidates.length === 0) {
    return null;
  }

  return path.join(scriptsDir, candidates[0]);
}

export async function ensureCellularTables(client: Client): Promise<void> {
  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_cellular_identifier" (
       "GN_cellular_identifier_id" SERIAL PRIMARY KEY,
       "GN_cellular_identifier" TEXT NOT NULL UNIQUE,
       "GN_cellular_identifier_fio" TEXT
     )`
  );

  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_cellular_tariff_plan" (
       "GN_cellular_tariff_plan_id" SERIAL PRIMARY KEY,
       "GN_cellular_tariff_plan" TEXT NOT NULL UNIQUE,
       "GN_cellular_tariff_plan_details" TEXT,
       "GN_cellular_tariff_plan_cost" NUMERIC
     )`
  );

  await client.query(
    `ALTER TABLE "GN_cellular_tariff_plan"
     ADD COLUMN IF NOT EXISTS "GN_cellular_tariff_plan_cost" NUMERIC`
  );

  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_cellular_account" (
       "GN_cellular_account_id" SERIAL PRIMARY KEY,
       "GN_cellular_account" TEXT NOT NULL UNIQUE,
       "GN_department_FK" INTEGER NOT NULL REFERENCES "GN_department"("GN_Dep_id") ON DELETE RESTRICT,
       "GN_cellular_account_note" TEXT
     )`
  );

  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_cellular" (
       "GN_cellular_id" SERIAL PRIMARY KEY,
       "GN_cellular_account" TEXT,
       "GN_cellular_client" TEXT,
       "GN_cellular_contract_number" TEXT,
       "GN_cellular_identifier_FK" INTEGER NOT NULL REFERENCES "GN_cellular_identifier"("GN_cellular_identifier_id") ON DELETE RESTRICT,
       "GN_cellular_icc" TEXT,
       "GN_cellular_status" TEXT,
       "GN_cellular_activation_date" DATE,
       "GN_cellular_zone" TEXT,
       "GN_cellular_tariff_plan_FK" INTEGER NOT NULL REFERENCES "GN_cellular_tariff_plan"("GN_cellular_tariff_plan_id") ON DELETE RESTRICT,
       "GN_cellular_tariff_plan_enabled_date" DATE,
       "GN_cellular_updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
       UNIQUE ("GN_cellular_account", "GN_cellular_identifier_FK", "GN_cellular_icc")
     )`
  );

  await client.query(
    `ALTER TABLE "GN_cellular"
     ADD COLUMN IF NOT EXISTS "GN_cellular_updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  );
}

export async function bootstrapCellularFromXlsx(client: Client, projectRoot: string): Promise<void> {
  const countResult = await client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM "GN_cellular"');
  const existingCount = Number(countResult.rows[0]?.count ?? 0);
  if (existingCount > 0) {
    return;
  }

  const xlsxPath = findCellularXlsxPath(projectRoot);
  if (!xlsxPath) {
    return;
  }

  const rows = parseCellularRowsFromXlsx(xlsxPath);
  if (rows.length === 0) {
    return;
  }

  await client.query('BEGIN');
  try {
    for (const row of rows) {
      const identifierInsert = await client.query<{ id: number }>(
        `INSERT INTO "GN_cellular_identifier" ("GN_cellular_identifier")
         VALUES ($1)
         ON CONFLICT ("GN_cellular_identifier")
         DO UPDATE SET "GN_cellular_identifier" = EXCLUDED."GN_cellular_identifier"
         RETURNING "GN_cellular_identifier_id" AS id`,
        [row.identifier]
      );
      const identifierId = identifierInsert.rows[0].id;

      const tariffInsert = await client.query<{ id: number }>(
        `INSERT INTO "GN_cellular_tariff_plan" ("GN_cellular_tariff_plan")
         VALUES ($1)
         ON CONFLICT ("GN_cellular_tariff_plan")
         DO UPDATE SET "GN_cellular_tariff_plan" = EXCLUDED."GN_cellular_tariff_plan"
         RETURNING "GN_cellular_tariff_plan_id" AS id`,
        [row.tariffPlan]
      );
      const tariffId = tariffInsert.rows[0].id;

      await client.query(
        `INSERT INTO "GN_cellular" (
           "GN_cellular_account",
           "GN_cellular_client",
           "GN_cellular_contract_number",
           "GN_cellular_identifier_FK",
           "GN_cellular_icc",
           "GN_cellular_status",
           "GN_cellular_activation_date",
           "GN_cellular_zone",
           "GN_cellular_tariff_plan_FK",
           "GN_cellular_tariff_plan_enabled_date"
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT ("GN_cellular_account", "GN_cellular_identifier_FK", "GN_cellular_icc")
         DO UPDATE SET
           "GN_cellular_client" = EXCLUDED."GN_cellular_client",
           "GN_cellular_contract_number" = EXCLUDED."GN_cellular_contract_number",
           "GN_cellular_status" = EXCLUDED."GN_cellular_status",
           "GN_cellular_activation_date" = EXCLUDED."GN_cellular_activation_date",
           "GN_cellular_zone" = EXCLUDED."GN_cellular_zone",
           "GN_cellular_tariff_plan_FK" = EXCLUDED."GN_cellular_tariff_plan_FK",
           "GN_cellular_tariff_plan_enabled_date" = EXCLUDED."GN_cellular_tariff_plan_enabled_date"`,
        [
          row.account,
          row.clientName,
          row.contractNumber,
          identifierId,
          row.icc,
          row.status,
          row.activationDate,
          row.zone,
          tariffId,
          row.tariffPlanEnabledDate,
        ]
      );
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export async function ensureImportSubstitutionTable(client: Client): Promise<void> {
  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_import_substitution" (
       "GN_import_substitution_id" SERIAL PRIMARY KEY,
       "Подразделение" TEXT NOT NULL,
       "Процент исполнения" NUMERIC(5,2) NOT NULL DEFAULT 0,
       "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
       "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`
  );

  await client.query(
    `ALTER TABLE "GN_import_substitution"
       ADD COLUMN IF NOT EXISTS "GN_import_substitution_okdp_fk" INTEGER REFERENCES "GN_invest_okdp_tko_is_prit"("GN_invest_okdp_tko_is_prit_id") ON DELETE SET NULL,
       ADD COLUMN IF NOT EXISTS "Наименование ТКО" TEXT,
       ADD COLUMN IF NOT EXISTS "GN_import_substitution_equipment_type_fk" INTEGER REFERENCES "GN_equipment_type"("GN_equipment_type_id") ON DELETE SET NULL,
       ADD COLUMN IF NOT EXISTS "GN_import_substitution_vendor_fk" INTEGER REFERENCES "GN_equipment_manufacturer"("GN_equipment_manufacturer_id") ON DELETE SET NULL,
       ADD COLUMN IF NOT EXISTS "Классификация ТКО" TEXT,
       ADD COLUMN IF NOT EXISTS "ЕРРП" TEXT NOT NULL DEFAULT 'НЕТ',
       ADD COLUMN IF NOT EXISTS "ЕРМТР" TEXT NOT NULL DEFAULT 'НЕТ',
       ADD COLUMN IF NOT EXISTS "Регистрационный номер ТКО" TEXT,
       ADD COLUMN IF NOT EXISTS "Количество" NUMERIC(18,2),
      ADD COLUMN IF NOT EXISTS "Выведен из эксплуатации" NUMERIC(18,0) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "Инвентарный" TEXT,
       ADD COLUMN IF NOT EXISTS "ИМЯ" TEXT,
       ADD COLUMN IF NOT EXISTS "СЕРИЙНЫЙ НОМЕР" TEXT,
       ADD COLUMN IF NOT EXISTS "Замещенное импортное ТКО" TEXT,
       ADD COLUMN IF NOT EXISTS "Кол-во выводенного импортного ТКО" NUMERIC(18,2),
       ADD COLUMN IF NOT EXISTS "Статья затрат ТКО" TEXT NOT NULL DEFAULT 'ПЭН',
      ADD COLUMN IF NOT EXISTS "СЧЕТ УЧЕТА" TEXT,
      ADD COLUMN IF NOT EXISTS "Статус закупки" TEXT NOT NULL DEFAULT 'план',
       ADD COLUMN IF NOT EXISTS "Платеж ТР без НДС" NUMERIC(18,2),
       ADD COLUMN IF NOT EXISTS "Год" INTEGER,
       ADD COLUMN IF NOT EXISTS "Примечание" TEXT,
       ADD COLUMN IF NOT EXISTS "ЭКСПЛ" TEXT NOT NULL DEFAULT 'НЕТ',
      ADD COLUMN IF NOT EXISTS "ПЛАН" TEXT NOT NULL DEFAULT 'РЕЗЕРВ',
      ADD COLUMN IF NOT EXISTS "ГРУППА" TEXT NOT NULL DEFAULT 'офис',
       ADD COLUMN IF NOT EXISTS "GN_import_substitution_object_fk" INTEGER REFERENCES "GN_departament_object"("GN_do_id") ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS "GN_import_substitution_object_fks" INTEGER[],
       ADD COLUMN IF NOT EXISTS "GN_import_substitution_supplier_fk" INTEGER REFERENCES "GN_contractor"("GN_c_id") ON DELETE SET NULL,
       ADD COLUMN IF NOT EXISTS "GN_import_substitution_ogruz_fk" INTEGER REFERENCES "GN_invest_ogruz_rekvizit"("GN_invest_ogruz_rekvizit_id") ON DELETE SET NULL,
       ADD COLUMN IF NOT EXISTS "оплата" TEXT`
  );

  await client.query(
    `UPDATE "GN_import_substitution"
     SET "СЧЕТ УЧЕТА" = 'МЦ400201'
     WHERE "Статья затрат ТКО" = 'ПЭН'
       AND NULLIF(TRIM("СЧЕТ УЧЕТА"), '') IS NULL`
  );

  await client.query(
    `UPDATE "GN_import_substitution"
     SET "GN_import_substitution_object_fks" = ARRAY["GN_import_substitution_object_fk"]
     WHERE "GN_import_substitution_object_fks" IS NULL
       AND "GN_import_substitution_object_fk" IS NOT NULL`
  );

  await client.query(
    `ALTER TABLE "GN_import_substitution"
       ALTER COLUMN "Выведен из эксплуатации" DROP DEFAULT,
       ALTER COLUMN "Выведен из эксплуатации" TYPE NUMERIC(18,0)
         USING CASE
           WHEN LOWER(TRIM("Выведен из эксплуатации"::TEXT)) = 'да' THEN 1
           WHEN LOWER(TRIM("Выведен из эксплуатации"::TEXT)) = 'нет' THEN 0
           WHEN NULLIF(TRIM("Выведен из эксплуатации"::TEXT), '') IS NULL THEN 0
           ELSE ROUND("Выведен из эксплуатации"::NUMERIC)
         END,
       ALTER COLUMN "Выведен из эксплуатации" SET DEFAULT 0`
  );

  await client.query(`
    CREATE TABLE IF NOT EXISTS "GN_import_substitution_history" (
          "id" BIGSERIAL PRIMARY KEY,
          "label" TEXT NOT NULL,
          "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "changes" JSONB NOT NULL
    )
  `);
  await client.query(`ALTER TABLE "GN_import_substitution_history" ADD COLUMN IF NOT EXISTS "changed_by" TEXT`);
}

export async function ensureOgruzReferenceColumns(client: Client): Promise<void> {
  await client.query(
    `ALTER TABLE "GN_invest_ogruz_rekvizit"
       ADD COLUMN IF NOT EXISTS "GN_department_FK" INTEGER REFERENCES "GN_department"("GN_Dep_id") ON DELETE SET NULL,
       ADD COLUMN IF NOT EXISTS "GN_departament_object_FK" INTEGER REFERENCES "GN_departament_object"("GN_do_id") ON DELETE SET NULL,
       ADD COLUMN IF NOT EXISTS "Почтовый адрес" TEXT`
  );
}

export async function ensureEquipmentModelReferenceColumns(client: Client): Promise<void> {
  await client.query(
    `ALTER TABLE "GN_equipment_model"
       ADD COLUMN IF NOT EXISTS "GN_equipment_department_FK" INTEGER REFERENCES "GN_department"("GN_Dep_id") ON DELETE SET NULL,
       ADD COLUMN IF NOT EXISTS "GN_equipment_budget_item_FK" INTEGER REFERENCES "GN_budget_network_item"("GN_b_id") ON DELETE SET NULL,
       ADD COLUMN IF NOT EXISTS "GN_equipment_object_FK" INTEGER REFERENCES "GN_departament_object"("GN_do_id") ON DELETE SET NULL`
  );
}

export async function ensureObjectDepartmentColumns(client: Client): Promise<void> {
  const tableExists = await client.query<{ exists: boolean }>(
    'SELECT to_regclass($1) IS NOT NULL AS exists',
    ['public.GN_departament_object'],
  );
  if (!tableExists.rows[0]?.exists) return;

  await client.query(
    `ALTER TABLE "GN_departament_object"
       ADD COLUMN IF NOT EXISTS "GN_department_FKs" INTEGER[]`
  );
  await client.query(
    `UPDATE "GN_departament_object"
        SET "GN_department_FKs" = ARRAY["GN_department_FK"]::INTEGER[]
      WHERE "GN_department_FKs" IS NULL
        AND "GN_department_FK" IS NOT NULL`
  );
}

export async function ensureReferenceTables(client: Client): Promise<void> {
  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_department" (
       "GN_Dep_id" SERIAL PRIMARY KEY,
       "GN_department" TEXT NOT NULL
     )`
  );
  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_contractor" (
       "GN_c_id" SERIAL PRIMARY KEY,
       "GN_contarctor" TEXT NOT NULL
     )`
  );
  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_budget_network_item" (
       "GN_b_id" SERIAL PRIMARY KEY,
       "GN_budget_network_item" TEXT NOT NULL,
       "Кратко" TEXT NOT NULL DEFAULT ''
     )`
  );
  await client.query(
    `ALTER TABLE "GN_budget_network_item"
       ADD COLUMN IF NOT EXISTS "Кратко" TEXT NOT NULL DEFAULT ''`
  );
  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_equipment_manufacturer" (
       "GN_equipment_manufacturer_id" SERIAL PRIMARY KEY,
       "GN_equipment_manufacturer" TEXT NOT NULL,
       "Полное название" TEXT,
       "СТРАНА" TEXT,
       "Доп. информация" TEXT
     )`
  );
  await client.query(
    `ALTER TABLE "GN_equipment_manufacturer"
       ADD COLUMN IF NOT EXISTS "Полное название" TEXT,
       ADD COLUMN IF NOT EXISTS "СТРАНА" TEXT,
       ADD COLUMN IF NOT EXISTS "Доп. информация" TEXT`
  );
  await client.query(
    `CREATE TABLE IF NOT EXISTS "GN_departament_object" (
       "GN_do_id" SERIAL PRIMARY KEY,
       "GN_departament_object" TEXT NOT NULL,
       "GN_department_FK" INTEGER NOT NULL,
       "GN_department_FKs" INTEGER[]
     )`
  );
}

export async function ensureReferenceSequences(client: Client): Promise<void> {
  const sequences = [
    ['GN_departament_object', 'GN_do_id'],
    ['GN_department', 'GN_Dep_id'],
    ['GN_contractor', 'GN_c_id'],
    ['GN_dogovor', 'GN_dgv_id'],
  ] as const;

  for (const [tableName, idColumn] of sequences) {
    const tableExists = await client.query<{ exists: boolean }>(
      'SELECT to_regclass($1) IS NOT NULL AS exists',
      [`public.${tableName}`],
    );
    if (!tableExists.rows[0]?.exists) continue;

    await client.query(
      `SELECT setval(
         pg_get_serial_sequence(format('%I', $1::text), $2::text),
         COALESCE(MAX("${idColumn}"), 1),
         COUNT(*) > 0
       )
       FROM "${tableName}"`,
      [tableName, idColumn],
    );
  }
}

export async function ensureExcelImportDeletionColumns(client: Client): Promise<void> {
  const tables = [
    'GN_bdr',
    'GN_import_substitution',
    'GN_cellular_identifier',
    'GN_invest_okdp_tko_is_prit',
    'GN_invest_ogruz_rekvizit',
    'GN_equipment_manufacturer',
  ];

  for (const tableName of tables) {
    await client.query(`ALTER TABLE "${tableName}" ADD COLUMN IF NOT EXISTS "is_deleted" BOOLEAN NOT NULL DEFAULT FALSE`);
    await client.query(`ALTER TABLE "${tableName}" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ`);
  }

  await client.query(`ALTER TABLE "GN_bdr" ADD COLUMN IF NOT EXISTS "GN_bdr_calculation" TEXT NOT NULL DEFAULT ''`);
  await client.query(`ALTER TABLE "GN_bdr" ADD COLUMN IF NOT EXISTS "GN_bdr_bdr25_corr" NUMERIC`);
  await client.query(`ALTER TABLE "GN_bdr" ADD COLUMN IF NOT EXISTS "GN_bdr_bdr25_corr_kol_vo" NUMERIC`);
  await client.query(`ALTER TABLE "GN_bdr" ADD COLUMN IF NOT EXISTS "GN_bdr_bdr26" NUMERIC`);
  await client.query(`ALTER TABLE "GN_bdr" ADD COLUMN IF NOT EXISTS "GN_bdr_bdr26_kol_vo" NUMERIC`);
  await client.query(`ALTER TABLE "GN_bdr" ADD COLUMN IF NOT EXISTS "GN_bdr_bdr26_corr" NUMERIC`);
  await client.query(`ALTER TABLE "GN_bdr" ADD COLUMN IF NOT EXISTS "GN_bdr_bdr26_corr_kol_vo" NUMERIC`);
  await client.query(`ALTER TABLE "GN_bdr" ADD COLUMN IF NOT EXISTS "GN_bdr_bdr27_kol_vo" NUMERIC`);
  await client.query(`ALTER TABLE "GN_bdr" ADD COLUMN IF NOT EXISTS "GN_bdr_bdr27" NUMERIC`);
}