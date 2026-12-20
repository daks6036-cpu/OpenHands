/**
 * Browser-side account and key vault.
 *
 * The passphrase never leaves the tab. It is stretched with PBKDF2 and used
 * to seal the provider keys with AES-GCM, so what sits in storage is an
 * encrypted blob, not plain text. Keys are only decrypted into memory while
 * the vault is unlocked, and `lockVault` drops them again.
 *
 * This is a local sandbox vault, not a substitute for a server secret store.
 * The account record only holds the display identity; it is not a security
 * boundary.
 */

const ACCOUNT_STORAGE_KEY = "evercode.account.v1";
const VAULT_STORAGE_KEY = "evercode.vault.v1";
const SESSION_STORAGE_KEY = "evercode.session.v1";
const REMEMBERED_ACCOUNT_KEY = "evercode.remembered.v1";
const ACCOUNT_TOKEN_KEY = "evercode.account-token.v1";
const DEVICE_KEY = "evercode.device.v1";

/** 30 days: long enough to feel like an app, short enough to re-check. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 210_000;

export type AuthProvider = "google" | "apple" | "email" | "guest";

export interface Account {
  email: string;
  name: string;
  provider: AuthProvider;
  createdAt: string;
}

export interface Session {
  email: string;
  name: string;
  provider: AuthProvider;
  issuedAt: string;
  expiresAt: string;
  guest?: boolean;
}

export interface SealedVault {
  version: 1;
  algorithm: "AES-GCM";
  salt: string;
  iv: string;
  data: string;
  updatedAt: string;
}

export type ProviderKeys = Record<string, string>;

let unlockedKeys: ProviderKeys | null = null;
let unlockedKey: CryptoKey | null = null;
let unlockedSalt: string | null = null;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return window.btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = window.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
): Promise<CryptoKey> {
  if (!window.crypto?.subtle) {
    throw new Error("This browser cannot encrypt keys. Use a modern browser.");
  }
  const material = await window.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function seal(
  keys: ProviderKeys,
  key: CryptoKey,
  salt: string,
): Promise<SealedVault> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    new TextEncoder().encode(JSON.stringify(keys)),
  );
  return {
    version: 1,
    algorithm: "AES-GCM",
    salt,
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(ciphertext)),
    updatedAt: new Date().toISOString(),
  };
}

function readJson<T>(store: Storage | null, key: string): T | null {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(store: Storage | null, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private mode: the caller still works for this session.
  }
}

export function getAccount(): Account | null {
  return readJson<Account>(storage(), ACCOUNT_STORAGE_KEY);
}

export function hasVault(): boolean {
  return readJson<SealedVault>(storage(), VAULT_STORAGE_KEY) !== null;
}

export function isVaultUnlocked(): boolean {
  return unlockedKeys !== null;
}

/** Names of the providers that have a sealed key, without revealing values. */
export function listStoredProviders(): string[] {
  if (unlockedKeys) return Object.keys(unlockedKeys).sort();
  return [];
}

export async function createAccount(input: {
  email: string;
  name?: string;
  passphrase: string;
  provider?: AuthProvider;
}): Promise<{ account: Account; session: Session }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }
  if (input.passphrase.length < 8) {
    throw new Error("Use at least 8 characters for the passphrase.");
  }
  const store = storage();
  const account: Account = {
    email,
    name: input.name?.trim() || email.split("@")[0],
    provider: input.provider ?? "email",
    createdAt: new Date().toISOString(),
  };
  const salt = bytesToBase64(window.crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(input.passphrase, base64ToBytes(salt));
  const vault = await seal({}, key, salt);

  writeJson(store, ACCOUNT_STORAGE_KEY, account);
  writeJson(store, VAULT_STORAGE_KEY, vault);
  writeJson(store, REMEMBERED_ACCOUNT_KEY, { email, name: account.name });

  unlockedKeys = {};
  unlockedKey = key;
  unlockedSalt = salt;

  const session = createSession(account);
  return { account, session };
}

export async function unlockVault(passphrase: string): Promise<ProviderKeys> {
  const store = storage();
  const vault = readJson<SealedVault>(store, VAULT_STORAGE_KEY);
  if (!vault) throw new Error("There is no key vault on this device yet.");
  const key = await deriveKey(passphrase, base64ToBytes(vault.salt));
  try {
    const plaintext = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(vault.iv) as BufferSource },
      key,
      base64ToBytes(vault.data) as BufferSource,
    );
    const keys = JSON.parse(
      new TextDecoder().decode(plaintext),
    ) as ProviderKeys;
    unlockedKeys = keys;
    unlockedKey = key;
    unlockedSalt = vault.salt;
    return keys;
  } catch {
    throw new Error("That passphrase does not open this vault.");
  }
}

export function lockVault(): void {
  unlockedKeys = null;
  unlockedKey = null;
  unlockedSalt = null;
}

export async function saveProviderKey(
  provider: string,
  value: string,
): Promise<void> {
  if (!unlockedKeys || !unlockedKey || !unlockedSalt) {
    throw new Error("Unlock the vault before you save a key.");
  }
  const next = { ...unlockedKeys, [provider]: value };
  const vault = await seal(next, unlockedKey, unlockedSalt);
  writeJson(storage(), VAULT_STORAGE_KEY, vault);
  unlockedKeys = next;
}

export async function removeProviderKey(provider: string): Promise<void> {
  if (!unlockedKeys || !unlockedKey || !unlockedSalt) {
    throw new Error("Unlock the vault before you change a key.");
  }
  const next = { ...unlockedKeys };
  delete next[provider];
  const vault = await seal(next, unlockedKey, unlockedSalt);
  writeJson(storage(), VAULT_STORAGE_KEY, vault);
  unlockedKeys = next;
}

export function getProviderKey(provider: string): string | null {
  return unlockedKeys?.[provider] ?? null;
}

export function createSession(account: Account): Session {
  const issuedAt = new Date();
  const session: Session = {
    email: account.email,
    name: account.name,
    provider: account.provider,
    issuedAt: issuedAt.toISOString(),
    expiresAt: new Date(issuedAt.getTime() + SESSION_TTL_MS).toISOString(),
    guest: account.provider === "guest",
  };
  writeJson(storage(), SESSION_STORAGE_KEY, session);
  return session;
}

/**
 * A guest account keeps the app usable without handing over an identity.
 *
 * The account record is created too, so the browser has a real account and
 * the control plane can match the page's account token to the same identity.
 */
export const GUEST_EMAIL = "guest@smartoai.local";

/**
 * The mailbox the server sees for a guest. The server rejects .local addresses,
 * and a guest should not need to pick an email, so the app owns this one.
 */
export const GUEST_SERVER_EMAIL = "guest@smartoai.app";

const GUEST_PASSPHRASE = "guest-local-vault";

export function createGuestAccount(): Account {
  return {
    email: GUEST_EMAIL,
    name: "Guest",
    provider: "guest",
    createdAt: new Date().toISOString(),
  };
}

export async function createGuestSession(): Promise<Session> {
  // A guest keeps a real account record and a sealed vault, not only a
  // session. That way the server token on the page matches the identity the
  // browser already knows, and the page can save keys for the guest too.
  const account = createGuestAccount();
  writeJson(storage(), ACCOUNT_STORAGE_KEY, account);
  const salt = bytesToBase64(window.crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(GUEST_PASSPHRASE, base64ToBytes(salt));
  writeJson(storage(), VAULT_STORAGE_KEY, await seal({}, key, salt));
  unlockedKeys = {};
  unlockedKey = key;
  unlockedSalt = salt;
  // The server does not accept an email ending in .local. Use a public mailbox
  // for that one account, so the token and the page agree.
  return createSession({ ...account, email: GUEST_SERVER_EMAIL });
}

export function getSession(): Session | null {
  const session = readJson<Session>(storage(), SESSION_STORAGE_KEY);
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    signOut();
    return null;
  }
  return session;
}

export function signOut(): void {
  lockVault();
  try {
    storage()?.removeItem(SESSION_STORAGE_KEY);
    storage()?.removeItem(ACCOUNT_TOKEN_KEY);
  } catch {
    // Nothing to clear.
  }
}

/**
 * Server-issued token for this account. Every control-plane call carries it,
 * so the server keeps each account's keys, skills, connectors and runs apart.
 */
export function getAccountToken(): string {
  try {
    return storage()?.getItem(ACCOUNT_TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setAccountToken(token: string): void {
  try {
    if (token) storage()?.setItem(ACCOUNT_TOKEN_KEY, token);
    else storage()?.removeItem(ACCOUNT_TOKEN_KEY);
  } catch {
    // Storage is blocked; the server call will report that.
  }
}

/** A stable key for this browser, used when an OAuth account is first made. */
export function getDeviceKey(): string {
  try {
    const existing = storage()?.getItem(DEVICE_KEY);
    if (existing && existing.length >= 8) return existing;
    const next =
      typeof window.crypto?.randomUUID === "function"
        ? window.crypto.randomUUID()
        : `device-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    storage()?.setItem(DEVICE_KEY, next);
    return next;
  } catch {
    return `device-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function getRememberedAccount(): { email: string; name: string } | null {
  return readJson<{ email: string; name: string }>(
    storage(),
    REMEMBERED_ACCOUNT_KEY,
  );
}

/** Only used by tests and the settings page to reset the sandbox. */
export function clearLocalVault(): void {
  const store = storage();
  lockVault();
  [
    ACCOUNT_STORAGE_KEY,
    VAULT_STORAGE_KEY,
    SESSION_STORAGE_KEY,
    REMEMBERED_ACCOUNT_KEY,
    ACCOUNT_TOKEN_KEY,
  ].forEach((key) => store?.removeItem(key));
}

declare global {
  interface Window {
    __EC_REMEMBERED_ACCOUNT__?: boolean;
  }
}
