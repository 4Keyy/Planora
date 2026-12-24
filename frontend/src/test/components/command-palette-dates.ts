// Wed 7 Oct 2026 on the viewer's clock. Deadlines store that day's UTC
// midnight, whereas creation and completion record actual instants.
export const NOW = new Date(2026, 9, 7, 9, 30)

export const day = (days: number) =>
  new Date(Date.UTC(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + days)).toISOString()

export const instant = (days: number) =>
  new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + days, 12).toISOString()
