/** Units accepted by the enhanced evidence adapter, never inferred from values. */
export const PHOTOGRAPHY_GOAL_UNITS: Record<string, string> = {
  temperature: "°C", humidity: "%", weatherCode: "wmo code", precipitation: "mm", precipitationProbability: "%",
  windSpeed: "m/s", windGust: "m/s", cloudTotal: "%", cloudLow: "%", cloudMid: "%", cloudHigh: "%",
  visibility: "m", referenceAqi: "USAQI", pm25: "μg/m³", pm10: "μg/m³",
};
