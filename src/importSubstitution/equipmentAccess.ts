type Row = Record<string, unknown>
type HistoryChange = { type: 'update' | 'create' | 'delete'; rowId: number; before?: Row }

export function canAccessEquipmentDepartment(user: string | undefined, department: unknown): boolean {
  if (!user || user === 'ADM') return true
  return typeof department === 'string'
    && department.toLocaleLowerCase('ru').includes(user.toLocaleLowerCase('ru'))
}

export function canAccessEquipmentHistory(user: string | undefined, changes: HistoryChange[], rows: Row[]): boolean {
  if (!user || user === 'ADM') return true
  return changes.length > 0 && changes.every((change) => {
    const current = rows.find((row) => Number(row.GN_import_substitution_id) === change.rowId)
    if (change.type === 'delete') {
      return !current && canAccessEquipmentDepartment(user, change.before?.['Подразделение'])
    }
    if (!current || !canAccessEquipmentDepartment(user, current['Подразделение'])) return false
    return change.type !== 'update' || canAccessEquipmentDepartment(user, change.before?.['Подразделение'])
  })
}

export function validateEquipmentImportAccess(user: string | undefined, imported: Row[], existing: Row[]): string | null {
  if (!user || user === 'ADM') return null
  const rowsById = new Map(existing.map((row) => [Number(row.GN_import_substitution_id), row]))
  for (const [index, row] of imported.entries()) {
    const current = rowsById.get(Number(row['№'] ?? row.GN_import_substitution_id))
    if (!canAccessEquipmentDepartment(user, row['Подразделение'])
      || (current && !canAccessEquipmentDepartment(user, current['Подразделение']))) {
      return `Строка ${index + 2}: можно загружать только данные своего подразделения`
    }
  }
  return null
}
