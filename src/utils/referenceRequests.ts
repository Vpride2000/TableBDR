import { formatHttpError } from './httpUtils'

const REFERENCE_ENDPOINTS = {
  departments: '/api/gn/departments',
  objects: '/api/gn/objects',
  dogovors: '/api/gn/dogovors',
  contractors: '/api/gn/contractors',
} as const

export function fetchReference(reference: keyof typeof REFERENCE_ENDPOINTS): Promise<Response> {
  return fetch(REFERENCE_ENDPOINTS[reference])
}

export function fetchReferences(...references: Array<keyof typeof REFERENCE_ENDPOINTS>): Promise<Response>[] {
  return references.map(fetchReference)
}

function isReferenceRow(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function fetchReferenceLabels(
  reference: keyof typeof REFERENCE_ENDPOINTS,
  ids: number[],
  idKey: string,
  labelKey: string,
): Promise<string[]> {
  const response = await fetchReference(reference)
  if (!response.ok) throw new Error(formatHttpError(response.status))
  const rows: unknown = await response.json()
  if (!Array.isArray(rows)) throw new Error('Некорректные данные справочника')
  const referenceRows: unknown[] = rows
  const validRows = referenceRows.filter(isReferenceRow)
  return ids.map((id) => {
    const row = validRows.find((item) => Number(item[idKey]) === id)
    const label = row?.[labelKey]
    if (typeof label !== 'string' || !label.trim()) throw new Error('Выбранное значение справочника не найдено')
    return label.trim()
  })
}
