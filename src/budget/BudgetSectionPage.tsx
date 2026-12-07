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
    <div className="page-section">
      <div className="budget-popup-links">
        <button type="button" className="budget-popup-link-btn" onClick={onOpenBudgetDept}>
          Своды по лимитам
        </button>
        <button type="button" className="budget-popup-link-btn" onClick={onOpenBudgetMain}>
          БДР Услуги связи
        </button>
        <button type="button" className="budget-popup-link-btn" onClick={onOpenSatellitesDetails}>
          Спутники: Сделать детализацию из XML первички
        </button>
        <button type="button" className="budget-popup-link-btn" onClick={onOpenGazpromTelecom}>
          Газпром телеком
        </button>
      </div>
    </div>
  )
}

