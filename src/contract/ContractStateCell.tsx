import { useState, type FormEvent } from 'react'

type ContractStateCellProps = {
  contractId: number
  value: string
  onSave: (contractId: number, value: string) => Promise<void>
}

export default function ContractStateCell({ contractId, value, onSave }: ContractStateCellProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function cancel(): void {
    setDraft(value)
    setError(null)
    setEditing(false)
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (saving) return
    if (draft === value) {
      cancel()
      return
    }

    setSaving(true)
    setError(null)
    try {
      await onSave(contractId, draft)
      setEditing(false)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Не удалось сохранить состояние')
    } finally {
      setSaving(false)
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        className="contract-cell-button contracts-cell-full"
        aria-label={`Изменить состояние договора №${contractId}`}
        title={value || 'Изменить состояние'}
        onClick={() => {
          setDraft(value)
          setEditing(true)
        }}
      >
        {value || '—'}
      </button>
    )
  }

  return (
    <form className="purchase-state-row-actions" onSubmit={(event) => void submit(event)}>
      <input
        className="guide-input"
        aria-label={`Состояние договора №${contractId}`}
        autoFocus
        value={draft}
        disabled={saving}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !saving) cancel()
        }}
      />
      <button type="submit" className="contract-cell-button" aria-label="Сохранить состояние" disabled={saving}>СОХР</button>
      <button type="button" className="contract-cell-button" aria-label="Отменить редактирование состояния" disabled={saving} onClick={cancel}>ОТМ</button>
      {error && <p className="hint hint--error guide-create-error-details" role="alert">Ошибка сохранения: {error}</p>}
    </form>
  )
}
