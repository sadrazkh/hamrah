// Civil Persian months for 1278–1580, enough for due dates in 1900–2200. Do not use Intl here: its leap
// years after 1502 depend on the browser version, while the server uses .NET PersianCalendar.
const DAY = 86_400_000
const START = 1278
// The 33-year rule with the two corrections PersianCalendar makes in this range.
const leap = (year: number) => year === 1503 || year === 1536 ||
  year !== 1502 && year !== 1535 && (25 * year + 11) % 33 < 8
const nowruz = [Date.UTC(1899, 2, 21) / DAY]
for (let year = START; year <= 1580; ++year) nowruz.push(nowruz[year - START] + (leap(year) ? 366 : 365))

// Months 1–6 have 31 days, 7–11 have 30, Esfand has 29 or 30.
const offset = (month: number) => month <= 6 ? 31 * (month - 1) : 30 * (month - 1) + 6
const length = (year: number, month: number) => month <= 6 ? 31 : month < 12 || leap(year) ? 30 : 29

export function persianDate(iso: string) {
  const days = Date.parse(iso + 'T00:00:00Z') / DAY
  let year = Number(iso.slice(0, 4)) - 621
  if (days < nowruz[year - START]) --year
  const index = days - nowruz[year - START]
  const month = index < 186 ? Math.floor(index / 31) + 1 : Math.floor((index - 6) / 30) + 1
  return { year, month, day: index - offset(month) + 1 }
}

// Count from the anchor every time, so a clamped day never becomes the next anchor.
export function persianMonth(anchor: string, months: number) {
  const { year: from, month: start, day } = persianDate(anchor)
  const index = from * 12 + start - 1 + months
  const year = Math.floor(index / 12), month = index % 12 + 1
  const last = length(year, month)
  const days = nowruz[year - START] + offset(month) + Math.min(day, last) - 1
  return { date: new Date(days * DAY), missing: last < day }
}
