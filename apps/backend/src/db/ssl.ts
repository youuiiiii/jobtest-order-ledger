const LOCAL_HOSTS = ["localhost", "127.0.0.1", "postgres"];

/**
 * A local database has no SSL. A hosted one must show a certificate we trust.
 * Supabase signs its own, so its CA certificate goes in `DATABASE_CA`.
 */
export function databaseSsl(connectionString: string, ca?: string) {
  const isLocal = LOCAL_HOSTS.includes(new URL(connectionString).hostname);

  return isLocal ? false : { rejectUnauthorized: true, ca };
}
