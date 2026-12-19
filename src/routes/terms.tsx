import { Link } from "react-router";
import { ArrowLeft } from "lucide-react";
import { BrandMark } from "#/components/shared/brand/brand-mark";
import { BRAND } from "#/utils/brand";
import { CookieConsent } from "#/components/shared/cookie-consent";
import "#/styles/brand.css";

const SECTIONS = [
  {
    title: "The service",
    lines: [
      "smartoai.agents runs coding agents on the server that hosts this app. It is provided as it is, without a promise that a run will finish or be correct.",
      "You need to be 13 years old or older to create an account.",
      "No payment is taken in the app. You pay your model provider directly for the API keys you add.",
    ],
  },
  {
    title: "Your account",
    lines: [
      "Keep your passphrase and two-factor device safe. We cannot recover your passphrase.",
      "You are responsible for the keys you add and for the spending caps on your provider account.",
      "Do not share your account. Each account is for one person.",
    ],
  },
  {
    title: "Acceptable use",
    lines: [
      "Do not use the app to break the law, to attack another system, or to access data that is not yours.",
      "Do not upload malware, stolen keys or content that harms other people.",
      "Do not try to bypass the limits, read another account's data or overload the server.",
      "We can pause or remove an account that breaks these rules.",
    ],
  },
  {
    title: "Your work and code",
    lines: [
      "You keep your own code, skills and prompts. You give us only the access needed to run the tasks you start.",
      "Agent runs can change files in a repository you point them at. Review the changes before you push them.",
      "Open-source parts of this app keep their own license (MIT for the OpenHands foundation).",
    ],
  },
  {
    title: "Ending use",
    lines: [
      "You can sign out or delete your account at any time in Settings, Account.",
      "We may stop the service or change these terms. A change is shown by the date below.",
      `Questions: ${BRAND.supportEmail}.`,
    ],
  },
];

export default function TermsPage() {
  return (
    <main className="ec-surface ec-grain relative min-h-dvh overflow-hidden px-4 py-10 sm:px-10">
      <title>Terms of use · smartoai.agents</title>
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
          Terms of use
        </h1>
        <p className="ec-mono mt-3 text-[11px] uppercase tracking-[0.12em] text-[color:var(--ec-bone-faint)]">
          Last updated: 19 December 2026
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
          <Link to="/privacy" className="hover:text-[color:var(--ec-bone)]">
            Privacy policy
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
