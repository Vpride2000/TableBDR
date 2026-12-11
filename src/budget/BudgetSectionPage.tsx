export default function BudgetSectionPage({
  onOpenBudgetDept,
  onOpenBudgetMain,
  onOpenSatellitesDetails,
  onOpenGazpromTelecom,
}: {
  onOpenBudgetDept: () => void
  onOpenBudgetMain: () => void
  onOpenSatellitesDetails: () => void
  onOpenGazpromTelecom: () => void
}) {
  return (
    <section className="page-section">
      <div className="page-header">
        <h3>Услуги связи</h3>
      </div>
      <div className="page-content">
        <div className="guide-table-actions import-substitution-page-actions import-substitution-page-actions--equipment">
          <button type="button" className="page-text-link" onClick={onOpenBudgetDept}>
            Своды по лимитам
          </button>
          <button type="button" className="page-text-link" onClick={onOpenBudgetMain}>
            БДР Услуги связи
          </button>
          <button type="button" className="page-text-link" onClick={onOpenSatellitesDetails}>
            ГКС: Сделать детализацию из XML первички
          </button>
          <button type="button" className="page-text-link" onClick={onOpenGazpromTelecom}>
            Все услуги "Газпром телеком"
          </button>
        </div>
      </div>
    </section>
  )
}

