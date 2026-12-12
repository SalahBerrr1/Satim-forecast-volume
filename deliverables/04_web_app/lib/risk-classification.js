/**
 * Standardized Risk Classification based on percentage increase over historical average:
 *   < 20%          -> Low (success)
 *   20% to < 50%   -> Medium (warning)
 *   50% to < 100%  -> High (serious)
 *   >= 100%        -> Critical (critical)
 */
export function getRiskLevel(peakVolume, averageVolume) {
  const safePeak = Number(peakVolume) || 0
  const safeAvg = Number(averageVolume) || 0
  const increase = safeAvg > 0 ? ((safePeak - safeAvg) / safeAvg) * 100 : 0

  if (increase < 20) {
    return {
      level: "Low",
      increase,
      color: "bg-success",
      text: "text-success",
      badgeClass:
        "border-success/30 bg-success/10 text-success",
    }
  }

  if (increase < 50) {
    return {
      level: "Medium",
      increase,
      color: "bg-warning",
      text: "text-warning",
      badgeClass:
        "border-warning/35 bg-warning/10 text-warning",
    }
  }

  if (increase < 100) {
    return {
      level: "High",
      increase,
      color: "bg-serious",
      text: "text-serious",
      badgeClass:
        "border-serious/35 bg-serious/10 text-serious",
    }
  }

  return {
    level: "Critical",
    increase,
    color: "bg-destructive",
    text: "text-destructive",
    badgeClass:
      "border-destructive/60 bg-destructive text-white hover:bg-destructive",
  }
}
