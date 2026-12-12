/**
 * Standardized Risk Classification based on percentage increase over historical average:
 *   < 20%          -> Low (green)
 *   20% to < 50%   -> Medium (yellow)
 *   50% to < 100%  -> High (orange)
 *   >= 100%        -> Critical (red)
 */
export function getRiskLevel(peakVolume, averageVolume) {
  const safePeak = Number(peakVolume) || 0
  const safeAvg = Number(averageVolume) || 0
  const increase = safeAvg > 0 ? ((safePeak - safeAvg) / safeAvg) * 100 : 0

  if (increase < 20) {
    return {
      level: "Low",
      increase,
      color: "bg-green-500",
      text: "text-green-500",
      badgeClass:
        "border-green-500/35 bg-green-500/15 text-green-700 dark:text-green-300",
    }
  }

  if (increase < 50) {
    return {
      level: "Medium",
      increase,
      color: "bg-yellow-500",
      text: "text-yellow-500",
      badgeClass:
        "border-yellow-500/40 bg-yellow-500/15 text-yellow-800 dark:text-yellow-300",
    }
  }

  if (increase < 100) {
    return {
      level: "High",
      increase,
      color: "bg-orange-500",
      text: "text-orange-500",
      badgeClass:
        "border-orange-500/40 bg-orange-500/15 text-orange-800 dark:text-orange-300",
    }
  }

  return {
    level: "Critical",
    increase,
    color: "bg-red-500",
    text: "text-red-500",
    badgeClass:
      "animate-pulse border-red-500/60 bg-red-500 text-white hover:bg-red-500",
  }
}
