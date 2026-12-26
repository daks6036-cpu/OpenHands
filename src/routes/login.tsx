import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Link, useNavigate } from "react-router";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  CircleAlert,
  KeyRound,
  Loader2,
  Plug,
  ShieldCheck,
} from "lucide-react";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { Mascot } from "#/components/shared/brand/mascot";
import { LandingCube } from "#/components/features/landing/landing-cube";
import { LandingTicker } from "#/components/features/landing/landing-ticker";
import { TiltCard } from "#/components/features/landing/tilt-card";
import { HeroConsole } from "#/components/features/landing/hero-console";
import { LandingFaq } from "#/components/features/landing/landing-faq";
import {
  CountUp,
  Magnetic,
  useActiveSection,
  Words,
} from "#/components/features/landing/landing-extras";
import { pointerOffset } from "#/components/features/landing/use-tilt";
import { CookieConsent } from "#/components/shared/cookie-consent";
import { useRefreshChatModel } from "#/hooks/use-refresh-chat-model";
import { BRAND, readEnv } from "#/utils/brand";
import {
  createAccount,
  createGuestSession,
  createProviderSession,
  GUEST_SERVER_EMAIL,
  createSession,
  getAccountToken,
  getSession,
  getAccount,
  hasPassphraseAccount,
  setAccountToken,
  unlockVault,
  type AuthProvider,
} from "#/utils/local-vault";
import {
  finishProviderSignIn,
  signInCallbackUrl,
  startProviderSignIn,
  takeSignInTicket,
  type SignInProvider,
  type SignInTicket,
} from "#/utils/oauth";
import {
  addProviderKey,
  getControlPlaneState,
  getSignInAvailability,
  guestAccount,
  loginAccount,
  registerAccount,
  uploadMcpFile,
  type ControlPlaneState,
} from "#/utils/control-plane";
import "#/styles/brand.css";

type Mode = "sign-up" | "sign-in";
type Step = "account" | "api-key" | "mcp";

function GoogleGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.7v3h3.9c2.3-2.1 3.5-5.2 3.5-8.9Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2a7 7 0 0 1-6.6-4.8H1.4v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.4 14.5a7.2 7.2 0 0 1 0-4.6V6.8H1.4a12 12 0 0 0 0 10.7l4-3Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.8c1.8 0 3.3.6 4.5 1.8l3.3-3.3A11.6 11.6 0 0 0 12 0 12 12 0 0 0 1.4 6.8l4 3.1A7 7 0 0 1 12 4.8Z"
      />
    </svg>
  );
}

function AppleGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        fill="currentColor"
        d="M16.7 12.7c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.6.9-.8 0-1.9-.9-3.1-.9-1.6 0-3.1.9-3.9 2.4-1.7 2.9-.4 7.2 1.2 9.5.8 1.1 1.7 2.4 3 2.4 1.2 0 1.6-.8 3.1-.8 1.4 0 1.8.8 3.1.8 1.3 0 2.1-1.2 2.9-2.3.9-1.3 1.3-2.6 1.3-2.7-.1 0-2.6-1-2.6-3.7ZM14.3 5.4c.7-.8 1.1-1.9 1-3-1 0-2.2.6-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.5Z"
      />
    </svg>
  );
}

function SetupNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-xs leading-relaxed text-[color:var(--ec-bone-faint)]">
      {children}
    </p>
  );
}

function StepDots({ step }: { step: Step }) {
  const steps: [Step, string][] = [
    ["account", "Account"],
    ["api-key", "API key"],
    ["mcp", "MCP"],
  ];
  return (
    <div className="ec-tabs-scroll ec-mono mb-7 flex max-w-full items-center gap-2 whitespace-nowrap pb-1 text-[10.5px] uppercase tracking-[0.12em]">
      {steps.map(([value, label], index) => {
        const active = value === step;
        const past =
          (step === "api-key" && value === "account") ||
          (step === "mcp" && value !== "mcp");
        return (
          <span key={value} className="flex items-center gap-2">
            {index > 0 ? (
              <span
                className={`ec-step-line ${past || active ? "ec-step-line-on" : ""}`}
              />
            ) : null}
            <span
              className={`flex items-center gap-1.5 ${
                active
                  ? "text-[color:var(--ec-acid)]"
                  : past
                    ? "text-[color:var(--ec-bone-dim)]"
                    : "text-[color:var(--ec-bone-faint)]"
              }`}
            >
              <span
                className={`ec-step-dot ${active ? "ec-step-dot-on" : past ? "ec-step-dot-done" : ""}`}
              >
                {index + 1}
              </span>
              {label}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/**
 * The real app landing page. It opens with a short pitch, three links into the
 * product, a one-tap guest entry, and an account form for people who want an
 * account with a passphrase and their own model keys.
 *
 * The account form is the same three steps as before: account, model key,
 * optional connectors. Nothing in this page is a mock: the guest and account
 * entries call the control plane, and every request is checked there.
 */
export default function LoginPage() {
  const navigate = useNavigate();
  const refreshChatModel = useRefreshChatModel();
  const [mode, setMode] = useState<Mode>("sign-up");
  const [step, setStep] = useState<Step>("account");
  const [email, setEmail] = useState(() => getAccount()?.email ?? "");
  const [name, setName] = useState(getAccount()?.name ?? "");
  const [passphrase, setPassphrase] = useState("");
  const [ageOk, setAgeOk] = useState(false);
  const [totp, setTotp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [oauthSetup, setOauthSetup] = useState<SignInProvider | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  // A Google or Apple sign-in that still needs a passphrase or a code.
  const [unfinished, setUnfinished] = useState<{
    ticket: SignInTicket;
    needs: "passphrase" | "totp";
    message: string;
  } | null>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstileBox = useRef<HTMLDivElement | null>(null);
  const turnstileSiteKey = useMemo(() => {
    const env = import.meta.env as unknown as Record<
      string,
      string | undefined
    >;
    return readEnv(env.VITE_TURNSTILE_SITE_KEY);
  }, []);

  useEffect(() => {
    if (!turnstileSiteKey || step !== "account") return;
    let cancelled = false;
    const render = () => {
      const box = turnstileBox.current;
      const api = (
        window as unknown as {
          turnstile?: {
            render: (
              el: HTMLElement,
              options: Record<string, unknown>,
            ) => string;
          };
        }
      ).turnstile;
      if (cancelled || !box || !api || box.dataset.rendered === "1") return;
      box.dataset.rendered = "1";
      api.render(box, {
        sitekey: turnstileSiteKey,
        callback: (token: string) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(""),
        "error-callback": () => setTurnstileToken(""),
      });
    };
    const existing = document.querySelector<HTMLScriptElement>(
      "script[data-turnstile]",
    );
    if (existing) {
      render();
      existing.addEventListener("load", render, { once: true });
      return () => {
        cancelled = true;
      };
    }
    const script = document.createElement("script");
    script.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.dataset.turnstile = "1";
    script.addEventListener("load", render, { once: true });
    document.head.appendChild(script);
    return () => {
      cancelled = true;
    };
  }, [step, turnstileSiteKey]);

  // Step 2: API key
  const [server, setServer] = useState<ControlPlaneState | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [provider, setProvider] = useState("openai");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyNote, setKeyNote] = useState<string | null>(null);
  const [keyNoteOk, setKeyNoteOk] = useState(true);

  // Step 3: MCP (optional)
  const [mcpBusy, setMcpBusy] = useState<string | null>(null);
  const [mcpNote, setMcpNote] = useState<string | null>(null);
  const [customName, setCustomName] = useState("");
  const [customCommand, setCustomCommand] = useState("");
  const [customArgs, setCustomArgs] = useState("");
  const [customUrl, setCustomUrl] = useState("");

  const returning = useMemo(() => hasPassphraseAccount(), []);

  const loadServer = async () => {
    try {
      const next = await getControlPlaneState();
      setServer(next);
      setServerError(null);
      setProvider((current) =>
        next.providerCatalog.some((entry) => entry.id === current)
          ? current
          : (next.providerCatalog[0]?.id ?? current),
      );
    } catch (cause) {
      setServerError(
        cause instanceof Error ? cause.message : "Could not reach the server.",
      );
    }
  };

  useEffect(() => {
    if (step === "api-key" || step === "mcp") void loadServer();
  }, [step]);

  const finishSignIn = async (ticket: SignInTicket) => {
    setError(null);
    setBusy(true);
    try {
      const result = await finishProviderSignIn(ticket, {
        passphrase: passphrase || undefined,
        totp: totp.trim() || undefined,
      });
      if ("needs" in result) {
        // Asked for the same thing again: the last answer was wrong.
        if (unfinished?.needs === result.needs) {
          setError(
            result.needs === "totp"
              ? "That code is not valid. Try the next one."
              : "That passphrase is wrong.",
          );
        }
        setUnfinished({ ticket, ...result });
        return;
      }
      setAccountToken(result.token);
      createProviderSession({
        email: result.account.email,
        name: result.account.name,
        provider: result.account.provider as AuthProvider,
        createdAt: result.account.createdAt ?? new Date().toISOString(),
      });
      setUnfinished(null);
      setPassphrase("");
      setTotp("");
      setStep("api-key");
    } catch (cause) {
      setUnfinished(null);
      setProviderError(
        cause instanceof Error ? cause.message : "The sign-in failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const ticket = takeSignInTicket();
    if (!ticket) return;
    document.getElementById("accounts")?.scrollIntoView({ block: "start" });
    void finishSignIn(ticket);
  }, []);

  const handleProvider = async (id: SignInProvider) => {
    setProviderError(null);
    try {
      const available = await getSignInAvailability();
      if (available[id]) await startProviderSignIn(id);
      else setOauthSetup(id);
    } catch (cause) {
      setProviderError(
        cause instanceof Error ? cause.message : "The sign-in failed.",
      );
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const cleanEmail = email.trim().toLowerCase();
    const signingIn = mode === "sign-in" || returning;
    if (!cleanEmail) {
      setError(
        "Enter your email to continue. The email field cannot be empty.",
      );
      return;
    }
    // Guests never type an email: the account and its vault are made here.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError("Enter a valid email address, for example you@company.com.");
      return;
    }
    if (!signingIn && !ageOk) {
      setError("Confirm that you are 13 or older to create an account.");
      return;
    }
    setBusy(true);
    try {
      if (signingIn) {
        const localAccount = getAccount();
        let serverAccount = {
          email: cleanEmail,
          name: localAccount?.name ?? cleanEmail.split("@")[0],
          provider: localAccount?.provider ?? "email",
          createdAt: localAccount?.createdAt ?? new Date().toISOString(),
        };
        let token = "";
        try {
          const result = await loginAccount({
            email: cleanEmail,
            passphrase,
            totp: totp.trim() || undefined,
            turnstileToken: turnstileToken || undefined,
          });
          token = result.token;
          serverAccount = {
            email: result.account.email,
            name: result.account.name || serverAccount.name,
            provider:
              (result.account.provider as typeof serverAccount.provider) ||
              "email",
            createdAt: result.account.createdAt ?? serverAccount.createdAt,
          };
        } catch (cause) {
          // A vault made before server accounts existed: register it now with
          // the passphrase that just opened it. A wrong passphrase still fails.
          void cause;
          if (localAccount?.email !== cleanEmail) throw cause;
          try {
            await unlockVault(passphrase);
          } catch {
            throw cause;
          }
          const created = await registerAccount({
            email: cleanEmail,
            name: localAccount.name,
            passphrase,
            provider: localAccount.provider,
            ageConfirmed: true,
            turnstileToken: turnstileToken || undefined,
          });
          token = created.token;
          serverAccount = {
            email: created.account.email,
            name: created.account.name || localAccount.name,
            provider:
              (created.account.provider as typeof serverAccount.provider) ||
              "email",
            createdAt: created.account.createdAt ?? localAccount.createdAt,
          };
        }
        // Open this browser's vault for this account, or make a fresh one for
        // a sign-in on a new device. The server token is the real session.
        try {
          await unlockVault(passphrase);
        } catch {
          await createAccount({
            email: cleanEmail,
            name: serverAccount.name,
            passphrase,
            provider: serverAccount.provider,
          });
        }
        setAccountToken(token);
        createSession(serverAccount);
        setPassphrase("");
        setStep("api-key");
        return;
      }
      await createAccount({ email: cleanEmail, name, passphrase });
      try {
        const created = await registerAccount({
          email: cleanEmail,
          name,
          passphrase,
          provider: "email",
          ageConfirmed: true,
          turnstileToken: turnstileToken || undefined,
        });
        setAccountToken(created.token);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "";
        if (!/already exists/i.test(message)) throw cause;
        const signedIn = await loginAccount({
          email: cleanEmail,
          passphrase,
          totp: totp.trim() || undefined,
          turnstileToken: turnstileToken || undefined,
        });
        setAccountToken(signedIn.token);
      }
      setPassphrase("");
      setStep("api-key");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not open the vault.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleGuest = async () => {
    setError(null);
    try {
      const result = await guestAccount(turnstileToken || undefined);
      // The server token and the local account must describe the same email,
      // so the page uses the mailbox the server accepts for a guest.
      const session = await createGuestSession();
      setAccountToken(result.token);
      if (session.email !== GUEST_SERVER_EMAIL) {
        throw new Error(
          "The guest account and the server disagree about the email. Try again.",
        );
      }
      navigate("/conversations", { replace: true });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not start a guest session.",
      );
    }
  };

  const catalog = server?.providerCatalog ?? [];
  const selected = catalog.find((entry) => entry.id === provider);

  const saveKeyAndContinue = async () => {
    setKeyBusy(true);
    setKeyNote(null);
    try {
      const result = await addProviderKey({
        provider,
        apiKey,
        model: model || undefined,
        baseUrl: baseUrl || undefined,
      });
      if (result.applied) await refreshChatModel();
      setKeyNote(result.health.detail);
      setKeyNoteOk(result.health.ok);
      setApiKey("");
      setModel("");
      setBaseUrl("");
      setServer(null);
      setStep("mcp");
    } catch (cause) {
      setKeyNote(
        cause instanceof Error ? cause.message : "The key was not saved.",
      );
      setKeyNoteOk(false);
    } finally {
      setKeyBusy(false);
    }
  };

  const installAgent = async (key: string, config: Record<string, unknown>) => {
    setMcpBusy(key);
    setMcpNote(null);
    try {
      const response = await uploadMcpFile({ [key]: config });
      const result = response.installed[0];
      setMcpNote(
        result?.ok
          ? result.working
            ? `${key} installed and answered with ${result.tools?.length ?? 0} tool(s).`
            : `${key} was saved, but the handshake failed: ${result.error ?? "no answer"}.`
          : `${key} was not installed: ${result?.error ?? "unknown error"}.`,
      );
      await loadServer();
    } catch (cause) {
      setMcpNote(
        cause instanceof Error
          ? cause.message
          : "The connector was not installed.",
      );
    } finally {
      setMcpBusy(null);
    }
  };

  const installCustom = async () => {
    const cleanName =
      customName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "_") || "custom_mcp";
    if (!customCommand.trim() && !customUrl.trim()) {
      setMcpNote("Write a command or a URL first.");
      return;
    }
    let config: Record<string, unknown>;
    if (customUrl.trim()) {
      if (!/^https?:\/\//i.test(customUrl.trim())) {
        setMcpNote("A URL must start with http:// or https://.");
        return;
      }
      config = { transport: "http", url: customUrl.trim() };
    } else {
      const args = customArgs.trim() ? customArgs.trim().split(/\s+/) : [];
      config = {
        transport: "stdio",
        command: customCommand.trim(),
        ...(args.length ? { args } : {}),
      };
    }
    await installAgent(cleanName, config);
    setCustomName("");
    setCustomCommand("");
    setCustomArgs("");
    setCustomUrl("");
  };

  const finish = () => navigate("/conversations", { replace: true });
  const isSignIn = mode === "sign-in" || (returning && mode === "sign-up");

  const jumpToAccounts = () => {
    setMode("sign-up");
    setStep("account");
    document
      .getElementById("accounts")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const rootRef = useRef<HTMLDivElement>(null);
  const activeSection = useActiveSection(["how", "accounts"]);

  // The pointer nudges the aurora and the grid a little, for depth.
  const onRootPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const root = rootRef.current;
    if (!root || event.pointerType === "touch") return;
    const offset = pointerOffset(
      root.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    root.style.setProperty("--ec-px", offset.x.toFixed(3));
    root.style.setProperty("--ec-py", offset.y.toFixed(3));
  };

  const navClass = (id: string) =>
    `hover:text-[color:var(--ec-bone)] ${
      activeSection === id ? "text-[color:var(--ec-acid)]" : ""
    }`;

  return (
    <div
      ref={rootRef}
      onPointerMove={onRootPointerMove}
      className="ec-surface ec-grain relative flex min-h-dvh flex-col overflow-hidden"
    >
      <title>smartoai.agents · always-on agent team</title>
      <div className="ec-aurora-wrap" aria-hidden="true">
        <div className="ec-aurora" />
      </div>
      <div
        className="ec-grid pointer-events-none absolute inset-0"
        aria-hidden="true"
      />
      <div
        className="ec-orb ec-orb-1 pointer-events-none absolute -left-40 top-0 h-96 w-96 rounded-full"
        aria-hidden="true"
      />
      <div
        className="ec-orb ec-orb-2 pointer-events-none absolute bottom-0 right-0 h-80 w-80 rounded-full"
        aria-hidden="true"
      />
      <div className="ec-scroll-line pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px] bg-[color:var(--ec-acid)]/70" />

      <header className="relative z-20 mx-auto flex w-full max-w-6xl items-center gap-3 px-4 pt-5 sm:px-8">
        <Link to="/" className="flex items-center gap-2.5">
          <BrandMark size={30} />
          <span className="text-[15px] font-semibold tracking-tight">
            {BRAND.name}
          </span>
        </Link>
        <span className="ec-chip ec-chip-acid ml-1">
          <span className="ec-dot ec-dot-live" /> free to start
        </span>
        <nav
          aria-label="Page sections"
          className="ec-mono ml-auto hidden items-center gap-5 text-[11px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)] md:flex"
        >
          <a
            href="#how"
            className={navClass("how")}
            aria-current={activeSection === "how" ? "true" : undefined}
          >
            How it works
          </a>
          <a
            href="#accounts"
            className={navClass("accounts")}
            aria-current={activeSection === "accounts" ? "true" : undefined}
          >
            Accounts
          </a>
          <Link to="/privacy" className="hover:text-[color:var(--ec-bone)]">
            Privacy
          </Link>
          <Link to="/terms" className="hover:text-[color:var(--ec-bone)]">
            Terms
          </Link>
        </nav>
        <button
          type="button"
          onClick={jumpToAccounts}
          className="ec-button ec-button-primary ml-1 px-3.5 py-2 text-[12px]"
        >
          Get started
        </button>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 pt-10 sm:px-8 sm:pt-16">
        <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
          <div className="ec-stagger">
            <p className="ec-label ec-reveal">{BRAND.tagline}</p>
            <h1 className="ec-display ec-reveal ec-reveal-2 mt-4 text-[clamp(2.3rem,5.4vw,4.2rem)]">
              <Words text="Your repo keeps" base={0} />
              <br />
              <Words text="moving while" base={3} />
              <br />
              <span className="ec-gradient-text">
                <Words text="you sleep." base={5} />
              </span>
            </h1>
            <p className="ec-reveal ec-reveal-3 mt-6 max-w-lg text-[15px] leading-relaxed text-[color:var(--ec-bone-dim)]">
              {BRAND.name} is an always-on coding agent. Give it a repository
              and an outcome. It plans, writes, tests and reports, without
              asking you to click approve on every step. It runs on a schedule
              and keeps working after the tab closes.
            </p>

            <div className="ec-reveal ec-reveal-3 mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Magnetic>
                <button
                  type="button"
                  onClick={jumpToAccounts}
                  className="ec-button ec-button-primary ec-button-block sm:w-auto sm:px-6 sm:text-sm"
                >
                  Start with a passphrase
                  <ArrowRight className="size-4" />
                </button>
              </Magnetic>
              <Magnetic>
                <button
                  type="button"
                  onClick={() => void handleGuest()}
                  disabled={busy}
                  className="ec-button ec-button-block sm:w-auto sm:px-6 sm:text-sm"
                  data-testid="landing-guest"
                >
                  {busy ? "Working…" : "Try it as a guest"}
                </button>
              </Magnetic>
            </div>

            <p className="ec-reveal ec-reveal-4 mt-4 text-[12px] leading-relaxed text-[color:var(--ec-bone-faint)]">
              No card. No sign-in wall. A guest gets a real account and a real
              key vault on this server, so you can try a run before you decide.
            </p>

            <dl className="ec-reveal ec-reveal-4 mt-9 grid gap-px overflow-hidden rounded-xl border border-[color:var(--ec-line)] bg-[color:var(--ec-line)]">
              {[
                {
                  title: "always on",
                  body: "Pick a repo and a task. It keeps working after the tab closes.",
                },
                {
                  title: "acts first",
                  body: "It writes and tests, then reports what changed. No approval dialog per file.",
                },
                {
                  title: "any app",
                  body: "Drops into the tools you already use, through MCP.",
                },
              ].map((point, index) => (
                <div
                  key={point.title}
                  className="ec-proof-row flex items-start gap-4 bg-[color:var(--ec-ink-2)] px-4 py-4"
                  style={{ animationDelay: `${300 + index * 110}ms` }}
                >
                  <span className="ec-mono mt-0.5 text-[11px] text-[color:var(--ec-bone-faint)]">
                    0{index + 1}
                  </span>
                  <div>
                    <dt className="text-sm font-semibold text-[color:var(--ec-bone)]">
                      {point.title}
                    </dt>
                    <dd className="mt-1 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                      {point.body}
                    </dd>
                  </div>
                </div>
              ))}
            </dl>

            <div className="ec-reveal ec-reveal-4 mt-8 flex items-start gap-3 rounded-xl border border-[color:var(--ec-line)] bg-black/25 px-4 py-3">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[color:var(--ec-acid)]" />
              <p className="text-[12.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                <span className="text-[color:var(--ec-bone)]">
                  Your keys stay sealed.
                </span>{" "}
                Provider keys are encrypted with AES-256-GCM, one vault per
                account, and the passphrase stays in your browser.
              </p>
            </div>
          </div>

          <div id="accounts" className="scroll-mt-24">
            <div className="ec-pop mx-auto w-full max-w-[430px] rounded-2xl border border-[color:var(--ec-line)] bg-[color:var(--ec-panel)] p-5 shadow-2xl sm:p-6">
              <div className="mb-5 flex items-center gap-3">
                <Mascot size={56} simple />
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold">
                    {isSignIn ? "Welcome back" : "Open your account"}
                  </p>
                  <p className="text-[11.5px] leading-relaxed text-[color:var(--ec-bone-faint)]">
                    {isSignIn
                      ? "Use the passphrase you set. We cannot recover it."
                      : "Step 1 of 3. Then you add a model key, then optional tools."}
                  </p>
                </div>
              </div>

              <StepDots step={step} />

              {step === "account" && unfinished ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void finishSignIn(unfinished.ticket);
                  }}
                  className="flex flex-col gap-3"
                  data-testid="login-unfinished"
                >
                  <label className="flex flex-col gap-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                    {unfinished.message}
                    {unfinished.needs === "passphrase" ? (
                      <input
                        className="ec-input"
                        type="password"
                        required
                        value={passphrase}
                        onChange={(event) => setPassphrase(event.target.value)}
                        autoComplete="current-password"
                      />
                    ) : (
                      <input
                        className="ec-input"
                        required
                        value={totp}
                        onChange={(event) => setTotp(event.target.value)}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        placeholder="6-digit code"
                      />
                    )}
                  </label>
                  {error ? (
                    <p
                      role="alert"
                      className="rounded-lg border border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 px-3 py-2 text-xs text-[#ffb4ae]"
                    >
                      {error}
                    </p>
                  ) : null}
                  <button
                    type="submit"
                    disabled={busy}
                    className="ec-button ec-button-primary ec-button-block"
                  >
                    {busy ? "Working…" : "Continue"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUnfinished(null);
                      setError(null);
                    }}
                    className="ec-button ec-button-block"
                  >
                    Cancel
                  </button>
                </form>
              ) : null}

              {step === "account" && !unfinished ? (
                <>
                  <div className="flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleProvider("google")}
                      disabled={busy}
                      className="ec-button ec-button-block bg-[color:var(--ec-bone)] text-[color:var(--ec-ink)] hover:bg-white"
                      data-testid="login-google"
                    >
                      <GoogleGlyph />
                      Continue with Google
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleProvider("apple")}
                      disabled={busy}
                      className="ec-button ec-button-block bg-[color:var(--ec-ink-2)]"
                      data-testid="login-apple"
                    >
                      <AppleGlyph />
                      Continue with Apple
                    </button>
                    {providerError ? (
                      <p
                        role="alert"
                        className="rounded-lg border border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 px-3 py-2 text-xs text-[#ffb4ae]"
                      >
                        {providerError}
                      </p>
                    ) : null}
                    {oauthSetup ? (
                      <SetupNote>
                        {oauthSetup === "google" ? "Google" : "Apple"} sign-in
                        is not set up on this server yet. The email form below
                        works now. If you run this server, follow &ldquo;Google
                        and Apple sign-in&rdquo; in{" "}
                        <code className="ec-mono">docs/SELF_HOSTING.md</code>{" "}
                        and register this address:{" "}
                        <code className="ec-mono break-all text-[color:var(--ec-bone)]">
                          {signInCallbackUrl(oauthSetup)}
                        </code>
                      </SetupNote>
                    ) : null}
                    <p className="text-[11px] leading-relaxed text-[color:var(--ec-bone-faint)]">
                      Continue with Google or Apple only if you are 13 years old
                      or older.
                    </p>
                  </div>

                  <div className="my-5 flex items-center gap-3">
                    <span className="ec-hairline flex-1" />
                    <span className="ec-mono text-[10px] uppercase tracking-[0.16em] text-[color:var(--ec-bone-faint)]">
                      or with a passphrase
                    </span>
                    <span className="ec-hairline flex-1" />
                  </div>

                  <form onSubmit={handleSubmit} className="flex flex-col gap-3">
                    {!isSignIn ? (
                      <label className="flex flex-col gap-1.5">
                        <span className="ec-label">Name</span>
                        <input
                          className="ec-input"
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                          placeholder="Ada Lovelace"
                          autoComplete="name"
                          data-testid="login-name"
                        />
                      </label>
                    ) : null}
                    <label className="flex flex-col gap-1.5">
                      <span className="ec-label">
                        {isSignIn ? "Account email" : "Work email"}
                      </span>
                      <input
                        className="ec-input"
                        type="email"
                        required
                        value={email}
                        onChange={(event) => {
                          setEmail(event.target.value);
                          setError(null);
                        }}
                        placeholder="you@company.com"
                        autoComplete="email"
                        data-testid="login-email"
                      />
                      <span className="text-[11px] leading-relaxed text-[color:var(--ec-bone-faint)]">
                        We use this email as your account name. It is required.
                      </span>
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="ec-label">
                        {isSignIn
                          ? "Account passphrase"
                          : "Create an account passphrase"}
                      </span>
                      <input
                        className="ec-input"
                        type="password"
                        required
                        minLength={8}
                        value={passphrase}
                        onChange={(event) => setPassphrase(event.target.value)}
                        placeholder="At least 8 characters"
                        autoComplete={
                          isSignIn ? "current-password" : "new-password"
                        }
                      />
                    </label>
                    <p className="-mt-1 text-[11px] leading-relaxed text-[color:var(--ec-bone-faint)]">
                      The passphrase protects your account on this device. We
                      never store it and cannot recover it.
                    </p>
                    {isSignIn ? (
                      <label className="flex flex-col gap-1.5">
                        <span className="ec-label">
                          Two-factor code (if you turned it on)
                        </span>
                        <input
                          className="ec-input"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          value={totp}
                          onChange={(event) => setTotp(event.target.value)}
                          placeholder="6-digit code"
                          data-testid="login-totp"
                        />
                      </label>
                    ) : (
                      <label className="flex items-start gap-2 text-[11px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                        <input
                          type="checkbox"
                          required
                          checked={ageOk}
                          onChange={(event) => {
                            setAgeOk(event.target.checked);
                            setError(null);
                          }}
                          className="mt-0.5"
                          data-testid="login-age"
                        />
                        I confirm that I am 13 years old or older.
                      </label>
                    )}

                    {turnstileSiteKey ? (
                      <div
                        ref={turnstileBox}
                        data-testid="login-turnstile"
                        className="min-h-[65px]"
                      />
                    ) : null}

                    {error ? (
                      <p
                        role="alert"
                        className="rounded-lg border border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 px-3 py-2 text-xs text-[#ffb4ae]"
                      >
                        {error}
                      </p>
                    ) : null}

                    <button
                      type="submit"
                      disabled={busy}
                      className="ec-button ec-button-primary ec-button-block ec-shine mt-1"
                      data-testid="login-submit"
                      aria-label={
                        isSignIn ? "Unlock and continue" : "Create account"
                      }
                    >
                      {busy
                        ? "Working…"
                        : isSignIn
                          ? "Unlock and continue"
                          : "Create account"}
                      <ArrowRight className="size-4" />
                    </button>
                  </form>

                  <div className="mt-4 flex items-center justify-between text-[12px]">
                    <button
                      type="button"
                      className="text-[color:var(--ec-bone-dim)] underline-offset-4 hover:text-[color:var(--ec-bone)] hover:underline"
                      onClick={() => {
                        setMode(isSignIn ? "sign-up" : "sign-in");
                        setError(null);
                      }}
                    >
                      {isSignIn
                        ? "Create a new account"
                        : "I already have an account"}
                    </button>
                    <button
                      type="button"
                      className="ec-mono text-[11px] text-[color:var(--ec-bone-faint)] hover:text-[color:var(--ec-bone)]"
                      onClick={() => void handleGuest()}
                      data-testid="login-guest"
                    >
                      Try as guest →
                    </button>
                  </div>
                </>
              ) : null}

              {step === "api-key" ? (
                <>
                  <p className="ec-label">Step 2 of 3 · API key</p>
                  <h2 className="mt-2 text-[22px] font-semibold tracking-tight">
                    Add your model key
                  </h2>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                    The agent needs a model. Pick a provider, paste its key, and
                    the server checks it before saving it sealed with
                    AES-256-GCM. You can add more later on the Providers page.
                  </p>

                  {serverError ? (
                    <p
                      role="alert"
                      className="mt-4 rounded-lg border border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 px-3 py-2 text-xs text-[#ffb4ae]"
                    >
                      {serverError}
                    </p>
                  ) : null}

                  {server && server.providers.length > 0 ? (
                    <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-xs text-[color:var(--ec-bone-dim)]">
                      <ShieldCheck className="size-3.5 text-[color:var(--ec-ok)]" />
                      <span className="flex-1">
                        {server.providers.length} key
                        {server.providers.length === 1 ? "" : "s"} already saved
                        on your account. Other accounts cannot see them.
                      </span>
                      <button
                        type="button"
                        onClick={() => setStep("mcp")}
                        className="ec-button h-8 px-2.5 text-[11px]"
                        data-testid="api-key-use-saved"
                      >
                        Use saved keys
                      </button>
                    </div>
                  ) : null}

                  {server ? (
                    <div className="mt-5 flex flex-col gap-3">
                      <label className="flex flex-col gap-1.5">
                        <span className="ec-label">
                          Provider ({catalog.length} choices)
                        </span>
                        <select
                          className="ec-input"
                          value={provider}
                          onChange={(event) => setProvider(event.target.value)}
                          data-testid="signup-provider"
                        >
                          {catalog.map((entry) => (
                            <option key={entry.id} value={entry.id}>
                              {entry.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="ec-label mr-1">
                          No key? Use a local server
                        </span>
                        {(
                          server.localProviders ??
                          catalog.filter((entry) => entry.local)
                        ).map((entry) => (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => {
                              setProvider(entry.id);
                              setBaseUrl("");
                            }}
                            data-testid={`signup-local-${entry.id}`}
                            className={`ec-chip ${provider === entry.id ? "ec-chip-acid" : ""}`}
                          >
                            {entry.label.replace(" (localhost)", "")}
                          </button>
                        ))}
                      </div>
                      <label className="flex flex-col gap-1.5">
                        <span className="ec-label">
                          {provider === "github"
                            ? "Personal access token"
                            : selected?.local
                              ? "API key (not needed for localhost)"
                              : "API key"}
                        </span>
                        <input
                          className="ec-input"
                          type="password"
                          autoComplete="off"
                          spellCheck={false}
                          value={apiKey}
                          onChange={(event) => setApiKey(event.target.value)}
                          placeholder={
                            provider === "github"
                              ? "ghp_… or github_pat_…"
                              : selected?.local
                                ? "Leave empty for a local server"
                                : "sk-…"
                          }
                          data-testid="signup-api-key"
                        />
                      </label>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="flex flex-col gap-1.5">
                          <span className="ec-label">Model (optional)</span>
                          <input
                            className="ec-input"
                            value={model}
                            onChange={(event) => setModel(event.target.value)}
                            placeholder={selected?.model || "provider default"}
                            spellCheck={false}
                          />
                        </label>
                        {provider === "custom" || selected?.local ? (
                          <label className="flex flex-col gap-1.5">
                            <span className="ec-label">
                              {selected?.local ? "Server URL" : "Base URL"}
                            </span>
                            <input
                              className="ec-input"
                              value={baseUrl}
                              onChange={(event) =>
                                setBaseUrl(event.target.value)
                              }
                              placeholder={
                                selected?.baseUrl || "https://your-host/v1"
                              }
                              spellCheck={false}
                              data-testid="signup-base-url"
                            />
                          </label>
                        ) : null}
                      </div>

                      {selected?.local ? (
                        <SetupNote>
                          No API key needed. Run Ollama, LM Studio or llama.cpp
                          on the machine that runs this server, then check it
                          here. A server on your own laptop needs a public
                          tunnel URL.
                        </SetupNote>
                      ) : null}

                      {keyNote ? (
                        <p
                          role="alert"
                          className={`ec-pop rounded-lg border px-3 py-2 text-xs ${
                            keyNoteOk
                              ? "border-[color:var(--ec-line)] bg-black/30 text-[color:var(--ec-bone-dim)]"
                              : "border-[color:var(--ec-bad)]/40 bg-[color:var(--ec-bad)]/10 text-[#ffb4ae]"
                          }`}
                          data-testid="signup-key-note"
                        >
                          {keyNote}
                        </p>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => void saveKeyAndContinue()}
                        disabled={
                          keyBusy ||
                          (apiKey.trim().length < 4 && !selected?.local)
                        }
                        className="ec-button ec-button-primary ec-button-block ec-shine mt-1"
                        data-testid="signup-save-key"
                      >
                        {keyBusy ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <KeyRound className="size-4" />
                        )}
                        {selected?.local
                          ? "Check and add local server"
                          : "Check, save and continue"}
                      </button>
                      <div className="flex items-center justify-between text-[12px]">
                        <button
                          type="button"
                          onClick={() => setStep("mcp")}
                          className="ec-mono text-[11px] text-[color:var(--ec-bone-faint)] hover:text-[color:var(--ec-bone)]"
                          data-testid="signup-skip-key"
                        >
                          I&apos;ll add a key later →
                        </button>
                        <Link
                          to="/providers"
                          className="text-[color:var(--ec-bone-dim)] underline-offset-4 hover:text-[color:var(--ec-bone)] hover:underline"
                        >
                          Why is a key needed?
                        </Link>
                      </div>
                    </div>
                  ) : !serverError ? (
                    <p className="mt-6 flex items-center gap-2 text-sm text-[color:var(--ec-bone-faint)]">
                      <Loader2 className="size-4 animate-spin" /> Reading
                      providers…
                    </p>
                  ) : null}
                </>
              ) : null}

              {step === "mcp" ? (
                <>
                  <p className="ec-label">Step 3 of 3 · Optional</p>
                  <h2 className="mt-2 text-[22px] font-semibold tracking-tight">
                    Add tools
                  </h2>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                    Optional. Tools give the agent more to work with: your apps,
                    or another coding agent such as Claude Code or Codex. Each
                    add runs a real handshake. You can skip now and do it later
                    on the MCP &amp; Skills page.
                  </p>

                  {keyNote ? (
                    <p
                      className={`mt-4 rounded-lg border px-3 py-2 text-[12px] ${
                        keyNoteOk
                          ? "border-[color:var(--ec-ok)]/30 bg-[color:var(--ec-ok)]/5 text-[color:var(--ec-bone-dim)]"
                          : "border-[color:var(--ec-warn)]/30 bg-[color:var(--ec-warn)]/5 text-[color:var(--ec-bone-dim)]"
                      }`}
                    >
                      {keyNoteOk ? (
                        <CheckCircle2 className="mr-1.5 inline size-3.5 text-[color:var(--ec-ok)]" />
                      ) : (
                        <CircleAlert className="mr-1.5 inline size-3.5 text-[color:var(--ec-warn)]" />
                      )}
                      {keyNote}
                    </p>
                  ) : null}

                  <div className="mt-5 flex flex-col gap-2">
                    {(server?.aiAgentConnectors ?? []).map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center gap-2 rounded-lg border border-[color:var(--ec-line)] bg-black/25 px-3 py-2"
                      >
                        <Bot className="size-3.5 shrink-0 text-[color:var(--ec-acid)]" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12.5px] font-medium">
                            {entry.label}
                          </p>
                          <p className="ec-mono truncate text-[10px] text-[color:var(--ec-bone-faint)]">
                            needs {entry.binary} on the server
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void installAgent(entry.key, entry.server)
                          }
                          disabled={mcpBusy !== null}
                          className="ec-button h-8 px-2.5 text-[11px]"
                          data-testid={`signup-mcp-${entry.id}`}
                        >
                          {mcpBusy === entry.key ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Plug className="size-3" />
                          )}
                          Add
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="mt-5 rounded-lg border border-[color:var(--ec-line)] bg-black/25 p-3">
                    <p className="ec-label">Custom connector</p>
                    <div className="mt-2 flex flex-col gap-2">
                      <input
                        className="ec-input h-9 text-[12.5px]"
                        value={customName}
                        onChange={(event) => setCustomName(event.target.value)}
                        placeholder="Name, for example github"
                        spellCheck={false}
                      />
                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          className="ec-input ec-mono h-9 text-[12px]"
                          value={customCommand}
                          onChange={(event) =>
                            setCustomCommand(event.target.value)
                          }
                          placeholder="Command: npx"
                          spellCheck={false}
                        />
                        <input
                          className="ec-input ec-mono h-9 text-[12px]"
                          value={customArgs}
                          onChange={(event) =>
                            setCustomArgs(event.target.value)
                          }
                          placeholder="Args: -y some-mcp"
                          spellCheck={false}
                        />
                      </div>
                      <input
                        className="ec-input ec-mono h-9 text-[12px]"
                        value={customUrl}
                        onChange={(event) => setCustomUrl(event.target.value)}
                        placeholder="…or a URL: https://host/mcp"
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        onClick={() => void installCustom()}
                        disabled={mcpBusy !== null}
                        className="ec-button h-8 self-start px-2.5 text-[11px]"
                        data-testid="signup-custom-mcp"
                      >
                        {mcpBusy &&
                        !server?.aiAgentConnectors?.some(
                          (item) => item.key === mcpBusy,
                        ) ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          <Plug className="size-3" />
                        )}
                        Add custom connector
                      </button>
                    </div>
                  </div>

                  {mcpNote ? (
                    <p
                      className="ec-pop mt-3 rounded-lg border border-[color:var(--ec-line)] bg-black/30 px-3 py-2 text-[12px] text-[color:var(--ec-bone-dim)]"
                      data-testid="signup-mcp-note"
                    >
                      {mcpNote}
                    </p>
                  ) : null}

                  <div className="mt-6 flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={finish}
                      className="ec-button ec-button-primary ec-button-block ec-shine"
                      data-testid="signup-finish"
                    >
                      Start using {BRAND.name}
                      <ArrowRight className="size-4" />
                    </button>
                    <p className="text-center text-[11px] text-[color:var(--ec-bone-faint)]">
                      More connectors, plugins and skills live on the combined{" "}
                      <span className="text-[color:var(--ec-bone-dim)]">
                        MCP &amp; Skills
                      </span>{" "}
                      page.
                    </p>
                  </div>
                </>
              ) : null}

              <Links />
            </div>
          </div>
        </div>

        <div className="mt-16 grid items-center gap-10 md:grid-cols-2 sm:mt-20">
          <div className="flex justify-center">
            <LandingCube />
          </div>
          <div className="flex justify-center md:justify-end">
            <HeroConsole />
          </div>
        </div>

        <LandingTicker />

        <dl
          className="ec-scroll-reveal mt-16 grid gap-px overflow-hidden rounded-2xl border border-[color:var(--ec-line)] bg-[color:var(--ec-line)] sm:grid-cols-3"
          data-testid="landing-stats"
        >
          {[
            {
              to: 4,
              suffix: "",
              label: "agents in every run",
              note: "planner, implementer, tester, reviewer",
            },
            {
              to: 0,
              suffix: "",
              label: "approval dialogs per file",
              note: "you review the report before any push",
            },
            {
              to: 256,
              suffix: "-bit",
              label: "key sealing",
              note: "AES-256-GCM, one vault per account",
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="bg-[color:var(--ec-ink-2)] px-6 py-6"
            >
              <dd className="ec-display text-[clamp(2rem,4vw,2.8rem)] text-[color:var(--ec-acid)]">
                <CountUp to={stat.to} suffix={stat.suffix} />
              </dd>
              <dt className="mt-2 text-[13px] text-[color:var(--ec-bone-dim)]">
                {stat.label}
              </dt>
              <p className="mt-2 text-[11.5px] text-[color:var(--ec-bone-faint)]">
                {stat.note}
              </p>
            </div>
          ))}
        </dl>

        <section
          id="how"
          className="scroll-mt-24 mt-20 border-t border-[color:var(--ec-line)] pt-12 sm:mt-28"
        >
          <p className="ec-label">How it works</p>
          <h2 className="ec-display mt-3 text-[clamp(1.7rem,3.4vw,2.6rem)]">
            One goal, a team that works through it
          </h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                title: "1. Point it at a repo",
                body: "A GitHub repo, or a folder you own. Pick a branch and the goal.",
              },
              {
                title: "2. It runs a team",
                body: "A planner, an implementer, a tester and a reviewer each get their own work. They run in parallel.",
              },
              {
                title: "3. You get a report",
                body: "A run log, a diff, the test output and what failed. You review before anything is pushed.",
              },
            ].map((card) => (
              <TiltCard
                key={card.title}
                className="ec-card ec-scroll-reveal p-5"
              >
                <p className="text-sm font-semibold text-[color:var(--ec-bone)]">
                  {card.title}
                </p>
                <p className="mt-2 text-[13px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                  {card.body}
                </p>
              </TiltCard>
            ))}
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              to="/conversations"
              className="ec-button"
              onClick={() => {
                if (!getSession() || !getAccountToken()) {
                  jumpToAccounts();
                  return;
                }
                navigate("/conversations", { replace: true });
              }}
            >
              Open the app
              <ArrowRight className="size-4" />
            </Link>
            <Link to="/system-check" className="ec-button">
              System check
            </Link>
            <Link to="/privacy" className="ec-button">
              Privacy
            </Link>
          </div>
        </section>

        <LandingFaq />
      </main>

      <footer className="relative z-10 mx-auto w-full max-w-6xl px-4 pb-8 sm:px-8">
        <div className="ec-mono flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          <span>Vault: AES-256-GCM · one vault per account</span>
          <span aria-hidden="true">/</span>
          <span>{BRAND.supportEmail}</span>
          <span aria-hidden="true">/</span>
          <Link to="/privacy" className="hover:text-[color:var(--ec-bone)]">
            Privacy
          </Link>
          <Link to="/terms" className="hover:text-[color:var(--ec-bone)]">
            Terms
          </Link>
        </div>
      </footer>

      <CookieConsent />
    </div>
  );
}

function Links() {
  return (
    <div className="ec-mono mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
      <Link to="/system-check" className="hover:text-[color:var(--ec-bone)]">
        System check
      </Link>
      <Link to="/integrations" className="hover:text-[color:var(--ec-bone)]">
        Integrations
      </Link>
      <Link to="/privacy" className="hover:text-[color:var(--ec-bone)]">
        Privacy
      </Link>
      <Link to="/terms" className="hover:text-[color:var(--ec-bone)]">
        Terms
      </Link>
      <span>{BRAND.supportEmail}</span>
    </div>
  );
}
