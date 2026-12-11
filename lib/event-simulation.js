/**
 * Injects a simulated past Critical spike (2.5x) into the 50th historical point
 * (or the midpoint historical point if fewer than 50 points exist) so risk
 * detection can be demonstrated clearly.
 */
export function injectHistoricalCriticalSpike(data, multiplier = 2.5) {
  if (!Array.isArray(data) || data.length === 0) {
    return data || []
  }

  const historicalIndices = []
  for (let i = 0; i < data.length; i++) {
    if (typeof data[i]?.historical === "number" && data[i]?.forecast == null) {
      historicalIndices.push(i)
    }
  }

  if (historicalIndices.length === 0) {
    return data
  }

  const targetIndex =
    historicalIndices.length >= 50
      ? historicalIndices[49]
      : historicalIndices[Math.floor(historicalIndices.length / 2)]

  return data.map((point, idx) =>
    idx === targetIndex
      ? {
          ...point,
          historical: Math.round(point.historical * multiplier),
        }
      : point
  )
}

/**
 * Applies a live visual simulation spike (+150% / 2.5x) to the next 24 hours
 * of forecast data whenever a recently added High-impact event is present.
 */
export function applyEventSimulation(forecastData, events, multiplier = 2.5) {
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
