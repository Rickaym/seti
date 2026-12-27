/** Leaves network details out of Node's reports: naming open sockets blocks the loop on DNS. */
export function skipReportNetwork(): void {
  Object.assign(process.report, { excludeNetwork: true })
}
