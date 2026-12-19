import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Cookie } from "lucide-react";

const STORAGE_KEY = "smartoai.cookie-consent.v1";

type Choice = "accepted" | "declined";

/**
 * Cookie and storage notice. The app needs one storage entry to stay signed
 * in. Optional telemetry stays off until the user accepts it. The choice is
 * kept in local storage so the notice shows once per browser.
 */
export function CookieConsent() {
  const [ready, setReady] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === "accepted" || stored === "declined") setChoice(stored);
    } catch {
      // Storage is blocked. Show the notice with no saved choice.
    }
    setReady(true);
  }, []);

  const choose = (value: Choice) => {
    setChoice(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
  };

  if (!ready || choice) return null;

  return (
    <div
      role="dialog"
      aria-label="Cookie notice"
      data-testid="cookie-consent"
      className="fixed inset-x-3 bottom-3 z-[70] mx-auto flex max-w-2xl flex-col gap-3 rounded-xl border border-[color:var(--ec-line)] bg-[color:var(--ec-panel,#0d0d0f)] p-4 text-xs leading-relaxed text-[color:var(--ec-bone-dim)] shadow-2xl sm:flex-row sm:items-center"
    >
      <Cookie
        className="hidden size-5 shrink-0 text-[color:var(--ec-acid)] sm:block"
        aria-hidden="true"
      />
      <p className="min-w-0 flex-1">
        We use only the storage this app needs to keep you signed in. Optional
        telemetry stays off until you accept. Read the{" "}
        <Link
          to="/privacy"
          className="underline hover:text-[color:var(--ec-bone)]"
        >
          privacy policy
        </Link>{" "}
        and{" "}
        <Link
          to="/terms"
          className="underline hover:text-[color:var(--ec-bone)]"
        >
          terms of use
        </Link>
        .
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => choose("declined")}
          data-testid="cookie-decline"
          className="ec-button h-8 px-3 text-[11px]"
        >
          Decline optional
        </button>
        <button
          type="button"
          onClick={() => choose("accepted")}
          data-testid="cookie-accept"
          className="ec-button ec-button-primary h-8 px-3 text-[11px]"
        >
          Accept
        </button>
      </div>
    </div>
  );
}
