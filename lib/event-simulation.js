/**
 * Applies a live visual simulation spike (+40% / 1.4x) to the next 24 hours
 * of forecast data whenever a recently added High-impact event is present.
 */
export function applyEventSimulation(forecastData, events, multiplier = 1.4) {
  if (!Array.isArray(forecastData) || forecastData.length === 0) {
    return forecastData || []
  }

  const hasHighImpactEvent =
    Array.isArray(events) &&
    events.some(
      (evt) => String(evt?.impact || "").trim().toLowerCase() === "high"
    )

  if (!hasHighImpactEvent) {
    return forecastData
  }

  let forecastIndex = 0

  return forecastData.map((point) => {
    const isFutureForecast =
      point.forecast != null && point.historical == null

    if (!isFutureForecast) {
      return point
    }

    const withinNext24h = forecastIndex < 24
    forecastIndex += 1

    if (!withinNext24h) {
      return point
    }

    return {
      ...point,
      forecast: Math.round(point.forecast * multiplier),
      lower_bound:
        point.lower_bound != null
          ? Math.round(point.lower_bound * multiplier)
          : null,
      upper_bound:
        point.upper_bound != null
          ? Math.round(point.upper_bound * multiplier)
          : null,
    }
  })
}
