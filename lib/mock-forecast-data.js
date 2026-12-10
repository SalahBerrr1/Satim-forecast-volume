/**
 * Mock transaction volume time-series for the Dashboard 'Historical vs Forecast' chart.
 * Replace this array with your own JSON data using the same keys:
 * { date, historical, forecast, lower_bound, upper_bound }
 */
export const MOCK_FORECAST_DATA = [
  {
    date: "Dec 01",
    historical: 118400,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  },
  {
    date: "Dec 02",
    historical: 124900,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  },
  {
    date: "Dec 03",
    historical: 121200,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  },
  {
    date: "Dec 04",
    historical: 132600,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  },
  {
    date: "Dec 05",
    historical: 146800,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  },
  {
    date: "Dec 06",
    historical: 109500,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  },
  {
    date: "Dec 07",
    historical: 104300,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  },
  {
    date: "Dec 08",
    historical: 129700,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  },
  {
    date: "Dec 09",
    historical: 136400,
    forecast: null,
    lower_bound: null,
    upper_bound: null,
  },
  {
    // Forecast handoff point (connects historical solid line to dashed forecast)
    date: "Dec 10",
    historical: 141200,
    forecast: 141200,
    lower_bound: 141200,
    upper_bound: 141200,
  },
  {
    date: "Dec 11",
    historical: null,
    forecast: 148500,
    lower_bound: 141000,
    upper_bound: 156200,
  },
  {
    date: "Dec 12",
    historical: null,
    forecast: 157900,
    lower_bound: 148400,
    upper_bound: 167800,
  },
  {
    date: "Dec 13",
    historical: null,
    forecast: 126400,
    lower_bound: 117200,
    upper_bound: 136100,
  },
  {
    date: "Dec 14",
    historical: null,
    forecast: 121800,
    lower_bound: 111900,
    upper_bound: 132400,
  },
  {
    date: "Dec 15",
    historical: null,
    forecast: 186400,
    lower_bound: 171800,
    upper_bound: 201500,
  },
  {
    date: "Dec 16",
    historical: null,
    forecast: 164200,
    lower_bound: 150600,
    upper_bound: 178400,
  },
  {
    date: "Dec 17",
    historical: null,
    forecast: 153800,
    lower_bound: 139500,
    upper_bound: 168900,
  },
]
