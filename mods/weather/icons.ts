import type { ModIcon } from '@seti/mod-api'
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudHail,
  CloudLightning,
  CloudMoon,
  CloudRain,
  CloudRainWind,
  CloudSnow,
  CloudSun,
  Moon,
  Sun,
} from 'lucide-react'
import type { WeatherCondition, WeatherSample } from './report.js'

const DAY: Record<WeatherCondition, ModIcon> = {
  clear: Sun,
  partly_cloudy: CloudSun,
  cloudy: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  heavy_rain: CloudRainWind,
  thunderstorm: CloudLightning,
  snow: CloudSnow,
  sleet: CloudHail,
}

/** The icon of a reading, with the moon in place of the sun at night. */
export function conditionIcon(sample: Pick<WeatherSample, 'condition' | 'is_day'>): ModIcon {
  if (!sample.is_day && sample.condition === 'clear') {
    return Moon
  }
  if (!sample.is_day && sample.condition === 'partly_cloudy') {
    return CloudMoon
  }
  return DAY[sample.condition]
}
