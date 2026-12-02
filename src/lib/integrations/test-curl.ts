/**
 * The JSON body of the service page's "Quick Test" cURL, safe inside a single-quoted `-d '...'`:
 * JSON-escaped for the payload, then each `'` closed, escaped and reopened for the shell.
 */
export function quickTestCurlBody(serviceId: string, serviceName: string): string {
  const body = JSON.stringify(
    {
      event_action: 'trigger',
      dedup_key: `test-${serviceId.substring(0, 8)}-001`,
      payload: {
        summary: `${serviceName} Alert Test`,
        source: 'api-client',
        severity: 'critical',
      },
    },
    null,
    2
  );
  return `'${body.replace(/'/g, `'\\''`)}'`;
}
