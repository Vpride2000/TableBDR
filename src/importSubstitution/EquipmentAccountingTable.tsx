import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { formatErrorMessage, formatHttpError } from '../utils/httpUtils'
import { startColumnResize as startTableColumnResize } from '../utils/columnResize'
import { parseFiniteNumericValue as parseQuantity } from '../utils/numericValues'
import ExcelActionToolbar from '../components/ExcelActionToolbar'
import { changedEquipmentColumns, EQUIPMENT_EXCEL_COLUMNS } from './equipmentHistory'
import { createEquipmentWorkbook } from './equipmentExcel'
import EquipmentOptionPicker from './EquipmentOptionPicker'
import { canAccessEquipmentDepartment, canAccessEquipmentHistory, validateEquipmentImportAccess } from './equipmentAccess'

type Row = Record<string, unknown>;
type SortDirection = 'asc' | 'desc';
type SelectOption = { value: string; label: string };
type EquipmentChange =
  | { type: 'update'; rowId: number; before: Row; columns?: string[] }
  | { type: 'create' | 'delete'; rowId: number; before?: Row };

interface EquipmentHistoryEntry {
  id: number;
  label: string;
  changedBy?: string | null;
  createdAt: number;
  changes: EquipmentChange[];
}

type EquipmentColumn =
  | 'Подразделение'
  | 'Тип'
  | 'Наименование ТКО'
  | 'Вендор ТКО'
  | 'СЧЕТ УЧЕТА'
  | 'Количество'
  | 'Год'
  | 'ГРУППА'
  | 'Классификация ТКО'
  | 'ЭКСПЛ'
  | 'ПЛАН'
  | 'ОБЪЕКТ'
  | 'Выведен из эксплуатации'
  | 'Инвентарный'
  | 'ИМЯ'
  | 'СЕРИЙНЫЙ НОМЕР'
  | 'Примечание';
type EquipmentSortColumn = EquipmentColumn | 'Действие';

interface EquipmentSummaryRow {
  key: string;
  sourceRowId: number;
  values: Record<Exclude<EquipmentColumn, 'Количество'>, string>;
  quantityTotal: number;
  quantityValues: string[];
  decommissionedTotal: number;
  quantityByYear: Map<string, number>;
  quantityByDepartment: Map<string, number>;
}

const EQUIPMENT_SELECT_CONFIG: Record<string, { endpoint: string; labelKey: string }> = {
  'Подразделение': { endpoint: '/api/gn/departments', labelKey: 'GN_department' },
  'Тип': { endpoint: '/api/gn/equipment-types', labelKey: 'GN_equipment_type' },
  'Вендор ТКО': { endpoint: '/api/gn/equipment-manufacturers', labelKey: 'GN_equipment_manufacturer' },
  'ОБЪЕКТ': { endpoint: '/api/gn/objects', labelKey: 'GN_departament_object' },
};

const SELECT_VALUE_OPTIONS: Record<string, string[]> = {
  'Классификация ТКО': ['Импорт', 'РФ в реестре', 'РФ НЕ в реестре'],
  'ЭКСПЛ': ['ДА', 'НЕТ'],
  'ПЛАН': ['ЭКСПЛ', 'РЕЗЕРВ', 'СПИСАНИЕ'],
  'ГРУППА': ['офис', 'поле'],
};

const COLUMNS: EquipmentColumn[] = [
  'Подразделение',
  'ОБЪЕКТ',
  'Тип',
  'Наименование ТКО',
  'Вендор ТКО',
  'СЧЕТ УЧЕТА',
  'Количество',
  'Год',
  'ГРУППА',
  'Классификация ТКО',
  'ЭКСПЛ',
  'ПЛАН',
  'Выведен из эксплуатации',
  'Инвентарный',
  'ИМЯ',
  'СЕРИЙНЫЙ НОМЕР',
  'Примечание',
];

function compareValues(left: unknown, right: unknown): number {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  if (String(left ?? '').trim() !== '' && String(right ?? '').trim() !== ''
    && Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
    return leftNumber - rightNumber;
  }
  return String(left ?? '').localeCompare(String(right ?? ''), 'ru', { numeric: true, sensitivity: 'base' });
}

function formatQuantity(value: number): string {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
}

function formatIntegerQuantity(value: number): string {
  return Math.round(value).toLocaleString('ru-RU');
}

function formatYear(year: string): string {
  return year || 'без года';
}

function formatLastModified(value: unknown): string {
  if (!value) return 'Дата неизвестна';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return 'Дата неизвестна';
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

const EQUIPMENT_ACCOUNTING_STORAGE_KEY = 'equipment-accounting-view-state';
const EQUIPMENT_HISTORY_STORAGE_KEY = 'equipment-accounting-change-history';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readLegacyEquipmentHistory(): { entries: EquipmentHistoryEntry[]; error: string | null } {
  try {
    const stored = window.localStorage.getItem(EQUIPMENT_HISTORY_STORAGE_KEY);
    if (!stored) return { entries: [], error: null };
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return { entries: [], error: 'Старый журнал изменений поврежден.' };
    const entries = parsed.filter((entry): entry is EquipmentHistoryEntry => (
      isRecord(entry)
      && Number.isSafeInteger(entry.id)
      && typeof entry.label === 'string'
      && typeof entry.createdAt === 'number'
      && Array.isArray(entry.changes)
      && entry.changes.every((change) => (
        isRecord(change)
        && Number.isSafeInteger(change.rowId)
        && (change.columns === undefined || (Array.isArray(change.columns) && change.columns.every((column) => typeof column === 'string')))
        && (change.type === 'create'
          || change.type === 'delete'
          || (change.type === 'update' && isRecord(change.before)))
      ))
    )).slice(0, 50);
    if (entries.length !== parsed.length) {
      return { entries, error: 'Некоторые записи старого журнала повреждены и пропущены.' };
    }
    return { entries, error: null };
  } catch {
    return { entries: [], error: 'Не удалось прочитать старый журнал изменений.' };
  }
}

type EquipmentAccountingViewState = {
  filters?: Record<string, string>;
  multiFilters?: Record<string, string[]>;
  hideDepartment?: boolean;
  disableQuantitySumming?: boolean;
  departmentFilter?: string;
  departmentFilters?: string[];
  planAvailabilityFilter?: string;
  columnWidths?: Record<string, number>;
  sort?: { column: EquipmentSortColumn; direction: SortDirection };
};

function readEquipmentAccountingViewState(storageKey: string): EquipmentAccountingViewState {
  try {
    const savedState = window.localStorage.getItem(storageKey);
    return savedState ? JSON.parse(savedState) as EquipmentAccountingViewState : {};
  } catch {
    return {};
  }
}

export default function EquipmentAccountingTable({ requiredType, user }: { requiredType?: string; user?: string } = {}): React.ReactElement {
  const viewStateKey = user && user !== 'ADM' ? `${EQUIPMENT_ACCOUNTING_STORAGE_KEY}-${user}` : EQUIPMENT_ACCOUNTING_STORAGE_KEY;
  const savedViewState = readEquipmentAccountingViewState(viewStateKey);
  const [data, setData] = useState<Row[]>([]);
  const [history, setHistory] = useState<EquipmentHistoryEntry[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyStorageError, setHistoryStorageError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tableScrollWidth, setTableScrollWidth] = useState(0);
  const [hasHorizontalOverflow, setHasHorizontalOverflow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const topScrollRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<EquipmentHistoryEntry[]>([]);
  const [filters, setFilters] = useState<Record<string, string>>(savedViewState.filters ?? {});
  const [multiFilters, setMultiFilters] = useState<Record<string, string[]>>(savedViewState.multiFilters ?? {});
  const [hideDepartment, setHideDepartment] = useState(requiredType ? false : savedViewState.hideDepartment ?? false);
  const [disableQuantitySumming, setDisableQuantitySumming] = useState(requiredType ? true : savedViewState.disableQuantitySumming ?? false);
  const [departmentFilters, setDepartmentFilters] = useState<string[]>(
    (savedViewState.departmentFilters ?? (savedViewState.departmentFilter ? [savedViewState.departmentFilter] : []))
      .filter((department) => canAccessEquipmentDepartment(user, department)),
  );
  const [planAvailabilityFilter, setPlanAvailabilityFilter] = useState(savedViewState.planAvailabilityFilter === 'fact' ? 'fact' : '');
  const [columnOrder] = useState<EquipmentColumn[]>(COLUMNS);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(savedViewState.columnWidths ?? {});
  const [editingRowId, setEditingRowId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Row>({});
  const [creatingRow, setCreatingRow] = useState(false);
  const [newRow, setNewRow] = useState<Row>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [excelImporting, setExcelImporting] = useState(false);
  const [excelImportError, setExcelImportError] = useState<string | null>(null);
  const [excelImportMessage, setExcelImportMessage] = useState<string | null>(null);
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [copyQuantity, setCopyQuantity] = useState('');
  const [copyAvailableQuantity, setCopyAvailableQuantity] = useState(0);
  const [copyDepartment, setCopyDepartment] = useState('');
  const [copyObjects, setCopyObjects] = useState<string[]>([]);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [lookupRows, setLookupRows] = useState<Record<string, Row[]>>({});
  const [sort, setSort] = useState<{ column: EquipmentSortColumn; direction: SortDirection }>(savedViewState.sort ?? {
    column: 'Подразделение',
    direction: 'asc',
  });
  const scopedData = useMemo(
    () => data.filter((row) => (!requiredType || String(row['Тип'] ?? '').trim() === requiredType)
      && canAccessEquipmentDepartment(user, row['Подразделение'])),
    [data, requiredType, user],
  );
  const visibleHistory = useMemo(
    () => history.filter((entry) => canAccessEquipmentHistory(user, entry.changes, data)),
    [data, history, user],
  );

  async function recordHistory(label: string, changes: EquipmentChange[]): Promise<void> {
    if (changes.length === 0) return;
    try {
      const response = await fetch('/api/import-substitution/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, changes, changedBy: user }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || formatHttpError(response.status));
      }
      const entry = await response.json() as EquipmentHistoryEntry;
      saveHistory([entry, ...historyRef.current].slice(0, 50));
      setHistoryStorageError(null);
    } catch (requestError) {
      setHistoryStorageError(requestError instanceof Error
        ? `Изменение сохранено, но журнал не записан: ${requestError.message}`
        : 'Изменение сохранено, но не удалось записать его в журнал.');
    }
  }

  function saveHistory(nextHistory: EquipmentHistoryEntry[]): void {
    historyRef.current = nextHistory;
    setHistory(nextHistory);
  }

  async function undoChange(entryId: number): Promise<void> {
    const entry = visibleHistory.find((item) => item.id === entryId);
    if (!entry || saving) return;
    setSaving(true);
    setHistoryError(null);
    try {
      for (const change of [...entry.changes].reverse()) {
        const response = change.type === 'update'
          ? await fetch(`/api/import-substitution/${change.rowId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(change.before),
          })
          : change.type === 'create'
            ? await fetch(`/api/import-substitution/${change.rowId}`, { method: 'DELETE' })
            : await fetch(`/api/import-substitution/${change.rowId}/restore`, { method: 'POST' });
        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || formatHttpError(response.status));
        }
      }

      const historyResponse = await fetch(`/api/import-substitution/history/${entry.id}`, { method: 'DELETE' });
      if (!historyResponse.ok) {
        const payload = (await historyResponse.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || `Изменение отменено, но запись журнала не удалена: ${formatHttpError(historyResponse.status)}`);
      }
      saveHistory(historyRef.current.filter((item) => item.id !== entry.id));
      const refreshed = await fetch('/api/import-substitution', { cache: 'no-store' });
      if (!refreshed.ok) {
        throw new Error(`Изменение отменено, но не удалось обновить таблицу: ${formatHttpError(refreshed.status)}`);
      }
      setData((await refreshed.json()) as Row[]);
    } catch (requestError) {
      setHistoryError(requestError instanceof Error ? requestError.message : 'Не удалось отменить изменение');
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (requiredType) return;

    const viewState: EquipmentAccountingViewState = {
      filters,
      multiFilters,
      hideDepartment,
      disableQuantitySumming,
      departmentFilters,
      planAvailabilityFilter,
      columnWidths,
      sort,
    };
    window.localStorage.setItem(viewStateKey, JSON.stringify(viewState));
  }, [columnWidths, departmentFilters, disableQuantitySumming, filters, hideDepartment, multiFilters, planAvailabilityFilter, requiredType, sort, viewStateKey]);

  useEffect(() => {
    fetch('/api/import-substitution', { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error(formatHttpError(response.status));
        return response.json() as Promise<Row[]>;
      })
      .then((rows) => setData(rows))
      .catch((requestError: Error) => setError(formatErrorMessage(requestError)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/import-substitution/history', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || formatHttpError(response.status));
        }
        return response.json() as Promise<EquipmentHistoryEntry[]>;
      })
      .then(async (entries) => {
        if (!active) return;
        if (entries.length > 0) {
          saveHistory(entries);
          return;
        }
        const legacy = readLegacyEquipmentHistory();
        if (legacy.error) setHistoryStorageError(legacy.error);
        if (legacy.entries.length === 0) return;
        const migrationResponse = await fetch('/api/import-substitution/history/migrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entries: legacy.entries }),
        });
        if (!migrationResponse.ok) {
          const payload = (await migrationResponse.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || formatHttpError(migrationResponse.status));
        }
        const migratedEntries = await migrationResponse.json() as EquipmentHistoryEntry[];
        if (!active) return;
        saveHistory(migratedEntries);
        window.localStorage.removeItem(EQUIPMENT_HISTORY_STORAGE_KEY);
        setHistoryStorageError(null);
      })
      .catch((requestError: Error) => {
        if (active) setHistoryStorageError(`Не удалось загрузить журнал изменений: ${requestError.message}`);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const wrapper = tableWrapRef.current;
    const table = wrapper?.querySelector('table');
    if (!wrapper || !table) return;

    const updateScrollWidth = (): void => {
      setTableScrollWidth(table.scrollWidth);
      setHasHorizontalOverflow(table.scrollWidth > wrapper.clientWidth);
    };

    updateScrollWidth();
    const observer = new ResizeObserver(updateScrollWidth);
    observer.observe(table);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [columnWidths, data.length, hideDepartment, loading, requiredType]);

  useEffect(() => {
    async function loadSelectOptions(): Promise<void> {
      const entries = Object.entries(EQUIPMENT_SELECT_CONFIG);
      const loaded = await Promise.all(
        entries.map(async ([column, config]) => {
          const response = await fetch(config.endpoint);
          if (!response.ok) return [column, [] as Row[]] as const;
          const rows = (await response.json()) as Row[];
          return [column, rows] as const;
        }),
      );
      setLookupRows(Object.fromEntries(loaded));
    }

    void loadSelectOptions();
  }, []);

  const summaryRows = useMemo<EquipmentSummaryRow[]>(() => {
    const grouped = new Map<string, EquipmentSummaryRow>();

    const rowsForSummary = scopedData.filter((row) => {
      if (departmentFilters.length > 0
        && !departmentFilters.includes(String(row['Подразделение'] ?? '').trim())) return false;
      if (!planAvailabilityFilter) return true;
      const rawYear = String(row['Год'] ?? '').trim();
      if (rawYear === '') return planAvailabilityFilter === 'fact';
      const year = Number(rawYear);
      if (!Number.isFinite(year)) return false;
      return planAvailabilityFilter === 'fact' ? year <= 2026 : year >= 2027;
    });

    rowsForSummary.forEach((row) => {
      const department = String(row['Подразделение'] ?? '').trim();
      const name = String(row['Наименование ТКО'] ?? '').trim();
      const year = String(row['Год'] ?? '').trim();
      const key = disableQuantitySumming
        ? String(row['GN_import_substitution_id'])
        : hideDepartment ? name : `${department}\u0000${name}`;
      const existing = grouped.get(key) ?? {
        key,
        sourceRowId: Number(row['GN_import_substitution_id']),
        values: {
          'Подразделение': hideDepartment ? '' : department,
          'Тип': '',
          'Наименование ТКО': name,
          'Вендор ТКО': '',
          'СЧЕТ УЧЕТА': '',
          'Год': year || 'без года',
          'ГРУППА': '',
          'Классификация ТКО': '',
          'ЭКСПЛ': '',
          'ПЛАН': '',
          'ОБЪЕКТ': '',
          'Выведен из эксплуатации': '0',
          'Инвентарный': '',
          'ИМЯ': '',
          'СЕРИЙНЫЙ НОМЕР': '',
          'Примечание': '',
        },
        quantityTotal: 0,
        quantityValues: [],
        decommissionedTotal: 0,
        quantityByYear: new Map<string, number>(),
        quantityByDepartment: new Map<string, number>(),
      };

      for (const column of ['Тип', 'Вендор ТКО', 'СЧЕТ УЧЕТА', 'Классификация ТКО', 'ЭКСПЛ', 'ПЛАН', 'ОБЪЕКТ', 'ГРУППА', 'Выведен из эксплуатации', 'Инвентарный', 'ИМЯ', 'СЕРИЙНЫЙ НОМЕР', 'Примечание'] as const) {
        const rawValue = Array.isArray(row[column])
          ? row[column].map(String).join(', ').trim()
          : String(row[column] ?? '').trim();
        const value = column === 'СЧЕТ УЧЕТА' && !rawValue && row['Статья затрат ТКО'] === 'ПЭН'
          ? 'МЦ400201'
          : rawValue;
        if (value && !existing.values[column].split(', ').includes(value)) {
          existing.values[column] = existing.values[column] ? `${existing.values[column]}, ${value}` : value;
        }
      }

      const yearLabel = year || 'без года';
      const years = existing.values['Год'].split(', ');
      if (!years.includes(yearLabel)) {
        existing.values['Год'] = [...years, yearLabel].filter(Boolean).join(', ');
      }

      const quantity = parseQuantity(row['Количество']);
      existing.quantityValues.push(String(row['Количество'] ?? '').trim() || '0');
      const decommissioned = Math.round(parseQuantity(row['Выведен из эксплуатации']));
      existing.decommissionedTotal += decommissioned;
      existing.values['Выведен из эксплуатации'] = formatQuantity(existing.decommissionedTotal);
      existing.quantityTotal += quantity;
      existing.quantityByYear.set(year, (existing.quantityByYear.get(year) ?? 0) + quantity);
      existing.quantityByDepartment.set(department, (existing.quantityByDepartment.get(department) ?? 0) + quantity);
      grouped.set(key, existing);
    });

    return [...grouped.values()];
  }, [departmentFilters, disableQuantitySumming, hideDepartment, planAvailabilityFilter, scopedData]);

  const filteredAndSortedData = useMemo(() => {
    const updatedAtById = new Map(data.map((row) => {
      const timestamp = new Date(String(row['updatedAt'] ?? '')).getTime();
      return [Number(row['GN_import_substitution_id']), Number.isFinite(timestamp) ? timestamp : 0] as const;
    }));
    const filtered = summaryRows.filter((row) => COLUMNS.every((column) => {
      if (departmentFilters.length > 0 && !departmentFilters.some((department) => (
        row.values['Подразделение'] === department
          || (hideDepartment && row.quantityByDepartment.has(department))
      ))) return false;
      const selectedValues = multiFilters[column] ?? [];
      if (column !== 'Количество' && selectedValues.length > 0) {
        const rowValues = row.values[column].split(',').map((value) => value.trim());
        if (!selectedValues.some((value) => rowValues.includes(value))) return false;
      }
      const filter = (filters[column] ?? '').trim().toLowerCase();
      if (!filter) return true;
      if (column === 'Количество') {
        return (disableQuantitySumming
          ? row.quantityValues.join('; ')
          : formatIntegerQuantity(row.quantityTotal)).toLowerCase().includes(filter)
          || [...row.quantityByYear.entries()].some(([year, quantity]) => (
            `${formatYear(year)}: ${formatIntegerQuantity(quantity)}`.toLowerCase().includes(filter)
          ))
          || [...row.quantityByDepartment.entries()].some(([department, quantity]) => (
            `${department || 'без подразделения'}: ${formatIntegerQuantity(quantity)}`.toLowerCase().includes(filter)
          ));
      }
      return row.values[column].toLowerCase().includes(filter);
    }));

    const sorted = filtered.sort((left, right) => {
      const comparison = sort.column === 'Действие'
        ? (updatedAtById.get(left.sourceRowId) ?? 0) - (updatedAtById.get(right.sourceRowId) ?? 0)
        : sort.column === 'Количество'
          ? left.quantityTotal - right.quantityTotal
          : compareValues(left.values[sort.column], right.values[sort.column]);
      return sort.direction === 'asc' ? comparison : -comparison;
    });

    return sorted;
  }, [data, departmentFilters, disableQuantitySumming, filters, hideDepartment, multiFilters, sort, summaryRows]);

  const displayedQuantityTotal = useMemo(
    () => filteredAndSortedData.reduce((total, row) => total + row.quantityTotal, 0),
    [filteredAndSortedData],
  );

  function getSelectOptionsForColumn(column: EquipmentColumn, sourceRow: Row = draft, search = ''): SelectOption[] {
    const config = EQUIPMENT_SELECT_CONFIG[column];
    if (config) {
      let rows = lookupRows[column] ?? [];
      if (column === 'Подразделение') {
        rows = rows.filter((row) => canAccessEquipmentDepartment(user, row.GN_department));
      }
      if (column === 'ОБЪЕКТ') {
        const departmentName = String(sourceRow['Подразделение'] ?? '').trim();
        const departmentRow = (lookupRows['Подразделение'] ?? []).find(
          (row) => String(row.GN_department ?? '').trim() === departmentName,
        );
        const departmentId = Number(departmentRow?.GN_Dep_id);
        rows = Number.isInteger(departmentId)
          ? rows.filter((row) => {
            const departmentIds = Array.isArray(row.GN_department_FKs)
              ? row.GN_department_FKs.map(Number)
              : [Number(row.GN_department_FK)];
            return departmentIds.includes(departmentId);
          })
          : [];
      }
      const options = rows
        .map((row) => {
          const label = String(row[config.labelKey] ?? '').trim();
          return { value: label, label };
        })
        .filter((option) => option.value !== ''
          && (column !== 'Вендор ТКО' || !option.label.toLocaleLowerCase('ru').includes('любой'))
          && (!search || option.label.toLocaleLowerCase('ru').includes(search.toLocaleLowerCase('ru'))));
      return ['ОБЪЕКТ', 'Тип', 'Вендор ТКО'].includes(column)
        ? options.sort((left, right) => left.label.localeCompare(right.label, 'ru', { numeric: true, sensitivity: 'base' }))
        : options;
    }

    const options = SELECT_VALUE_OPTIONS[column] ?? [];
    return options.map((value) => ({ value, label: value }));
  }

  function isSelectColumn(column: EquipmentColumn): boolean {
    return Boolean(EQUIPMENT_SELECT_CONFIG[column] || SELECT_VALUE_OPTIONS[column]);
  }

  function getTableFilterOptions(column: EquipmentColumn): string[] {
    if (column === 'ЭКСПЛ' || column === 'ПЛАН' || column === 'ГРУППА') {
      return SELECT_VALUE_OPTIONS[column];
    }
    return [];
  }

  function isSearchableCreateColumn(column: EquipmentColumn): boolean {
    return column === 'ОБЪЕКТ' || column === 'Вендор ТКО';
  }

  function formatQuantityDetails(row: EquipmentSummaryRow): string {
    if (disableQuantitySumming) return formatIntegerQuantity(parseQuantity(row.quantityValues[0] ?? 0));

    const yearlyValues = [...row.quantityByYear.entries()]
      .sort(([left], [right]) => {
        if (!left) return 1;
        if (!right) return -1;
        return Number(left) - Number(right);
      })
      .map(([year, quantity]) => `${formatYear(year)}: ${formatIntegerQuantity(quantity)}`);
    const departmentValues = [...row.quantityByDepartment.entries()]
      .sort(([left], [right]) => left.localeCompare(right, 'ru'))
      .map(([department, quantity]) => `${department || 'без подразделения'}: ${formatIntegerQuantity(quantity)}`);
    const details = [`по годам: ${yearlyValues.join('; ')}`];
    if (hideDepartment) details.push(`по подразделениям: ${departmentValues.join('; ')}`);
    return `Итого: ${formatIntegerQuantity(row.quantityTotal)} (${details.join(' | ')})`;
  }

  function toggleSort(column: EquipmentSortColumn): void {
    setSort((previous) => previous.column === column
      ? { column, direction: previous.direction === 'asc' ? 'desc' : 'asc' }
      : { column, direction: 'asc' });
  }

  function startColumnResize(event: React.PointerEvent<HTMLSpanElement>, column: EquipmentColumn): void {
    startTableColumnResize(event, 48, (width) => {
      setColumnWidths((previous) => ({ ...previous, [column]: width }));
    });
  }

  function startEdit(row: EquipmentSummaryRow): void {
    const sourceRow = data.find((item) => Number(item['GN_import_substitution_id']) === row.sourceRowId);
    if (!sourceRow) return;
    setEditingRowId(row.sourceRowId);
    setDraft({
      ...sourceRow,
      'ОБЪЕКТ': Array.isArray(sourceRow['ОБЪЕКТ'])
        ? sourceRow['ОБЪЕКТ'].map(String)
        : sourceRow['ОБЪЕКТ'] ? [String(sourceRow['ОБЪЕКТ'])] : [],
      'СЧЕТ УЧЕТА': String(sourceRow['СЧЕТ УЧЕТА'] ?? '').trim()
        || (sourceRow['Статья затрат ТКО'] === 'ПЭН' ? 'МЦ400201' : ''),
    });
    setSaveError(null);
  }

  function cancelEdit(): void {
    setEditingRowId(null);
    setDraft({});
    setSaveError(null);
  }

  function startCreate(): void {
    setCreatingRow(true);
    setSaveError(null);
    setNewRow({
      ...(requiredType ? { 'Тип': requiredType } : {}),
      'ЭКСПЛ': 'НЕТ',
      'ПЛАН': 'РЕЗЕРВ',
      'ГРУППА': 'офис',
      'Выведен из эксплуатации': 0,
      'СЧЕТ УЧЕТА': 'МЦ400201',
    });
  }

  function cancelCreate(): void {
    setCreatingRow(false);
    setNewRow({});
    setSaveError(null);
  }

  async function saveEdit(): Promise<void> {
    if (editingRowId == null) return;
    const editingSummaryRow = summaryRows.find((row) => row.sourceRowId === editingRowId);
    const previousRow = data.find((row) => Number(row['GN_import_substitution_id']) === editingRowId);
    if (!previousRow) {
      setSaveError('Не удалось найти исходную строку для сохранения истории изменений');
      return;
    }
    if (!canAccessEquipmentDepartment(user, previousRow['Подразделение'])
      || !canAccessEquipmentDepartment(user, draft['Подразделение'])) {
      setSaveError('Можно изменять только данные своего подразделения.');
      return;
    }
    const decommissionedQuantity = Math.round(parseQuantity(draft['Выведен из эксплуатации']));
    if (editingSummaryRow && decommissionedQuantity > editingSummaryRow.quantityTotal) {
      setSaveError(`Выведено из эксплуатации не может быть больше итого: ${formatQuantity(editingSummaryRow.quantityTotal)}`);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch(`/api/import-substitution/${editingRowId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || `HTTP ${response.status}`);
      }
      await recordHistory(`Изменение строки №${editingRowId}`, [{
        type: 'update',
        rowId: editingRowId,
        before: { ...previousRow },
        columns: changedEquipmentColumns(previousRow, draft),
      }]);
      const refreshed = await fetch('/api/import-substitution', { cache: 'no-store' });
      if (!refreshed.ok) throw new Error(formatHttpError(refreshed.status));
      setData((await refreshed.json()) as Row[]);
      cancelEdit();
    } catch (requestError) {
      setSaveError(requestError instanceof Error ? requestError.message : 'Не удалось сохранить изменения');
    } finally {
      setSaving(false);
    }
  }

  function openCopyDialog(): void {
    const sourceRow = data.find((row) => Number(row['GN_import_substitution_id']) === editingRowId);
    const sourceQuantity = parseQuantity(sourceRow?.['Количество']);
    const decommissionedQuantity = Math.round(parseQuantity(draft['Выведен из эксплуатации']));
    const availableQuantity = Math.max(0, sourceQuantity - decommissionedQuantity);
    setCopyDepartment(String(sourceRow?.['Подразделение'] ?? ''));
    setCopyObjects(Array.isArray(sourceRow?.['ОБЪЕКТ']) ? sourceRow['ОБЪЕКТ'].map(String) : []);
    setCopyAvailableQuantity(availableQuantity);
    setCopyQuantity('');
    setCopyError(parseQuantity(draft['Количество']) === sourceQuantity
      ? null
      : 'Сначала сохраните изменение количества отдельно, затем создайте копию.');
    setCopyDialogOpen(true);
  }

  async function saveCopy(): Promise<void> {
    if (editingRowId == null) return;
    if (!copyDepartment) {
      setCopyError('Выберите подразделение.');
      return;
    }
    const sourceRow = data.find((row) => Number(row['GN_import_substitution_id']) === editingRowId);
    if (!sourceRow) {
      setCopyError('Не удалось найти исходную строку для сохранения истории изменений.');
      return;
    }
    if (!canAccessEquipmentDepartment(user, sourceRow['Подразделение'])
      || !canAccessEquipmentDepartment(user, draft['Подразделение'])
      || !canAccessEquipmentDepartment(user, copyDepartment)) {
      setCopyError('Можно копировать данные только в своё подразделение.');
      return;
    }
    const sourceQuantity = parseQuantity(sourceRow?.['Количество']);
    if (parseQuantity(draft['Количество']) !== sourceQuantity) {
      setCopyError('Сначала сохраните изменение количества отдельно, затем создайте копию.');
      return;
    }
    const quantityToCopy = Number(copyQuantity);
    if (!Number.isInteger(quantityToCopy) || quantityToCopy < 0 || quantityToCopy > copyAvailableQuantity) {
      setCopyError(`Укажите целое количество от 0 до ${formatQuantity(copyAvailableQuantity)}`);
      return;
    }

    setSaving(true);
    setCopyError(null);
    let sourceUpdated = false;
    try {
      const editResponse = await fetch(`/api/import-substitution/${editingRowId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      if (!editResponse.ok) {
        const payload = (await editResponse.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || `HTTP ${editResponse.status}`);
      }
      sourceUpdated = true;

      const response = await fetch(`/api/import-substitution/${editingRowId}/copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quantity: quantityToCopy,
          department: copyDepartment,
          objects: copyObjects,
        }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || `HTTP ${response.status}`);
      }
      const copyResult = await response.json() as { copiedRowId?: number | string };
      const copiedRowId = Number(copyResult.copiedRowId);
      if (!Number.isSafeInteger(copiedRowId) || copiedRowId <= 0) {
        throw new Error('Сервер не вернул идентификатор созданной копии');
      }
      await recordHistory(`Копирование строки №${editingRowId}`, [
        { type: 'create', rowId: copiedRowId },
        { type: 'update', rowId: editingRowId, before: { ...sourceRow }, columns: changedEquipmentColumns(sourceRow, { ...draft, 'Количество': sourceQuantity - quantityToCopy }) },
      ]);
      sourceUpdated = false;

      const refreshed = await fetch('/api/import-substitution', { cache: 'no-store' });
      if (!refreshed.ok) throw new Error(formatHttpError(refreshed.status));
      setData((await refreshed.json()) as Row[]);
      setCopyDialogOpen(false);
      cancelEdit();
    } catch (requestError) {
      if (sourceUpdated) {
        await recordHistory(`Изменение строки №${editingRowId} перед неудачным копированием`, [{
          type: 'update',
          rowId: editingRowId,
          before: { ...sourceRow },
          columns: changedEquipmentColumns(sourceRow, draft),
        }]);
      }
      setCopyError(requestError instanceof Error ? requestError.message : 'Не удалось скопировать строку');
    } finally {
      setSaving(false);
    }
  }

  async function saveNewRow(): Promise<void> {
    if (!canAccessEquipmentDepartment(user, newRow['Подразделение'])) {
      setSaveError('Выберите своё подразделение.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch('/api/import-substitution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newRow),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || `HTTP ${response.status}`);
      }
      const createdRow = await response.json() as Row;
      const createdRowId = Number(createdRow['GN_import_substitution_id']);
      if (!Number.isSafeInteger(createdRowId) || createdRowId <= 0) {
        throw new Error('Сервер не вернул идентификатор созданной строки');
      }
      await recordHistory(`Добавление строки №${createdRowId}`, [{ type: 'create', rowId: createdRowId }]);
      const refreshed = await fetch('/api/import-substitution', { cache: 'no-store' });
      if (!refreshed.ok) throw new Error(formatHttpError(refreshed.status));
      setData((await refreshed.json()) as Row[]);
      cancelCreate();
    } catch (requestError) {
      setSaveError(requestError instanceof Error ? requestError.message : 'Не удалось добавить строку');
    } finally {
      setSaving(false);
    }
  }

  async function deleteRow(rowId: number): Promise<void> {
    if (!window.confirm('Удалить строку?')) return;
    const deletedRow = data.find((row) => Number(row['GN_import_substitution_id']) === rowId);
    if (!deletedRow) {
      setSaveError('Не удалось найти строку для сохранения истории изменений');
      return;
    }
    if (!canAccessEquipmentDepartment(user, deletedRow['Подразделение'])) {
      setSaveError('Можно удалять только данные своего подразделения.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch(`/api/import-substitution/${rowId}`, { method: 'DELETE' });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || `HTTP ${response.status}`);
      }
      await recordHistory(`Удаление строки №${rowId}`, [{ type: 'delete', rowId, before: { ...deletedRow } }]);
      setData((previous) => previous.filter((row) => Number(row['GN_import_substitution_id']) !== rowId));
      cancelEdit();
    } catch (requestError) {
      setSaveError(requestError instanceof Error ? requestError.message : 'Не удалось удалить строку');
    } finally {
      setSaving(false);
    }
  }

  function updateDraft(column: string, value: string | string[]): void {
    setDraft((previous) => ({ ...previous, [column]: value }));
  }

  function resetAllFilters(): void {
    setFilters({});
    setMultiFilters({});
    setDepartmentFilters([]);
    setPlanAvailabilityFilter('');
  }

  function exportToExcel(): void {
    XLSX.writeFile(createEquipmentWorkbook(scopedData), 'Учет_оборудования.xlsx');
  }

  async function importFromExcel(file: File): Promise<void> {
    setExcelImporting(true);
    setExcelImportError(null);
    setExcelImportMessage(null);
    const changes: EquipmentChange[] = [];
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error('В файле отсутствуют листы');

      const rows = XLSX.utils.sheet_to_json<Row>(workbook.Sheets[sheetName], { defval: '' });
      if (rows.length === 0) throw new Error('В файле нет строк для загрузки');

      const accessError = validateEquipmentImportAccess(user, rows, data);
      if (accessError) throw new Error(accessError);
      const existingIds = new Set(data.map((row) => Number(row['GN_import_substitution_id'])));
      const updatedIds = new Set<number>();
      let savedRows = 0;
      for (const [index, row] of rows.entries()) {
        const rawId = row['№'] ?? row['GN_import_substitution_id'];
        const rowId = Number(rawId);
        const shouldUpdate = Number.isInteger(rowId) && rowId > 0
          && existingIds.has(rowId) && !updatedIds.has(rowId);
        const payload: Row = Object.fromEntries(EQUIPMENT_EXCEL_COLUMNS.map((column) => [column, row[column] ?? '']));
        const rawObjects = payload['ОБЪЕКТ'];
        if (typeof rawObjects === 'string') {
          const normalizedObjects = rawObjects.trim();
          if (!normalizedObjects) {
            payload['ОБЪЕКТ'] = [];
          } else if (normalizedObjects.startsWith('[')) {
            const parsedObjects: unknown = JSON.parse(normalizedObjects);
            if (!Array.isArray(parsedObjects)) throw new Error(`Строка ${index + 2}: некорректный список объектов`);
            payload['ОБЪЕКТ'] = parsedObjects.map(String);
          } else {
            payload['ОБЪЕКТ'] = [normalizedObjects];
          }
        }
        if (!String(payload['Подразделение'] ?? '').trim()) {
          throw new Error(`Строка ${index + 2}: не заполнено подразделение`);
        }

        const response = await fetch(shouldUpdate ? `/api/import-substitution/${rowId}` : '/api/import-substitution', {
          method: shouldUpdate ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (shouldUpdate) updatedIds.add(rowId);
        if (!response.ok) {
          const errorPayload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(`Строка ${index + 2}: ${errorPayload.error || formatHttpError(response.status)}`);
        }
        if (shouldUpdate) {
          const previousRow = data.find((item) => Number(item['GN_import_substitution_id']) === rowId);
          if (!previousRow) throw new Error(`Строка ${index + 2}: не удалось сохранить исходное состояние`);
          changes.push({ type: 'update', rowId, before: { ...previousRow }, columns: changedEquipmentColumns(previousRow, payload) });
        } else {
          const createdRow = await response.json() as Row;
          const createdRowId = Number(createdRow['GN_import_substitution_id']);
          if (!Number.isSafeInteger(createdRowId) || createdRowId <= 0) {
            throw new Error(`Строка ${index + 2}: сервер не вернул идентификатор созданной строки`);
          }
          changes.push({ type: 'create', rowId: createdRowId });
        }
        savedRows += 1;
      }

      const refreshed = await fetch('/api/import-substitution', { cache: 'no-store' });
      if (!refreshed.ok) throw new Error(formatHttpError(refreshed.status));
      setData((await refreshed.json()) as Row[]);
      await recordHistory(`Импорт Excel: ${savedRows} строк`, changes);
      changes.length = 0;
      setExcelImportMessage(`Загрузка завершена. Загружено строк: ${savedRows}.`);
    } catch (requestError) {
      setExcelImportError(requestError instanceof Error ? requestError.message : 'Не удалось загрузить Excel-файл');
      if (changes.length > 0) {
        await recordHistory(`Частичный импорт Excel: ${changes.length} строк`, changes);
        try {
          const refreshed = await fetch('/api/import-substitution', { cache: 'no-store' });
          if (!refreshed.ok) throw new Error(formatHttpError(refreshed.status));
          setData((await refreshed.json()) as Row[]);
        } catch (refreshError) {
          setExcelImportError((previous) => `${previous ?? 'Импорт завершился частично'}. Не удалось обновить таблицу: ${refreshError instanceof Error ? refreshError.message : 'ошибка загрузки'}`);
        }
      }
    } finally {
      setExcelImporting(false);
    }
  }

  if (loading) return <main><p className="hint">Загрузка данных...</p></main>;
  if (error) return <main><p className="hint hint--error">Ошибка: {error}</p></main>;

  const visibleColumns = columnOrder.filter((column) => (
    column !== 'Классификация ТКО'
      && (requiredType || (column !== 'ИМЯ' && column !== 'СЕРИЙНЫЙ НОМЕР'))
      && (!requiredType || (column !== 'Тип' && column !== 'Вендор ТКО'))
      && (!hideDepartment || (column !== 'Подразделение' && column !== 'ОБЪЕКТ'))
  ));

  return (
    <main className="equipment-accounting-page">
      <section className="page-section">
        <div className="page-header">
          <h2>{requiredType === 'МСЭ' ? 'МСЭ' : 'Учет оборудования'}</h2>
        </div>
        <div className="equipment-toolbar-row">
        <ExcelActionToolbar
          className="excel-action-toolbar--equipment"
          onReset={resetAllFilters}
          onAddRow={startCreate}
          addRowDisabled={creatingRow}
          onExport={exportToExcel}
          onUpload={(file) => void importFromExcel(file)}
          onHistory={() => {
            setHistoryError(null);
            setHistoryOpen(true);
          }}
          historyCount={visibleHistory.length}
          uploading={excelImporting}
          showUpload={user === 'ADM' && requiredType !== 'МСЭ'}
        />
        </div>
        {historyOpen && (
          <div
            className="equipment-history-dialog-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !saving) setHistoryOpen(false);
            }}
          >
            <section
              className="equipment-history-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="equipment-history-title"
            >
              <header className="equipment-history-dialog__header">
                <h3 id="equipment-history-title">Журнал изменений — последние 50 действий</h3>
                <button
                  type="button"
                  className="equipment-history-dialog__close"
                  onClick={() => setHistoryOpen(false)}
                  disabled={saving}
                  aria-label="Закрыть журнал изменений"
                >
                  ×
                </button>
              </header>
              {historyError && <p className="hint hint--error" role="alert">Ошибка отмены: {historyError}</p>}
              {historyStorageError && <p className="hint hint--error" role="alert">{historyStorageError}</p>}
              {visibleHistory.length !== history.length && (
                <p className="hint">Некоторые записи журнала недоступны для вашего подразделения.</p>
              )}
              {visibleHistory.length === 0 ? (
                <p className="hint">Изменений пока нет.</p>
              ) : (
                <ol className="equipment-change-history__list" aria-live="polite">
                  {visibleHistory.map((entry) => (
                    <li key={entry.id}>
                      <div className="equipment-change-history__details">
                        {!/^Изменение строки №\d+$/.test(entry.label) && <span>{entry.label}</span>}
                        {entry.changes.map((change, index) => (
                          <span key={`${change.type}-${change.rowId}-${index}`}>
                            Строка №{change.rowId}: {change.type === 'update'
                              ? change.columns === undefined
                                ? 'столбцы не сохранены'
                                : change.columns.length > 0 ? change.columns.join(', ') : 'изменений столбцов нет'
                              : change.type === 'create' ? 'строка добавлена' : 'строка удалена'}
                          </span>
                        ))}
                        <time dateTime={new Date(entry.createdAt).toISOString()}>
                          {new Date(entry.createdAt).toLocaleString('ru-RU')}
                          {entry.changedBy ? ` — ${entry.changedBy}` : ''}
                        </time>
                      </div>
                      <button
                        type="button"
                        className="page-action-btn page-action-btn--secondary"
                        onClick={() => void undoChange(entry.id)}
                        disabled={saving || excelImporting}
                      >
                        {saving ? 'Отмена...' : 'Откатить'}
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        )}
        {excelImporting && <p className="hint" role="status">Загрузка...</p>}
        {excelImportMessage && <p className="hint">{excelImportMessage}</p>}
        {excelImportError && <p className="hint hint--error">Ошибка загрузки из Excel: {excelImportError}</p>}
        {!requiredType && (
          <>
            <label className="form-checkbox" style={{ display: 'flex', justifyContent: 'flex-start' }}>
              <input
                type="checkbox"
                checked={hideDepartment}
                onChange={(event) => setHideDepartment(event.target.checked)}
              />
              Скрыть подразделение
            </label>
            <label className="form-checkbox" style={{ display: 'flex', justifyContent: 'flex-start' }}>
              <input
                type="checkbox"
                checked={disableQuantitySumming}
                onChange={(event) => setDisableQuantitySumming(event.target.checked)}
              />
              Убрать суммирование по полю Количество для редактирования строк
            </label>
            <label className="form-checkbox" style={{ display: 'flex', justifyContent: 'flex-start' }}>
              <input
                type="checkbox"
                checked={planAvailabilityFilter === 'fact'}
                onChange={(event) => setPlanAvailabilityFilter(event.target.checked ? 'fact' : '')}
              />
              Только факт, без будущих поставок, планов
            </label>
          </>
        )}
        {!requiredType && (
          <>
            <label className="equipment-group-filter equipment-department-filter">
              Подразделение
              <div className="equipment-department-filter__resizable">
                <select
                  multiple
                  size={4}
                  aria-label="Фильтр по подразделениям"
                  value={departmentFilters.length > 0 ? departmentFilters : ['']}
                  onChange={(event) => setDepartmentFilters(
                    [...event.target.selectedOptions].map((option) => option.value).filter(Boolean),
                  )}
                >
                  <option value="">Все подразделения</option>
                  {(lookupRows['Подразделение'] ?? [])
                    .map((row) => String(row.GN_department ?? '').trim())
                    .filter((department) => department && canAccessEquipmentDepartment(user, department))
                    .map((department) => <option key={department} value={department}>{department}</option>)}
                </select>
              </div>
            </label>
          </>
        )}
        {creatingRow && (
          <div className="guide-new-row equipment-new-row">
            {COLUMNS.filter((column) => (requiredType || (column !== 'ИМЯ' && column !== 'СЕРИЙНЫЙ НОМЕР'))
              && column !== 'Количество'
              && column !== 'Выведен из эксплуатации'
              && column !== 'Классификация ТКО').map((column) => (
              <label key={column}>
                <span>{column}</span>
                {column === 'ГРУППА' || column === 'ЭКСПЛ' || column === 'ПЛАН' ? (
                  <EquipmentOptionPicker
                    label={column === 'ГРУППА' ? 'Группа' : column}
                    value={newRow[column]}
                    options={SELECT_VALUE_OPTIONS[column]}
                    wide={column !== 'ГРУППА'}
                    onChange={(value) => setNewRow((previous) => ({ ...previous, [column]: value }))}
                  />
                ) : isSelectColumn(column) ? (
                  <>
                    {isSearchableCreateColumn(column) ? (
                      <input
                        list={`equipment-${column}-options`}
                        placeholder="Начните вводить для поиска..."
                        value={String(newRow[column] ?? '')}
                        onChange={(event) => setNewRow((previous) => ({
                          ...previous,
                          [column]: event.target.value,
                        }))}
                      />
                    ) : (
                      <select
                        value={String(newRow[column] ?? '')}
                        onChange={(event) => setNewRow((previous) => ({
                          ...previous,
                          [column]: event.target.value,
                          ...(column === 'Подразделение' ? { ОБЪЕКТ: '' } : {}),
                        }))}
                      >
                        <option value="">Выберите значение</option>
                        {getSelectOptionsForColumn(column, newRow).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    )}
                    {isSearchableCreateColumn(column) && (
                      <datalist id={`equipment-${column}-options`}>
                        {getSelectOptionsForColumn(column, newRow).map((option) => (
                          <option key={option.value} value={option.value} />
                        ))}
                      </datalist>
                    )}
                  </>
                ) : (
                  <input
                    type={column === 'Год' ? 'number' : 'text'}
                    step={column === 'Год' ? '1' : undefined}
                    value={String(newRow[column] ?? '')}
                    onChange={(event) => setNewRow((previous) => ({ ...previous, [column]: event.target.value }))}
                  />
                )}
              </label>
            ))}
            <label><span>Количество</span><input type="number" step="0.01" value={String(newRow['Количество'] ?? '')} onChange={(event) => setNewRow((previous) => ({ ...previous, 'Количество': event.target.value }))} /></label>
            <div className="equipment-new-row-actions">
              <button type="button" className="page-action-btn page-action-btn--success" onClick={() => void saveNewRow()} disabled={saving}>Сохранить</button>
              <button type="button" className="page-action-btn page-action-btn--secondary" onClick={cancelCreate} disabled={saving}>Отмена</button>
            </div>
          </div>
        )}
        {hasHorizontalOverflow && (
          <div
            className="equipment-accounting-top-scroll"
            ref={topScrollRef}
            role="region"
            aria-label="Горизонтальная прокрутка таблицы учета оборудования"
            tabIndex={0}
            onScroll={() => {
              const wrapper = tableWrapRef.current;
              const topScroll = topScrollRef.current;
              if (wrapper && topScroll && wrapper.scrollLeft !== topScroll.scrollLeft) {
                wrapper.scrollLeft = topScroll.scrollLeft;
              }
            }}
          >
            <div style={{ width: `${tableScrollWidth}px` }} />
          </div>
        )}
        <div
          className="guide-table-wrap invest-program-table-wrap--narrow import-substitution-table-wrap equipment-accounting-table-wrap"
          ref={tableWrapRef}
          onScroll={() => {
            const wrapper = tableWrapRef.current;
            const topScroll = topScrollRef.current;
            if (wrapper && topScroll && topScroll.scrollLeft !== wrapper.scrollLeft) {
              topScroll.scrollLeft = wrapper.scrollLeft;
            }
          }}
        >
          <table className="guide-table table-compact import-substitution-table equipment-accounting-table">
            <colgroup>
              <col style={{ width: '52px' }} />
              {visibleColumns.map((column) => (
                <col key={column} style={{ width: `${columnWidths[column] ?? 90}px` }} />
              ))}
              <col style={{ width: '140px' }} />
            </colgroup>
            <thead>
              <tr>
                <th className="equipment-accounting-row-number-header">№ (ID с БД)</th>
                {visibleColumns.map((column) => (
                  <th
                    key={column}
                    className={`import-substitution-resizable-header${getTableFilterOptions(column).length > 0 ? ' equipment-accounting-header--multi-filter' : ''}`}
                    style={{ width: `${columnWidths[column] ?? 90}px` }}
                    onClick={() => toggleSort(column)}
                  >
                    <div className="equipment-accounting-header-content">
                      <span className="equipment-accounting-column-title">
                        {column}
                        {sort.column === column && (sort.direction === 'asc' ? ' ↑' : ' ↓')}
                      </span>
                      {getTableFilterOptions(column).length > 0 ? (
                        <select
                          multiple
                          className="equipment-column-multi-filter"
                          value={(multiFilters[column] ?? []).length > 0 ? multiFilters[column] : ['']}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) => setMultiFilters((previous) => ({
                            ...previous,
                            [column]: [...event.target.selectedOptions]
                              .map((option) => option.value)
                              .filter(Boolean),
                          }))}
                        >
                          <option value="">ВСЕ</option>
                          {getTableFilterOptions(column).map((option) => (
                            <option key={option} value={option}>{option}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="contract-filter-input"
                          placeholder="Фильтр..."
                          value={filters[column] ?? ''}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) => setFilters((previous) => ({ ...previous, [column]: event.target.value }))}
                        />
                      )}
                      {column === 'Количество' && (
                        <span className="equipment-accounting-column-total">
                          {formatIntegerQuantity(displayedQuantityTotal)}
                        </span>
                      )}
                    </div>
                    <span
                      className="import-substitution-column-resizer"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Изменить ширину столбца ${column}`}
                      onPointerDown={(event) => startColumnResize(event, column)}
                    />
                  </th>
                ))}
                <th className="equipment-accounting-actions-header">
                  <button type="button" onClick={() => toggleSort('Действие')}>
                    Действие{sort.column === 'Действие' && (sort.direction === 'asc' ? ' ↑' : ' ↓')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredAndSortedData.map((row, rowIndex) => {
                const isEditing = editingRowId === row.sourceRowId;
                const sourceRow = data.find((item) => Number(item['GN_import_substitution_id']) === row.sourceRowId);
                return (
                  <tr
                    key={row.key}
                    className={row.decommissionedTotal > 0
                      ? row.decommissionedTotal === row.quantityTotal
                        ? 'equipment-accounting-row--complete'
                        : 'equipment-accounting-row--partial'
                      : undefined}
                  >
                    <td className="equipment-accounting-row-number" title={`Номер строки в журнале действий: ${row.sourceRowId}`}>
                      {rowIndex + 1} ({row.sourceRowId})
                    </td>
                    {visibleColumns.map((column) => (
                      <td
                        key={column}
                        style={column === 'Наименование ТКО' ? {
                          fontWeight: row.values['Классификация ТКО'].trim() === 'Импорт' ? 700 : undefined,
                          fontStyle: row.values['Классификация ТКО'].trim() === 'РФ НЕ в реестре' ? 'italic' : undefined,
                        } : undefined}
                      >
                        {isEditing ? (
                          column === 'ОБЪЕКТ' ? (
                            <select
                              multiple
                              size={4}
                              className="invest-program-inline-input"
                              value={Array.isArray(draft[column]) ? draft[column].map(String) : []}
                              onChange={(event) => updateDraft(
                                column,
                                [...event.target.selectedOptions].map((option) => option.value),
                              )}
                            >
                              {getSelectOptionsForColumn(column).map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                              ))}
                            </select>
                          ) : isSelectColumn(column) ? (
                            <select
                              className="invest-program-inline-input"
                              value={String(draft[column] ?? '')}
                              onChange={(event) => updateDraft(column, event.target.value)}
                            >
                              <option value="">Выберите значение</option>
                              {getSelectOptionsForColumn(column).map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                              ))}
                            </select>
                          ) : (
                            <input
                              className="invest-program-inline-input"
                              type={column === 'Количество' || column === 'Выведен из эксплуатации' || column === 'Год' ? 'number' : 'text'}
                              disabled={column === 'Количество' && !disableQuantitySumming}
                              min={column === 'Выведен из эксплуатации' ? '0' : undefined}
                              max={column === 'Выведен из эксплуатации' ? row.quantityTotal : undefined}
                              step={column === 'Год' || column === 'Выведен из эксплуатации' ? '1' : column === 'Количество' ? '0.01' : undefined}
                              value={String(draft[column] ?? '')}
                              onChange={(event) => updateDraft(column, event.target.value)}
                            />
                          )
                        ) : column === 'Количество' ? formatQuantityDetails(row) : row.values[column]}
                      </td>
                    ))}
                    <td className="invest-program-actions-cell">
                      {isEditing ? (
                        <>
                          <button type="button" className="invest-program-row-action-button" onClick={() => void saveEdit()} disabled={saving}>
                            {saving ? 'Сохранение...' : 'Сохранить'}
                          </button>
                          <button type="button" className="invest-program-row-action-button" onClick={openCopyDialog} disabled={saving}>
                            COPY
                          </button>
                          <button type="button" className="invest-program-row-action-button" onClick={() => void deleteRow(editingRowId)} disabled={saving}>
                            Удалить
                          </button>
                          <button type="button" className="invest-program-row-action-button invest-program-row-action-button--secondary" onClick={cancelEdit} disabled={saving}>
                            Отмена
                          </button>
                          {saveError && <p className="error-message">{saveError}</p>}
                        </>
                      ) : (
                        disableQuantitySumming && (
                          <div className="equipment-accounting-row-action">
                            <button type="button" className="invest-program-row-action-button" onClick={() => startEdit(row)}>
                              ИЗМ
                            </button>
                            <time
                              className="equipment-accounting-row-updated"
                              dateTime={sourceRow?.['updatedAt'] ? String(sourceRow['updatedAt']) : undefined}
                              title="Дата последнего изменения строки"
                            >
                              {formatLastModified(sourceRow?.['updatedAt'])}
                            </time>
                          </div>
                        )
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {filteredAndSortedData.length === 0 && <p className="hint">Нет данных по заданным фильтрам.</p>}
        {copyDialogOpen && (
          <div className="equipment-copy-dialog-backdrop" onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) setCopyDialogOpen(false);
          }}>
            <form
              className="equipment-copy-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="equipment-copy-dialog-title"
              onSubmit={(event) => {
                event.preventDefault();
                void saveCopy();
              }}
            >
              <h3 id="equipment-copy-dialog-title">Сколько штук скопировать?</h3>
              <div className="equipment-copy-dialog__quantity-row">
                <label className="equipment-copy-dialog__quantity">
                  Количество (можно указать ноль)
                  <input
                    type="number"
                    className="equipment-copy-dialog__quantity-input"
                    min="0"
                    max={copyAvailableQuantity}
                    step="1"
                    autoFocus
                    value={copyQuantity}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      if (nextValue.length <= 4
                        && (nextValue === '' || (Number.isInteger(Number(nextValue)) && Number(nextValue) <= copyAvailableQuantity))) {
                        setCopyQuantity(nextValue);
                      }
                    }}
                  />
                </label>
                <p className="equipment-copy-dialog__available">
                  Доступно: <strong>{formatQuantity(copyAvailableQuantity)}</strong>
                </p>
              </div>
              <label className="equipment-copy-dialog__field">
                Подразделение
                <select
                  value={copyDepartment}
                  onChange={(event) => {
                    setCopyDepartment(event.target.value);
                    setCopyObjects([]);
                  }}
                >
                  <option value="">Выберите подразделение</option>
                  {getSelectOptionsForColumn('Подразделение', { 'Подразделение': copyDepartment }).map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <label className="equipment-copy-dialog__field">
                Объект
                <select
                  value={copyObjects[0] ?? ''}
                  onChange={(event) => setCopyObjects(event.target.value ? [event.target.value] : [])}
                >
                  <option value="">Выберите объект</option>
                  {getSelectOptionsForColumn('ОБЪЕКТ', { 'Подразделение': copyDepartment }).map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <p className="equipment-copy-dialog__available">
                Платеж ТР без НДС: <strong>{String(
                  data.find((row) => Number(row['GN_import_substitution_id']) === editingRowId)?.['Платеж ТР без НДС'] ?? '—',
                )}</strong>
              </p>
              {copyError && <p className="hint hint--error">{copyError}</p>}
              <div className="equipment-copy-dialog__actions">
                <button type="submit" className="page-action-btn page-action-btn--success" disabled={saving}>
                  {saving ? 'Сохранение...' : 'Сохранить'}
                </button>
                <button type="button" className="page-action-btn page-action-btn--secondary" onClick={() => setCopyDialogOpen(false)} disabled={saving}>
                  Отмена
                </button>
              </div>
            </form>
          </div>
        )}
      </section>
    </main>
  );
}
