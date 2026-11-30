import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import * as XLSXStyle from 'xlsx-js-style';
import { formatHttpError, formatErrorMessage } from '../utils/httpUtils';
import { parseNumericValue } from '../utils/numericValues';
import MainBudgetTableContent from './MainBudgetTableContent';
import ExcelActionToolbar from '../components/ExcelActionToolbar';
import { formatBudgetDepartment } from './budgetDepartment';
import { formatBdrObjectNames } from './bdrObjects';
import { getPastBdrColumns, isDashboardBdrField, type DashboardBdrField } from '../utils/dashboardBdrField';
import { getPrimaryPersonalAccounts } from '../utils/primaryBdr';

// Компонент таблицы лимитов по услугам связи.
// Загружает список BDR-строк, поддерживает сортировку, фильтрацию и редактирование строк.

type Row = Record<string, unknown>;
interface BudgetTableProps {
  onAddRow: () => void;
  onOpenContract: (contractId: number) => void;
  onOpenObject: (rowId: number) => void;
  onOpenDepartment: (rowId: number) => void;
  onOpenContractor: (rowId: number) => void;
  showMainTable?: boolean;
}
type SortDirection = 'asc' | 'desc';
const BDR_UPDATED_EVENT_KEY = 'bdr:last-update';
const BDR_FILTERS_STORAGE_KEY = 'bdr:full-table-filters';
type SelectOption = { value: string; label: string };
const FINANCIAL_NUMBER_FORMATTER = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const BDR_SELECT_CONFIG: Record<string, { endpoint: string; labelKey: string }> = {
  'Статья бюджета УС': { endpoint: '/api/gn/pao-budget-items', labelKey: 'PAO__budget_network_item' },
  Подразделение: { endpoint: '/api/gn/departments', labelKey: 'GN_department' },
  Объект: { endpoint: '/api/gn/objects', labelKey: 'GN_departament_object' },
  Договор: { endpoint: '/api/gn/dogovors', labelKey: 'GN_dogovor' },
  Контрагент: { endpoint: '/api/gn/contractors', labelKey: 'GN_contarctor' },
  'Статья бюджета': { endpoint: '/api/gn/budget-items', labelKey: 'GN_budget_network_item' },
};

const LOCKED_EDIT_COLUMNS = new Set(['Ед. изм.', 'Един. лимит', 'Лицевой счет']);
const EXTRA_NUMERIC_COLUMNS = new Set(['БДР25корр', 'БДР26', 'БДР26корр', 'БДР27']);
const QUANTITY_COLUMNS = new Set(['Кол-во БДР25корр', 'Кол-во БДР26', 'Кол-во БДР26корр', 'Кол-во БДР27']);
const FINANCIAL_EXPORT_COLUMNS = new Set(['Лимит', 'БДР25корр', 'БДР26', 'БДР26корр', 'БДР27', 'Един. лимит']);
const NUMERIC_EXPORT_COLUMNS = new Set(['Кол-во', ...QUANTITY_COLUMNS]);
const EXPENSE_COLUMNS = new Set(['На кого расходы ID', 'На кого расходы']);
const MAIN_HIDDEN_COLUMNS = new Set(['Ед. изм.', 'Един. лимит', 'Предмет договора', 'Примечания', 'Объекты', ...EXPENSE_COLUMNS]);
const COLUMN_TITLES: Record<string, string> = {
  GN_bdr_ID: '№',
  'Статья бюджета УС': 'УС',
  'Статья бюджета': 'ГН',
  'Кол-во': 'Количество',
  Лимит: 'БДР25',
  БДР25корр: 'БДР25корр',
  'Кол-во БДР25корр': 'Кол-во БДР25корр',
  БДР26: 'БДР26',
  'Кол-во БДР26': 'Кол-во БДР26',
  БДР26корр: 'БДР26корр',
  'Кол-во БДР26корр': 'Кол-во БДР26корр',
  БДР27: 'БДР27',
  'Кол-во БДР27': 'Кол-во БДР27',
};
const BDR_CREATE_FIELD_BY_COLUMN: Record<string, string> = {
  'Статья бюджета УС': 'pao_budget_item',
  Подразделение: 'department',
  Объект: 'object_name',
  Договор: 'dogovor',
  РАСЧЕТ: 'calculation',
  Контрагент: 'contractor',
  'Статья бюджета': 'budget_item',
  'Предмет договора': 'predmet_dogovora',
  'Ед. изм.': 'ed_izm',
  'Кол-во': 'kol_vo',
  Лимит: 'limit',
  БДР25корр: 'bdr25_corr',
  'Кол-во БДР25корр': 'bdr25_corr_kol_vo',
  БДР26: 'bdr26',
  'Кол-во БДР26': 'bdr26_kol_vo',
  БДР26корр: 'bdr26_corr',
  'Кол-во БДР26корр': 'bdr26_corr_kol_vo',
  БДР27: 'bdr27',
  'Кол-во БДР27': 'bdr27_kol_vo',
  'Един. лимит': 'edin_limit',
  Примечания: 'comments',
};

interface SortState {
  key: string;
  direction: SortDirection;
}

// Приводит значение в формат, удобный для сортировки.
// Числа и даты сортируются как числа, остальные строки — как нижний регистр.
function parseComparable(value: unknown): number | string {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const asNumber = Number(value);
    if (!Number.isNaN(asNumber) && value.trim() !== '') return asNumber;

    const asDate = Date.parse(value);
    if (!Number.isNaN(asDate)) return asDate;

    return value.toLowerCase();
  }
  if (value == null) return '';
  return String(value).toLowerCase();
}

// Форматирует числовое значение в денежный вид для таблицы бюджета.
function formatFinancialValue(value: unknown): string {
  return FINANCIAL_NUMBER_FORMATTER.format(parseNumericValue(value));
}

function toExcelNumber(value: unknown): number | string {
  if (typeof value === 'number') return value;
  const text = String(value ?? '').trim();
  if (text === '') return '';

  const parsed = Number(text.replace(/\s+/g, '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : text;
}

function readSavedBdrFilters(): Record<string, string> {
  try {
    const storedFilters = localStorage.getItem(BDR_FILTERS_STORAGE_KEY);
    if (!storedFilters) return {};
    const parsed: unknown = JSON.parse(storedFilters);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

interface BudgetTableProps {
  onAddRow: () => void;
  onOpenContract: (contractId: number) => void;
  onOpenObject: (rowId: number) => void;
  onOpenDepartment: (rowId: number) => void;
  onOpenContractor: (rowId: number) => void;
  showMainTable?: boolean;
}

export default function BudgetTable({ onAddRow: onAddRowProp, onOpenContract, onOpenObject, onOpenDepartment, onOpenContractor, showMainTable = true }: BudgetTableProps) {
  const [data, setData] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState | null>({
    key: 'Статья бюджета УС',
    direction: 'asc',
  });
  const [editingRowId, setEditingRowId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Row>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lookupRows, setLookupRows] = useState<Record<string, Row[]>>({});
  const [filters, setFilters] = useState<Record<string, string>>(readSavedBdrFilters);
  const [contractsLookup, setContractsLookup] = useState<Record<string, number>>({});
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [hidePastPeriods, setHidePastPeriods] = useState(true);
  const [currentBdrField, setCurrentBdrField] = useState<DashboardBdrField | null>(null);
  const [bdrFieldError, setBdrFieldError] = useState<string | null>(null);
  const [primaryAccounts, setPrimaryAccounts] = useState<Set<string>>(new Set());
  const [primaryAccountsError, setPrimaryAccountsError] = useState<string | null>(null);

  function setFilter(column: string, value: string): void {
    setFilters((prev) => ({ ...prev, [column]: value }));
  }

  useEffect(() => {
    try {
      localStorage.setItem(BDR_FILTERS_STORAGE_KEY, JSON.stringify(filters));
    } catch {
      return;
    }
  }, [filters]);

  function loadData(): Promise<void> {
    setLoading(true);
    setError(null);

    return fetch('/api/gn/bdr')
      .then((res) => {
        if (!res.ok) throw new Error(formatHttpError(res.status));
        return res.json() as Promise<Row[]>;
      })
      .then((rows) => setData(rows))
      .catch((err: Error) => setError(formatErrorMessage(err)))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    void loadData();
  }, []);

  useEffect(() => {
    let active = true;
    let requestId = 0;

    async function loadPrimaryAccounts(): Promise<void> {
      const currentRequest = ++requestId;
      try {
        const response = await fetch('/api/primary', { cache: 'no-store' });
        if (!response.ok) throw new Error(formatHttpError(response.status));
        const accounts = getPrimaryPersonalAccounts(await response.json());
        if (active && currentRequest === requestId) {
          setPrimaryAccounts(accounts);
          setPrimaryAccountsError(null);
        }
      } catch (requestError) {
        if (active && currentRequest === requestId) {
          setPrimaryAccounts(new Set());
          setPrimaryAccountsError(formatErrorMessage(requestError));
        }
      }
    }

    void loadPrimaryAccounts();
    window.addEventListener('focus', loadPrimaryAccounts);
    return () => {
      active = false;
      window.removeEventListener('focus', loadPrimaryAccounts);
    };
  }, []);

  useEffect(() => {
    if (!hidePastPeriods) return;
    let active = true;
    let requestId = 0;

    async function loadCurrentBdrField(): Promise<void> {
      const currentRequest = ++requestId;
      try {
        const response = await fetch('/api/dashboard/bdr-field');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json() as { field?: unknown };
        if (!isDashboardBdrField(payload.field)) throw new Error('Сервер вернул неизвестный вариант БДР');
        if (active && currentRequest === requestId) {
          setCurrentBdrField(payload.field);
          setBdrFieldError(null);
        }
      } catch (requestError) {
        if (active && currentRequest === requestId) {
          setCurrentBdrField(null);
          setBdrFieldError(requestError instanceof Error ? requestError.message : 'Не удалось загрузить вариант БДР');
        }
      }
    }

    void loadCurrentBdrField();
    window.addEventListener('focus', loadCurrentBdrField);
    return () => {
      active = false;
      window.removeEventListener('focus', loadCurrentBdrField);
    };
  }, [hidePastPeriods]);

  useEffect(() => {
    function onStorage(event: StorageEvent): void {
      if (event.key !== BDR_UPDATED_EVENT_KEY) return;
      void loadData();
    }

    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    async function loadSelectOptions(): Promise<void> {
      const entries = Object.entries(BDR_SELECT_CONFIG);
      const loaded = await Promise.all(
        entries.map(async ([column, config]) => {
          const res = await fetch(config.endpoint);
          if (!res.ok) return [column, [] as Row[]] as const;
          const rows = (await res.json()) as Row[];
          return [column, rows] as const;
        })
      );

      setLookupRows(Object.fromEntries(loaded));
      
      // Load contracts mapping
      try {
        const contractsRes = await fetch('/api/gn/contracts');
        if (contractsRes.ok) {
          const contracts = (await contractsRes.json()) as Row[];
          const lookup: Record<string, number> = {};
          contracts.forEach((contract) => {
            const contractName = String(contract.GN_contract_name ?? '');
            const contractId = Number(contract.GN_contract_id ?? 0);
            if (contractName && contractId > 0) {
              lookup[contractName] = contractId;
            }
          });
          setContractsLookup(lookup);
        }
      } catch (err) {
        console.error('Failed to load contracts:', err);
      }
    }

    void loadSelectOptions();
  }, []);

  const columns = useMemo(() => data.length > 0 ? Object.keys(data[0]) : [], [data]);

  const orderedColumns = useMemo(() => {
    const next = [...columns];
    const contractorIndex = next.indexOf('Контрагент');
    const dogovorIndex = next.indexOf('Договор');

    if (contractorIndex !== -1 && dogovorIndex !== -1 && contractorIndex > dogovorIndex) {
      next[contractorIndex] = 'Договор';
      next[dogovorIndex] = 'Контрагент';
    }

    const paoBudgetItemIndex = next.indexOf('Статья бюджета УС');
    const budgetItemIndex = next.indexOf('Статья бюджета');
    if (paoBudgetItemIndex !== -1 && budgetItemIndex !== -1 && paoBudgetItemIndex !== budgetItemIndex - 1) {
      next.splice(paoBudgetItemIndex, 1);
      const adjustedBudgetItemIndex = next.indexOf('Статья бюджета');
      next.splice(adjustedBudgetItemIndex, 0, 'Статья бюджета УС');
    }

    const personalAccountIndex = next.indexOf('Лицевой счет');
    const contractIndex = next.indexOf('Договор');
    if (personalAccountIndex !== -1 && contractIndex !== -1) {
      next.splice(personalAccountIndex, 1);
      next.splice(next.indexOf('Договор') + 1, 0, 'Лицевой счет');
    }

    return next;
  }, [columns]);

  const visibleMainColumns = useMemo(() => {
    const withExtraColumns = [...orderedColumns];
    const limitIndex = withExtraColumns.indexOf('Лимит');

    EXTRA_NUMERIC_COLUMNS.forEach((column) => {
      if (withExtraColumns.includes(column)) return;

      const insertAt = limitIndex === -1 ? withExtraColumns.length : limitIndex + 1;
      withExtraColumns.splice(insertAt, 0, column);
    });

    const bdrPairs = [
      ['Кол-во', 'Лимит'],
      ['Кол-во БДР25корр', 'БДР25корр'],
      ['Кол-во БДР26', 'БДР26'],
      ['Кол-во БДР26корр', 'БДР26корр'],
      ['Кол-во БДР27', 'БДР27'],
    ];
    const completePairs = bdrPairs.filter(([quantity, value]) =>
      withExtraColumns.includes(quantity) && withExtraColumns.includes(value)
    );
    const pairedColumns = new Set(completePairs.flat());
    const firstPairIndex = withExtraColumns.findIndex((column) => pairedColumns.has(column));

    if (firstPairIndex !== -1) {
      const insertIndex = withExtraColumns
        .slice(0, firstPairIndex)
        .filter((column) => !pairedColumns.has(column))
        .length;
      const nonPairColumns = withExtraColumns.filter((column) => !pairedColumns.has(column));
      nonPairColumns.splice(insertIndex, 0, ...completePairs.flat());
      return nonPairColumns.filter((col) => !MAIN_HIDDEN_COLUMNS.has(col));
    }

    return withExtraColumns.filter((col) => !MAIN_HIDDEN_COLUMNS.has(col));
  }, [orderedColumns]);

  const pastBdrColumns = useMemo(
    () => new Set(hidePastPeriods && currentBdrField ? getPastBdrColumns(currentBdrField) : []),
    [hidePastPeriods, currentBdrField]
  );
  const displayedMainColumns = useMemo(
    () => visibleMainColumns.filter((column) => !pastBdrColumns.has(column)),
    [visibleMainColumns, pastBdrColumns]
  );
  const hasHiddenBdrFilters = [...pastBdrColumns].some((column) => (filters[column] ?? '').trim() !== '');

  const sortedData = useMemo(() => {
    if (!sort) return data;

    const { key, direction } = sort;
    const order = direction === 'asc' ? 1 : -1;

    return [...data].sort((a, b) => {
      const aValue = parseComparable(key === 'Подразделение'
        ? formatBudgetDepartment(a[key], a['На кого расходы'])
        : key === 'Объект' ? formatBdrObjectNames(a) : a[key]);
      const bValue = parseComparable(key === 'Подразделение'
        ? formatBudgetDepartment(b[key], b['На кого расходы'])
        : key === 'Объект' ? formatBdrObjectNames(b) : b[key]);

      if (aValue < bValue) return -1 * order;
      if (aValue > bValue) return 1 * order;
      return 0;
    });
  }, [data, sort]);

  const filteredData = useMemo(() => {
    return sortedData.filter((row) =>
      orderedColumns.every((col) => {
        if (EXPENSE_COLUMNS.has(col)) return true;
        const filterValue = (filters[col] ?? '').trim().toLowerCase();
        if (!filterValue) return true;
        const value = col === 'Подразделение'
          ? formatBudgetDepartment(row[col], row['На кого расходы'])
          : col === 'Объект' ? formatBdrObjectNames(row) : String(row[col] ?? '');
        return value.toLowerCase().includes(filterValue);
      })
    );
  }, [sortedData, filters, orderedColumns]);

  const filteredLimitTotal = useMemo(
    () => filteredData.reduce((sum, row) => sum + parseNumericValue(row['Лимит']), 0),
    [filteredData]
  );
  const filteredNumericTotals = useMemo(
    () => Object.fromEntries(
      [...EXTRA_NUMERIC_COLUMNS].map((column) => [
        column,
        filteredData.reduce((sum, row) => sum + parseNumericValue(row[column]), 0),
      ])
    ),
    [filteredData]
  );

  function toggleSort(column: string): void {
    setSort((prev) => {
      if (!prev || prev.key !== column) {
        return { key: column, direction: 'asc' };
      }

      return {
        key: column,
        direction: prev.direction === 'asc' ? 'desc' : 'asc',
      };
    });
  }

  function startEdit(row: Row): void {
    setEditingRowId(Number(row['GN_bdr_ID']));
    setDraft({ ...row });
    setSaveError(null);
  }

  function cancelEdit(): void {
    setEditingRowId(null);
    setDraft({});
    setSaveError(null);
  }

  function updateDraft(column: string, value: string): void {
    if (LOCKED_EDIT_COLUMNS.has(column)) {
      return;
    }

    setDraft((prev) => {
      if (column === 'Подразделение') {
        return { ...prev, Подразделение: value, Объект: '', Объекты: [] };
      }

      if (column === 'Контрагент') {
        return { ...prev, Контрагент: value, Договор: '', 'Лицевой счет': '' };
      }

      if (column === 'Договор') {
        const original = data.find((row) => Number(row.GN_bdr_ID) === editingRowId);
        const account = value === original?.['Договор'] ? String(original['Лицевой счет'] ?? '') : '';
        return { ...prev, Договор: value, 'Лицевой счет': account };
      }

      return { ...prev, [column]: value };
    });
  }

  function updateObjectDraft(values: string[]): void {
    const objectNames = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
    setDraft((prev) => ({
      ...prev,
      'Объекты': objectNames,
      'Объект': objectNames[0] ?? '',
    }));
  }

  function formatCellValue(column: string, value: unknown): string {
    if (column === 'Лимит' || EXTRA_NUMERIC_COLUMNS.has(column)) {
      const trimmed = String(value ?? '').trim();
      if (trimmed === '') return '';
      return formatFinancialValue(value);
    }

    return String(value ?? '');
  }

  function getSelectOptionsForColumn(column: string): SelectOption[] {
    const config = BDR_SELECT_CONFIG[column];
    if (!config) return [];

    const rows = lookupRows[column] ?? [];

    if (column === 'Объект') {
      const selectedDepartment = String(draft['Подразделение'] ?? '');
      if (!selectedDepartment) return [];

      const departments = lookupRows['Подразделение'] ?? [];
      const departmentRow = departments.find(
        (row) => String(row.GN_department ?? '') === selectedDepartment
      );
      const departmentId = Number(departmentRow?.GN_Dep_id);
      if (Number.isNaN(departmentId)) return [];

      return rows
        .filter((row) => {
          const departmentIds = Array.isArray(row.GN_department_FKs)
            ? row.GN_department_FKs.map(Number)
            : [Number(row.GN_department_FK)];
          return departmentIds.includes(departmentId);
        })
        .map((row) => {
          const label = String(row[config.labelKey] ?? '');
          return { value: label, label };
        })
        .sort((a, b) => a.label.localeCompare(b.label, 'ru', { sensitivity: 'base' }));
    }

    if (column === 'Договор') {
      const selectedContractor = String(draft['Контрагент'] ?? '');
      if (!selectedContractor) return [];

      const contractors = lookupRows['Контрагент'] ?? [];
      const contractorRow = contractors.find(
        (row) => String(row.GN_contarctor ?? '') === selectedContractor
      );
      const contractorId = Number(contractorRow?.GN_c_id);
      if (Number.isNaN(contractorId)) return [];

      return rows
        .filter((row) => Number(row.GN_contarctor_FK) === contractorId)
        .map((row) => {
          const label = String(row[config.labelKey] ?? '');
          return { value: label, label };
        });
    }

    return rows.map((row) => {
      const label = String(row[config.labelKey] ?? '');
      return { value: label, label };
    });
  }

  async function saveEdit(): Promise<void> {
    if (editingRowId == null) return;
    setSaving(true);
    setSaveError(null);

    try {
      const response = await fetch(`/api/gn/bdr/${editingRowId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(draft),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || `HTTP ${response.status}`);
      }

      const updatedRow = (await response.json()) as Row;
      setData((prev) =>
        prev.map((row) => (Number(row['GN_bdr_ID']) === editingRowId ? updatedRow : row))
      );
      localStorage.setItem(BDR_UPDATED_EVENT_KEY, String(Date.now()));
      cancelEdit();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Не удалось сохранить изменения');
    } finally {
      setSaving(false);
    }
  }

  async function deleteEdit(): Promise<void> {
    if (editingRowId == null || !window.confirm('Удалить выбранную строку?')) return;

    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch(`/api/gn/bdr/${editingRowId}`, { method: 'DELETE' });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || `HTTP ${response.status}`);
      }

      setData((prev) => prev.filter((row) => Number(row['GN_bdr_ID']) !== editingRowId));
      localStorage.setItem(BDR_UPDATED_EVENT_KEY, String(Date.now()));
      cancelEdit();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Не удалось удалить строку');
    } finally {
      setSaving(false);
    }
  }

  async function copyPreviousColumn(targetColumn: string, sourceColumn: string): Promise<void> {
    if (!window.confirm('Точно хотите скопировать цифры с левого столбца?')) return;

    setSaveError(null);
    for (const row of filteredData) {
      const rowId = Number(row['GN_bdr_ID']);
      try {
        const response = await fetch(`/api/gn/bdr/${rowId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [targetColumn]: row[sourceColumn] ?? '' }),
        });
        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || `HTTP ${response.status}`);
        }
        const updatedRow = (await response.json()) as Row;
        setData((prev) => prev.map((item) => Number(item['GN_bdr_ID']) === rowId ? updatedRow : item));
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : 'Не удалось скопировать значения');
        return;
      }
    }
    localStorage.setItem(BDR_UPDATED_EVENT_KEY, String(Date.now()));
  }

  function exportToXlsx(): void {
    const exportColumns = orderedColumns.filter((column) => column !== 'На кого расходы ID' && column !== 'Объекты');
    const header = exportColumns.map((column) => COLUMN_TITLES[column] ?? column);
    const rows = data.map((row) => exportColumns.map((column) => (
      FINANCIAL_EXPORT_COLUMNS.has(column) || NUMERIC_EXPORT_COLUMNS.has(column)
        ? toExcelNumber(row[column])
        : row[column] ?? ''
    )));
    const worksheet = XLSXStyle.utils.aoa_to_sheet([header, ...rows]);
    const lastRowIndex = rows.length;
    const lastColumnIndex = Math.max(exportColumns.length - 1, 0);

    header.forEach((_, columnIndex) => {
      const cell = worksheet[XLSXStyle.utils.encode_cell({ r: 0, c: columnIndex })];
      if (cell) {
        cell.s = {
          font: { bold: true, color: { rgb: 'FFFFFF' } },
          fill: { fgColor: { rgb: '1F4E78' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        };
      }
    });

    rows.forEach((_, rowIndex) => {
      exportColumns.forEach((column, columnIndex) => {
        const cell = worksheet[XLSXStyle.utils.encode_cell({ r: rowIndex + 1, c: columnIndex })];
        if (!cell) return;

        if (FINANCIAL_EXPORT_COLUMNS.has(column)) {
          cell.z = '#,##0.00';
        } else if (NUMERIC_EXPORT_COLUMNS.has(column)) {
          cell.z = '#,##0';
        }
      });
    });

    worksheet['!cols'] = header.map((title, columnIndex) => ({
      wch: Math.min(48, Math.max(12, ...[title, ...rows.map((row) => String(row[columnIndex] ?? ''))].map((value) => value.length + 2))),
    }));
    worksheet['!autofilter'] = {
      ref: XLSXStyle.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastRowIndex, c: lastColumnIndex } }),
    };
    worksheet['!freeze'] = { xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft', state: 'frozen' };
    worksheet['!rows'] = [{ hpt: 32 }];

    const workbook = XLSXStyle.utils.book_new();

    XLSXStyle.utils.book_append_sheet(workbook, worksheet, 'Лимиты');
    XLSXStyle.writeFile(workbook, 'Таблица_лимитов_по_услугам_связи.xlsx');
  }

  async function importFromXlsx(file: File): Promise<void> {
    setImporting(true);
    setImportMessage(null);
    setImportError(null);

    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) throw new Error('В файле отсутствуют листы');

      const sheet = workbook.Sheets[firstSheetName];
      const rows = XLSX.utils.sheet_to_json<Row>(sheet, { defval: '' });
      const columnByExportTitle = Object.fromEntries(
        Object.entries(COLUMN_TITLES).map(([column, title]) => [title, column])
      );
      let savedRows = 0;
      const existingIds = new Set(data.map((row) => Number(row.GN_bdr_ID)));
      const updatedIds = new Set<number>();
      const importedIds = new Set<number>();

      const batchSize = 5;
      for (let startIndex = 0; startIndex < rows.length; startIndex += batchSize) {
        const batch = rows.slice(startIndex, startIndex + batchSize);
        const results = await Promise.all(batch.map(async (row, batchIndex) => {
          const rowNumber = startIndex + batchIndex + 2;
          try {
            const rowId = Number(row['№'] ?? row.GN_bdr_ID);
            if (Number.isInteger(rowId) && rowId > 0) importedIds.add(rowId);

            const payload = Object.fromEntries(
              Object.entries(row).map(([column, value]) => [columnByExportTitle[column] ?? column, value])
            );
            delete payload['№'];
            delete payload.GN_bdr_ID;

            const shouldUpdate = Number.isInteger(rowId) && rowId > 0 && existingIds.has(rowId) && !updatedIds.has(rowId);
            if (shouldUpdate) updatedIds.add(rowId);
            if (shouldUpdate && payload['Объект'] !== undefined) {
              const existingRow = data.find((item) => Number(item.GN_bdr_ID) === rowId);
              if (String(payload['Объект']) === String(existingRow?.['Объект'] ?? '')) {
                delete payload['Объект'];
              }
            }
            const createPayload = Object.fromEntries(
              Object.entries(payload)
                .filter(([column]) => BDR_CREATE_FIELD_BY_COLUMN[column])
                .map(([column, value]) => [BDR_CREATE_FIELD_BY_COLUMN[column], value])
            );
            if (!shouldUpdate && !String(createPayload.department ?? '').trim()) {
              return { status: 'skipped' as const };
            }

            const response = await fetch(shouldUpdate ? `/api/gn/bdr/${rowId}` : '/api/gn/bdr', {
              method: shouldUpdate ? 'PUT' : 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(shouldUpdate ? payload : createPayload),
            });

            if (!response.ok) {
              const errorPayload = (await response.json().catch(() => ({}))) as { error?: string };
              throw new Error(`Строка ${rowNumber}: ${errorPayload.error || formatHttpError(response.status)}`);
            }
            return { status: 'saved' as const };
          } catch (err) {
            return {
              status: 'error' as const,
              message: err instanceof Error ? err.message : `Строка ${rowNumber}: ошибка загрузки`,
            };
          }
        }));

        savedRows += results.filter((result) => result.status === 'saved').length;
        const failedResult = results.find((result) => result.status === 'error');
        if (failedResult?.status === 'error') throw new Error(failedResult.message);
      }

      if (savedRows === 0) {
        throw new Error('В файле не найдены строки для загрузки');
      }

      const markMissingResponse = await fetch('/api/gn/bdr/mark-missing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [...importedIds] }),
      });
      if (!markMissingResponse.ok) throw new Error(formatHttpError(markMissingResponse.status));

      await loadData();
      localStorage.setItem(BDR_UPDATED_EVENT_KEY, String(Date.now()));
      setImportMessage(`Загрузка завершена. Загружено строк: ${savedRows}.`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Не удалось загрузить файл Excel');
    } finally {
      setImporting(false);
    }
  }

  return (
    <section className="budget">
      {loading && <p className="hint">Загрузка данных...</p>}
      {error && <p className="hint hint--error">Ошибка: {error}</p>}
      {primaryAccountsError && <p className="hint hint--error" role="alert">Не удалось загрузить лицевые счета первичных документов: {primaryAccountsError}</p>}
      {!loading && !error && data.length === 0 && <p className="hint">Нет данных.</p>}

      {!loading && !error && data.length > 0 && showMainTable && (
        <>
          <ExcelActionToolbar
            className="excel-action-toolbar--equipment"
            onReset={() => setFilters({})}
            onExport={exportToXlsx}
            onUpload={(file) => void importFromXlsx(file)}
            uploading={importing}
          />
          <label>
            <input
              type="checkbox"
              checked={hidePastPeriods}
              onChange={(event) => {
                setHidePastPeriods(event.target.checked);
                setCurrentBdrField(null);
                setBdrFieldError(null);
              }}
            />
            {' '}Скрыть прошлые периоды
          </label>
          {bdrFieldError && <p className="hint hint--error" role="alert">Не удалось определить актуальный период: {bdrFieldError}</p>}
          {hasHiddenBdrFilters && <p className="hint">Фильтры скрытых периодов продолжают действовать.</p>}
          {importing && <p className="hint" role="status">Загрузка...</p>}
          {importMessage && <p className="hint">{importMessage}</p>}
          {importError && <p className="hint hint--error">Ошибка загрузки из Excel: {importError}</p>}
          <MainBudgetTableContent
            onAddRow={onAddRowProp}
            visibleMainColumns={displayedMainColumns}
            hidePastPeriods={hidePastPeriods}
            primaryAccounts={primaryAccounts}
            filteredData={filteredData}
            filteredLimitTotal={filteredLimitTotal}
            filteredNumericTotals={filteredNumericTotals}
            sort={sort}
            editingRowId={editingRowId}
            draft={draft}
            saving={saving}
            saveError={saveError}
            filters={filters}
            contractsLookup={contractsLookup}
            COLUMN_TITLES={COLUMN_TITLES}
            LOCKED_EDIT_COLUMNS={LOCKED_EDIT_COLUMNS}
            BDR_SELECT_CONFIG={BDR_SELECT_CONFIG}
            EXTRA_NUMERIC_COLUMNS={EXTRA_NUMERIC_COLUMNS}
            FINANCIAL_NUMBER_FORMATTER={FINANCIAL_NUMBER_FORMATTER}
            onToggleSort={toggleSort}
            onSetFilter={setFilter}
            onStartEdit={startEdit}
            onSaveEdit={saveEdit}
            onDeleteEdit={deleteEdit}
            onCopyPreviousColumn={copyPreviousColumn}
            onCancelEdit={cancelEdit}
            onUpdateDraft={updateDraft}
            onUpdateObjectDraft={updateObjectDraft}
            onGetSelectOptions={getSelectOptionsForColumn}
            onFormatCellValue={formatCellValue}
            onOpenObject={onOpenObject}
            onOpenDepartment={onOpenDepartment}
            onOpenContractor={onOpenContractor}
            onOpenContract={onOpenContract}
          />
        </>
      )}
    </section>
  );
}
