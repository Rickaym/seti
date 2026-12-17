/** Settings every demo run starts with, whatever the shell it starts from sets. */
export const DEMO_ENV = {
  NODE_ENV: 'production',
  SETI_REDIS_URL: 'off',
  SETI_WEATHER_URL: 'off',
  SETI_ANALYTICS: 'off',
  SETI_AUTH_IDLE_DAYS: '1',
  SETI_AUTH_MAX_DAYS: '1',
} as const
