function encodeUriComponentPreservingEscapes(value: string) {
  return encodeURIComponent(value).replace(/%25([\da-f]{2})/gi, "%$1");
}

function isCompletePostgresUrl(url: URL) {
  return ["postgres:", "postgresql:"].includes(url.protocol) && Boolean(url.hostname) && Boolean(url.pathname) && url.pathname !== "/";
}

function serializePostgresUrl(url: URL) {
  const username = encodeUriComponentPreservingEscapes(url.username);
  const password = encodeUriComponentPreservingEscapes(url.password);
  const credentials = username || password ? `${username}${url.password ? `:${password}` : ""}@` : "";
  return `${url.protocol}//${credentials}${url.host}${url.pathname}${url.search}${url.hash}`;
}

function normalizePostgresUrl(value: string) {
  const scheme = /^(postgres(?:ql)?:\/\/)/i.exec(value)?.[0];
  if (!scheme) return null;
  try {
    const parsed = new URL(value);
    if (isCompletePostgresUrl(parsed)) return serializePostgresUrl(parsed);
  } catch {
    // A raw special character in credentials can be mistaken for a URL delimiter.
  }
  // Trying boundaries from right to left handles raw @ characters in passwords.
  for (let at = value.lastIndexOf("@"); at > scheme.length; at = value.lastIndexOf("@", at - 1)) {
    const rawCredentials = value.slice(scheme.length, at);
    const separator = rawCredentials.indexOf(":");
    const username = separator < 0 ? rawCredentials : rawCredentials.slice(0, separator);
    const password = separator < 0 ? "" : rawCredentials.slice(separator + 1);
    const encodedCredentials = `${encodeUriComponentPreservingEscapes(username)}${separator < 0 ? "" : `:${encodeUriComponentPreservingEscapes(password)}`}@`;
    const candidate = `${scheme}${encodedCredentials}${value.slice(at + 1)}`;
    try {
      if (isCompletePostgresUrl(new URL(candidate))) return candidate;
    } catch {
      // This @ was not followed by a valid host; try the previous boundary.
    }
  }
  return null;
}

function hasPostgresTls(url: string) {
  const mode = new URL(url).searchParams.get("sslmode")?.toLowerCase();
  return mode === "require" || mode === "verify-ca" || mode === "verify-full";
}

/**
 * Mirrors the connection-string handling of the core API so both services accept
 * the same DATABASE_URL: tolerant credential encoding, mandatory TLS in production,
 * and libpq semantics for sslmode=require.
 */
export function resolvePostgresConnection(connectionString: string, nodeEnv: string | undefined) {
  const normalized = normalizePostgresUrl(connectionString);
  if (!normalized) throw new Error("DATABASE_URL must contain a valid PostgreSQL URL with a host and database name.");
  if (nodeEnv === "production" && !hasPostgresTls(normalized)) {
    throw new Error("DATABASE_URL must enable PostgreSQL TLS with sslmode=require, verify-ca, or verify-full in production.");
  }
  const parsed = new URL(normalized);
  if (parsed.searchParams.get("sslmode")?.toLowerCase() === "require") {
    parsed.searchParams.set("uselibpqcompat", "true");
    return serializePostgresUrl(parsed);
  }
  return normalized;
}
