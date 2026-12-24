import { Link } from "react-router";
import { ArrowLeft } from "lucide-react";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { BRAND } from "#/utils/brand";
import { CookieConsent } from "#/components/shared/cookie-consent";
import "#/styles/brand.css";

const SECTIONS = [
  {
    title: "What we store",
    lines: [
      "Your email, display name and the date you confirmed you are 13 or older.",
      "If you sign in with Google or Apple: the email and name they send us, and a one-way hash of your user ID there. They see that you sign in to this server. We get no access to your Google or Apple account.",
      "A one-way hash of your passphrase. We never store the passphrase itself and cannot recover it.",
      "The API keys you add, sealed with AES-256-GCM under a key that stays on the server.",
      "Your skills, imported repositories, run history and activity log.",
      "Two-factor status and the alert switches you choose in Settings.",
    ],
  },
  {
    title: "How it is used",
    lines: [
      "Only to run your account and the agent tasks you start. We do not sell your data or use it for ads.",
      "Your model keys go only to the provider you chose. Your saved keys are never put in prompts.",
      "Each account has its own vault and work folder. Other accounts cannot read it.",
    ],
  },
  {
    title: "Browsers and local storage",
    lines: [
      "Your account session token stays in this browser's local storage so you stay signed in.",
      "Telemetry is off until you agree to it. No third-party ad scripts are loaded.",
    ],
  },
  {
    title: "Keep or delete",
    lines: [
      "Sign in on this server keeps your data until you delete the account.",
      "Delete your account in Settings, Account. It removes your account, sessions, keys, skills, repositories and runs from this server.",
      "You can sign out at any time in Settings or the sidebar.",
    ],
  },
  {
    title: "Contact",
    lines: [
      `Questions about your data: ${BRAND.supportEmail}.`,
      "We may update this page. A change is shown by its date below.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main className="ec-surface ec-grain relative min-h-dvh overflow-hidden px-4 py-10 sm:px-10">
      <title>Privacy policy · smartoai.agents</title>
      <div
        className="ec-grid pointer-events-none absolute inset-0"
        aria-hidden="true"
      />
      <div className="relative z-10 mx-auto w-full max-w-2xl">
        <header className="flex items-center gap-3">
          <BrandMark size={30} />
          <span className="text-[15px] font-semibold">{BRAND.name}</span>
          <Link
            to="/login"
            className="ec-mono ml-auto flex items-center gap-1.5 text-[11px] text-[color:var(--ec-bone-dim)] hover:text-[color:var(--ec-bone)]"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Back to sign in
          </Link>
        </header>
        <p className="ec-label mt-10">Legal</p>
        <h1 className="ec-display mt-2 text-[clamp(2rem,4vw,3rem)]">
          Privacy policy
        </h1>
        <p className="ec-mono mt-3 text-[11px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          Last updated: 23 December 2026
        </p>
        <div className="mt-8 flex flex-col gap-7">
          {SECTIONS.map((section) => (
            <section key={section.title}>
              <h2 className="text-lg font-semibold">{section.title}</h2>
              <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-[13.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
                {section.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <footer className="ec-mono mt-12 flex flex-wrap gap-4 border-t border-[color:var(--ec-line)] pt-4 text-[10.5px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          <Link to="/terms" className="hover:text-[color:var(--ec-bone)]">
            Terms of use
          </Link>
          <Link to="/login" className="hover:text-[color:var(--ec-bone)]">
            Sign in
          </Link>
          <span>{BRAND.supportEmail}</span>
        </footer>
      </div>
      <CookieConsent />
    </main>
  );
}
