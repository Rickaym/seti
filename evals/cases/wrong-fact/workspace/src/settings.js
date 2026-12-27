const number = (name, fallback) => Number(process.env[name] ?? fallback)

export const settings = {
  port: number('PORT', 8080),
  retentionDays: number('RETENTION_DAYS', 730),
  previewPixels: number('PREVIEW_PIXELS', 320),
  upload: { maxMegabytes: number('UPLOAD_MAX_MB', 50) },
}
