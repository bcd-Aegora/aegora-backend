const DISCOVERY_TIMEOUT_MS = 5_000;

/** The fields of an OIDC discovery document this service reads. Unvalidated. */
export type OidcDiscoveryDocument = {
  jwks_uri?: unknown;
  userinfo_endpoint?: unknown;
};

/** Fetch `<issuer>/.well-known/openid-configuration`. Throws on any failure. */
export async function fetchOidcDiscovery(
  issuer: string,
): Promise<OidcDiscoveryDocument> {
  const discoveryUrl = new URL(
    '.well-known/openid-configuration',
    issuer.endsWith('/') ? issuer : `${issuer}/`,
  );
  const response = await fetch(discoveryUrl, {
    signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error('OIDC discovery failed');
  }
  const document: unknown = await response.json();
  if (typeof document !== 'object' || document === null) {
    throw new Error('OIDC discovery returned no document');
  }
  return document as OidcDiscoveryDocument;
}
