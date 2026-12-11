import { useState } from 'react'

type IridiumRow = {
  number: string
  imei: string
  contractNumber: string
  contractHolder: string
  expenseHolder: string
  location: string
}

const IRIDIUM_COLUMNS: Array<{ key: keyof IridiumRow; label: string }> = [
  { key: 'number', label: 'НОМЕР' },
  { key: 'imei', label: 'IMEI телефона' },
  { key: 'contractNumber', label: 'Договор' },
  { key: 'contractHolder', label: 'На кого договор' },
  { key: 'expenseHolder', label: 'На кого расход' },
  { key: 'location', label: 'Месторасположение' },
]

function createEmptyIridiumRows(count: number): IridiumRow[] {
  return Array.from({ length: count }, () => ({
    number: '',
    imei: '',
    contractNumber: '',
    contractHolder: '',
    expenseHolder: '',
    location: '',
  }))
}

export default function IridiumPage() {
  const [rows, setRows] = useState<IridiumRow[]>(() => createEmptyIridiumRows(10))

  function updateCell(rowIndex: number, key: keyof IridiumRow, value: string): void {
    setRows((prev) => prev.map((row, index) => (index === rowIndex ? { ...row, [key]: value } : row)))
  }

  return (
    <section className="page-section">
      <div className="page-header">
        <h3>Иридиум</h3>
      </div>
      <div className="guide-table-wrap">
        <table className="guide-table table-compact">
          <thead>
            <tr>
              <th>№</th>
              {IRIDIUM_COLUMNS.map((column) => (
                <th key={column.key}>{column.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                <td>{rowIndex + 1}</td>
                {IRIDIUM_COLUMNS.map((column) => (
                  <td key={column.key}>
                    <input
                      value={row[column.key]}
                      onChange={(event) => updateCell(rowIndex, column.key, event.target.value)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
