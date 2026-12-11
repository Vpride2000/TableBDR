function openPopup(hash: string, name: string, size: string): void {
  const popup = window.open(`${window.location.pathname}${hash}`, name, `popup=yes,${size},resizable=yes,scrollbars=yes`)
  if (popup) popup.focus()
}

export default function SatellitesPage() {
  return (
    <section className="page-section satellites-section">
      <div className="page-header">
        <h1>Спутники</h1>
      </div>

      <div className="page-content">
        <div className="guide-table-actions import-substitution-page-actions import-substitution-page-actions--equipment">
          <button
            type="button"
            className="page-text-link"
            onClick={() => openPopup('#satellites-control', 'satellites-control-window', 'width=1180,height=760')}
          >
            Контроль расходов ГКС
          </button>
          <button
            type="button"
            className="page-text-link"
            onClick={() => openPopup('#iridium-window', 'iridium-window', 'width=1300,height=700')}
          >
            Номера Иридиум
          </button>
        </div>
      </div>
    </section>
  )
}
