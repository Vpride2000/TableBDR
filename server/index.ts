import 'dotenv/config';
import express from 'express';
import { setupRoutes } from './routes.js';
import { registerCurrentUserRoute } from './currentUser.js';
import { createDbClient, ensureDatabaseTables, ensureContractColumns, ensureDogovorColumns, ensureBdrPersonalAccountColumn, ensureBdrOptionalCreationColumns, ensureBdrExpenseDepartmentColumn, ensureBdrObjectsTable, ensurePrimaryDocumentsTables, ensureSatellitesXmlTable, ensureSatelliteColumns, ensureSatelliteGtNumbersTable, ensureCellularTables, bootstrapCellularFromXlsx, ensureImportSubstitutionTable, ensureOgruzReferenceColumns, ensureEquipmentModelReferenceColumns, ensureObjectDepartmentColumns, ensureReferenceTables, ensureReferenceSequences, ensureExcelImportDeletionColumns, ensureGazpromTelecomTable, ensureNotesTables, ensureDashboardTileStatusesTable, ensureDashboardSettingsTable, REQUIRED_PROJECT_TABLES, MANUAL_PROJECT_TABLES } from './db.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Точка входа backend-приложения.
// Загружает переменные окружения, создает Express-приложение,
// настраивает маршруты и инициализирует базу данных перед запуском.
const PORT = process.env.SERVER_PORT ? Number(process.env.SERVER_PORT) : 4000;
const SSO_TRUST_LOCAL_PROXY = process.env.SSO_TRUST_LOCAL_PROXY === 'true';
const CORS_ALLOWED_ORIGINS = process.env.CORS_ALLOWED_ORIGINS?.split(',').map((origin) => origin.trim()).filter(Boolean) || ['*'];

const app = express();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

// Разрешаем CORS для фронтенда на другом хосте/порту.
const CORS_ALLOW_CREDENTIALS = process.env.CORS_ALLOW_CREDENTIALS === 'true';
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const isAllowedOrigin = origin && (CORS_ALLOWED_ORIGINS.includes('*') || CORS_ALLOWED_ORIGINS.includes(origin));

  if (isAllowedOrigin) {
    const allowOrigin = CORS_ALLOWED_ORIGINS.includes('*') ? '*' : origin;
    res.setHeader('Access-Control-Allow-Origin', allowOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');

    if (allowOrigin !== '*' && CORS_ALLOW_CREDENTIALS) {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }

    if (allowOrigin !== '*') {
      res.setHeader('Vary', 'Origin');
    }
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }

  next();
});

// Use JSON payloads if needed later
app.use(express.json({ limit: '10mb' }));

registerCurrentUserRoute(app, SSO_TRUST_LOCAL_PROXY);

app.get('/', (_req, res): void => {
  res.type('html').send(`<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Статус backend</title>
</head>
<body>
  <main>
    <h1>Статус backend и базы данных</h1>
    <p>HTTP-сервер: <strong>Работает</strong></p>
    <p>База данных: <strong id="database-status">Проверяется...</strong></p>
    <p id="database-details"></p>
    <h2>Таблицы проекта</h2>
    <p id="tables-summary">Проверка таблиц...</p>
    <ul id="table-list"></ul>
    <button id="refresh-button" type="button">Обновить</button>
    <p id="last-checked"></p>
  </main>
  <script>
    const databaseStatus = document.getElementById('database-status');
    const databaseDetails = document.getElementById('database-details');
    const tablesSummary = document.getElementById('tables-summary');
    const tableList = document.getElementById('table-list');
    const lastChecked = document.getElementById('last-checked');
    const refreshButton = document.getElementById('refresh-button');

    async function refreshStatus() {
      refreshButton.disabled = true;
      try {
        const response = await fetch('/api/status', { cache: 'no-store' });
        const status = await response.json();
        const connected = status.database.status === 'connected';

        databaseStatus.textContent = connected ? 'Доступна' : 'Недоступна';
        databaseDetails.textContent = connected
          ? 'База: ' + status.database.name + ', схема: ' + (status.database.schema || 'не определена')
          : status.message;

        tableList.replaceChildren();
        status.tables.forEach(function (table) {
          const item = document.createElement('li');
          const tableStatus = table.exists === null
            ? 'не проверена'
            : table.exists ? 'есть' : 'ОТСУТСТВУЕТ';
          item.textContent = table.name + ': ' + tableStatus
            + (table.manual ? ' [создается вручную, не создается при запуске сервера]' : '');
          tableList.appendChild(item);
        });

        const existingCount = status.tables.filter(function (table) {
          return table.exists === true;
        }).length;
        tablesSummary.textContent = connected
          ? 'В наличии: ' + existingCount + ' из ' + status.tables.length
          : 'Проверка таблиц невозможна без подключения к базе данных.';
        lastChecked.textContent = 'Последняя проверка: ' + new Date().toLocaleString('ru-RU');
      } catch (_error) {
        databaseStatus.textContent = 'Статус не получен';
        databaseDetails.textContent = 'Не удалось получить ответ от backend.';
        tablesSummary.textContent = 'Не удалось проверить таблицы.';
        lastChecked.textContent = 'Последняя проверка: ' + new Date().toLocaleString('ru-RU');
      } finally {
        refreshButton.disabled = false;
      }
    }

    refreshButton.addEventListener('click', refreshStatus);
    refreshStatus();
    window.setInterval(refreshStatus, 15000);
  </script>
</body>
</html>`);
});

app.get('/api/status', async (_req, res): Promise<void> => {
  let client: Awaited<ReturnType<typeof createDbClient>> | undefined;

  try {
    client = await createDbClient();
    const result = await client.query<{
      database_name: string;
      schema_name: string | null;
      table_name: string;
      table_exists: boolean;
    }>(
      `SELECT current_database() AS database_name,
              current_schema() AS schema_name,
              expected.table_name,
              tables.table_name IS NOT NULL AS table_exists
         FROM UNNEST($1::text[]) AS expected(table_name)
         LEFT JOIN information_schema.tables AS tables
           ON tables.table_schema = current_schema()
          AND tables.table_name = expected.table_name
          AND tables.table_type = 'BASE TABLE'
        ORDER BY expected.table_name`,
      [REQUIRED_PROJECT_TABLES]
    );

    const tables = result.rows.map((row) => ({
      name: row.table_name,
      exists: row.table_exists,
      manual: MANUAL_PROJECT_TABLES.has(row.table_name),
    }));
    const allTablesPresent = tables.every((table) => table.exists);
    const firstRow = result.rows[0];

    res.status(allTablesPresent ? 200 : 503).json({
      database: {
        status: 'connected',
        name: firstRow.database_name,
        schema: firstRow.schema_name,
      },
      tables,
      allTablesPresent,
      message: allTablesPresent ? 'Все таблицы проекта найдены.' : 'В базе отсутствуют некоторые таблицы проекта.',
    });
  } catch (error) {
    console.error('Failed to check database status', error);
    res.status(503).json({
      database: { status: 'unavailable' },
      tables: REQUIRED_PROJECT_TABLES.map((name) => ({ name, exists: null, manual: MANUAL_PROJECT_TABLES.has(name) })),
      allTablesPresent: false,
      message: 'Не удалось подключиться к базе данных.',
    });
  } finally {
    if (client) {
      await client.end();
    }
  }
});

setupRoutes(app);

async function initializeDatabase(): Promise<void> {
  const client = await createDbClient();

  try {
    // Проверяем и создаем обязательные таблицы, если они отсутствуют.
    await ensureDatabaseTables(client);
    await ensureSatelliteGtNumbersTable(client);
    await ensureContractColumns(client);
    await ensureSatelliteColumns(client);
    await ensureSatellitesXmlTable(client);
    await ensureCellularTables(client);
    await ensureReferenceTables(client);
    await ensureDogovorColumns(client);
    await ensureBdrPersonalAccountColumn(client);
    await ensureBdrOptionalCreationColumns(client);
    await ensureBdrExpenseDepartmentColumn(client);
    await ensureBdrObjectsTable(client);
    await ensurePrimaryDocumentsTables(client);
    await ensureGazpromTelecomTable(client);
    await ensureImportSubstitutionTable(client);
    await ensureOgruzReferenceColumns(client);
    await ensureEquipmentModelReferenceColumns(client);
    await ensureObjectDepartmentColumns(client);
    await ensureReferenceSequences(client);
    await ensureExcelImportDeletionColumns(client);
    await ensureNotesTables(client);
    await ensureDashboardTileStatusesTable(client);
    await ensureDashboardSettingsTable(client);
    await bootstrapCellularFromXlsx(client, PROJECT_ROOT);
  } finally {
    await client.end();
  }
}

function start(): void {
  const onListen = () => {
    console.log(`🚀 Backend listening at http://localhost:${PORT}`);
  };
  if (SSO_TRUST_LOCAL_PROXY) {
    app.listen(PORT, '127.0.0.1', onListen);
  } else {
    app.listen(PORT, onListen);
  }

  void initializeDatabase().catch((err: unknown) => {
    console.error('Database initialization failed; the status page remains available', err);
  });
}

start();
