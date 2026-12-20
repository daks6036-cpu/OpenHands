import { beforeEach, describe, expect, it } from "vitest";
import {
  clearLocalVault,
  createAccount,
  createGuestSession,
  getAccount,
  getProviderKey,
  GUEST_SERVER_EMAIL,
  getSession,
  hasVault,
  isVaultUnlocked,
  listStoredProviders,
  lockVault,
  removeProviderKey,
  saveProviderKey,
  signOut,
  unlockVault,
} from "#/utils/local-vault";

describe("local key vault", () => {
  beforeEach(() => {
    clearLocalVault();
  });

  it("creates an account, a session and a sealed empty vault", async () => {
    const { account, session } = await createAccount({
      email: "Ada@Example.com",
      passphrase: "correct horse battery",
    });

    expect(account.email).toBe("ada@example.com");
    expect(session.email).toBe("ada@example.com");
    expect(getSession()?.email).toBe("ada@example.com");
    expect(getAccount()?.name).toBe("ada");
    expect(hasVault()).toBe(true);
    expect(isVaultUnlocked()).toBe(true);
    expect(listStoredProviders()).toEqual([]);
  });

  it("rejects a short passphrase and a malformed email", async () => {
    await expect(
      createAccount({ email: "not-an-email", passphrase: "long enough" }),
    ).rejects.toThrow("valid email");
    await expect(
      createAccount({ email: "a@b.co", passphrase: "short" }),
    ).rejects.toThrow("at least 8");
  });

  it("never stores a provider key as plain text", async () => {
    await createAccount({ email: "a@b.co", passphrase: "vault-passphrase" });
    await saveProviderKey("anthropic", "sk-ant-secret-value");

    const raw = window.localStorage.getItem("evercode.vault.v1") ?? "";
    expect(raw).not.toContain("sk-ant-secret-value");
    expect(raw).toContain("AES-GCM");

    lockVault();
    expect(isVaultUnlocked()).toBe(false);
    expect(getProviderKey("anthropic")).toBeNull();

    await unlockVault("vault-passphrase");
    expect(getProviderKey("anthropic")).toBe("sk-ant-secret-value");
  });

  it("refuses a wrong passphrase and keeps the vault sealed", async () => {
    await createAccount({ email: "a@b.co", passphrase: "right-passphrase" });
    lockVault();

    await expect(unlockVault("wrong-passphrase")).rejects.toThrow(
      "does not open this vault",
    );
    expect(isVaultUnlocked()).toBe(false);
  });

  it("removes a stored provider key", async () => {
    await createAccount({ email: "a@b.co", passphrase: "vault-passphrase" });
    await saveProviderKey("openai", "sk-one");
    await saveProviderKey("groq", "gsk-two");
    await removeProviderKey("openai");

    expect(listStoredProviders()).toEqual(["groq"]);
  });

  it("signs out, clears the session and drops unlocked keys", async () => {
    await createAccount({ email: "a@b.co", passphrase: "vault-passphrase" });
    signOut();

    expect(getSession()).toBeNull();
    expect(isVaultUnlocked()).toBe(false);
  });

  it("gives a guest a usable account and session", async () => {
    const session = await createGuestSession();
    expect(session.guest).toBe(true);
    expect(getSession()?.provider).toBe("guest");
    // A guest keeps a local mailbox on the device and a server mailbox for
    // the token, so both sides agree without the page choosing an email.
    expect(getSession()?.email).toBe(GUEST_SERVER_EMAIL);
    // A guest has a real account record too, so the server token matches it.
    expect(getAccount()?.provider).toBe("guest");
    expect(getAccount()?.provider).toBe("guest");
    expect(hasVault()).toBe(true);
  });

  it("keeps the guest account on a mailbox the server accepts", async () => {
    const session = await createGuestSession();
    // The page sends the server token with this email, so both sides must agree.
    expect(session.email).toBe(GUEST_SERVER_EMAIL);
    expect(session.email).not.toMatch(/\.local$/);
    expect(getSession()?.email).toBe(GUEST_SERVER_EMAIL);
    expect(getAccount()?.provider).toBe("guest");
    expect(getAccount()?.email).not.toBe(GUEST_SERVER_EMAIL);
    // The vault still opens with the guest passphrase, so a saved key survives.
    await saveProviderKey("openai", "sk-test-value");
    expect(getProviderKey("openai")).toBe("sk-test-value");
  });
});
