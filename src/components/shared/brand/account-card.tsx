import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { LogOut, ShieldCheck, Trash2 } from "lucide-react";
import {
  clearLocalVault,
  getAccount,
  setAccountToken,
  signOut,
} from "#/utils/local-vault";
import {
  deleteAccount,
  disableTwoFactor,
  enableTwoFactor,
  getAccountMe,
  getAlerts,
  logoutAccount,
  setAlerts,
  setupTwoFactor,
  type AlertSettings,
} from "#/utils/control-plane";

/**
 * Account and security panel. A user can sign out, turn on two-factor
 * sign-in, delete the account and all its data, and switch API key alerts on
 * or off. Every action calls the server and shows its real answer.
 */
export function AccountCard() {
  const navigate = useNavigate();
  const account = getAccount();
  const [totpOn, setTotpOn] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [alerts, setAlertState] = useState<AlertSettings>({
    keyLeakAlerts: true,
    keyLimitAlerts: true,
  });
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    let active = true;
    getAccountMe()
      .then((result) => {
        if (active) setTotpOn(result.account.totpEnabled === true);
      })
      .catch(() => undefined);
    getAlerts()
      .then((result) => {
        if (active) setAlertState(result.settings);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  if (!account) return null;
  // The server asks only these accounts for one.
  const hasPassphrase = account.provider === "email";

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setNote(null);
    try {
      setNote(await work());
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : "That action failed.");
    } finally {
      setBusy(false);
    }
  };

  const signOutNow = () =>
    void run(async () => {
      await logoutAccount().catch(() => undefined);
      signOut();
      navigate("/login", { replace: true });
      return "Signed out.";
    });

  const startTwoFactor = () =>
    void run(async () => {
      const result = await setupTwoFactor();
      setSecret(result.secret);
      setUri(result.otpauthUrl);
      return "Add this secret to your authenticator app, then enter its 6-digit code.";
    });

  const turnOnTwoFactor = () =>
    void run(async () => {
      await enableTwoFactor(code.trim());
      setTotpOn(true);
      setSecret(null);
      setUri(null);
      setCode("");
      return "Two-factor sign-in is on. Next sign-in asks for a code.";
    });

  const turnOffTwoFactor = () =>
    void run(async () => {
      await disableTwoFactor(code.trim());
      setTotpOn(false);
      setCode("");
      setNote("Two-factor sign-in is off.");
      return "Two-factor sign-in is off.";
    });

  const removeAccount = () =>
    void run(async () => {
      await deleteAccount({
        passphrase,
        totp: totpOn ? code.trim() : undefined,
      });
      signOut();
      setAccountToken("");
      clearLocalVault();
      navigate("/login", { replace: true });
      return "Account deleted.";
    });

  const toggleAlert = (key: keyof AlertSettings) =>
    void run(async () => {
      const next = { ...alerts, [key]: !alerts[key] };
      const result = await setAlerts(next);
      setAlertState(result.settings);
      return next[key] ? "Alert is on." : "Alert is off.";
    });

  return (
    <section
      data-testid="account-card"
      className="mb-6 rounded-xl border border-[color:var(--ec-line)] bg-[color:var(--ec-ink-2)] p-4 text-[color:var(--ec-bone)]"
    >
      <div className="flex flex-wrap items-center gap-3">
        <ShieldCheck
          className="size-4 text-[color:var(--ec-acid)]"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <p className="ec-label">Account</p>
          <p className="truncate text-sm font-semibold">{account.email}</p>
        </div>
        <button
          type="button"
          className="ec-button bg-[color:var(--ec-ink)]"
          data-testid="account-sign-out"
          disabled={busy}
          onClick={signOutNow}
        >
          <LogOut className="size-4" aria-hidden="true" />
          Sign out
        </button>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-[color:var(--ec-line)] p-3">
          <p className="text-sm font-semibold">Two-factor sign-in</p>
          <p className="mt-1 text-xs text-[color:var(--ec-bone-dim)]">
            {totpOn
              ? "On. Sign-in asks for a 6-digit code from your authenticator app."
              : "Off. Turn it on to add a 6-digit code at sign-in."}
          </p>
          {secret ? (
            <div className="mt-2 break-all rounded bg-[color:var(--ec-ink)] p-2 font-mono text-xs">
              <p>{secret}</p>
              {uri ? (
                <p className="mt-1 text-[color:var(--ec-bone-faint)]">{uri}</p>
              ) : null}
            </div>
          ) : null}
          {totpOn || secret ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                className="ec-input max-w-[140px]"
                inputMode="numeric"
                placeholder="6-digit code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                data-testid="account-totp-code"
              />
              <button
                type="button"
                className="ec-button bg-[color:var(--ec-acid)] text-[color:var(--ec-ink)]"
                disabled={busy}
                onClick={secret ? turnOnTwoFactor : turnOffTwoFactor}
                data-testid="account-totp-confirm"
              >
                {secret ? "Turn on" : "Turn off"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="ec-button mt-2 bg-[color:var(--ec-ink)]"
              disabled={busy}
              onClick={startTwoFactor}
              data-testid="account-totp-start"
            >
              Set up two-factor
            </button>
          )}
        </div>

        <div className="rounded-lg border border-[color:var(--ec-line)] p-3">
          <p className="text-sm font-semibold">API key alerts</p>
          <label className="mt-2 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={alerts.keyLeakAlerts}
              onChange={() => toggleAlert("keyLeakAlerts")}
              data-testid="alert-key-leak"
            />
            Warn when a saved key is found in plain text
          </label>
          <label className="mt-1 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={alerts.keyLimitAlerts}
              onChange={() => toggleAlert("keyLimitAlerts")}
              data-testid="alert-key-limit"
            />
            Warn when a provider rejects a key or its limit is used up
          </label>
          <button
            type="button"
            className="ec-button mt-3 bg-[color:var(--ec-ink)] text-[color:var(--ec-bad)]"
            disabled={busy}
            onClick={() => setConfirmDelete((value) => !value)}
            data-testid="account-delete-start"
          >
            <Trash2 className="size-4" aria-hidden="true" />
            Delete account
          </button>
          {confirmDelete ? (
            <div className="mt-2 flex flex-col gap-2">
              <p className="text-xs text-[color:var(--ec-bone-dim)]">
                This removes your keys, skills, repos and runs from this server.
                {hasPassphrase ? "Enter your passphrase to confirm." : null}
              </p>
              {hasPassphrase ? (
                <input
                  className="ec-input"
                  type="password"
                  placeholder="Passphrase"
                  value={passphrase}
                  onChange={(event) => setPassphrase(event.target.value)}
                  data-testid="account-delete-passphrase"
                />
              ) : null}
              {totpOn ? (
                <input
                  className="ec-input"
                  inputMode="numeric"
                  placeholder="6-digit code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              ) : null}
              <button
                type="button"
                className="ec-button bg-[color:var(--ec-bad)] text-white"
                disabled={busy}
                onClick={removeAccount}
                data-testid="account-delete-confirm"
              >
                Delete forever
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {note ? (
        <p
          className="mt-3 text-xs text-[color:var(--ec-bone-dim)]"
          role="status"
        >
          {note}
        </p>
      ) : null}
      <div className="ec-mono mt-4 flex flex-wrap gap-4 border-t border-[color:var(--ec-line)] pt-3 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
        <Link to="/privacy" className="hover:text-[color:var(--ec-bone)]">
          Privacy policy
        </Link>
        <Link to="/terms" className="hover:text-[color:var(--ec-bone)]">
          Terms of use
        </Link>
      </div>
    </section>
  );
}
