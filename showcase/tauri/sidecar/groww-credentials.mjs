// Small adapter for the Groww API key and secret. Values are held only by the existing OS-protected secret store;
// status replies intentionally contain booleans only.
export const GROWW_KEY_CREDENTIALS = Object.freeze({ apiKey: 'groww-api-key', apiSecret: 'groww-api-secret' });

export function createGrowwCredentialStore(secrets) {
  if (!secrets || typeof secrets.get !== 'function' || typeof secrets.set !== 'function' || typeof secrets.delete !== 'function') {
    throw new Error('The protected credential store is unavailable.');
  }
  const keyFor = (field) => {
    const key = GROWW_KEY_CREDENTIALS[field];
    if (!key) throw new Error('Choose a Groww API key or API secret.');
    return key;
  };
  return {
    async save(field, value) {
      const key = keyFor(field);
      if (typeof value !== 'string' || !value.trim() || value.trim().length > 500) throw new Error('Enter a valid Groww credential (1–500 characters).');
      await secrets.set(key, value.trim());
      return { saved: true };
    },
    async remove(field) {
      await secrets.delete(keyFor(field));
      return { removed: true };
    },
    async read() {
      const [apiKey, apiSecret] = await Promise.all([secrets.get(GROWW_KEY_CREDENTIALS.apiKey), secrets.get(GROWW_KEY_CREDENTIALS.apiSecret)]);
      return { apiKey, apiSecret };
    },
    async status() {
      const { apiKey, apiSecret } = await this.read();
      return { hasApiKey: !!apiKey, hasApiSecret: !!apiSecret, hasApiCredentials: !!(apiKey && apiSecret) };
    },
    async removeAll() {
      await Promise.all(Object.values(GROWW_KEY_CREDENTIALS).map((key) => secrets.delete(key)));
      return { removed: true };
    },
  };
}
