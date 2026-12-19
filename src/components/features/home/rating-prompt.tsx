import { useEffect, useState } from "react";
import { Loader2, Star, X } from "lucide-react";
import { submitRating } from "#/utils/control-plane";
import {
  markRated,
  recordAppVisit,
  shouldAskForRating,
  snoozeRating,
} from "#/utils/rating-prompt";
import { notifyRatingsUpdated } from "./rating-summary";
import "#/styles/brand.css";

const HOVER_WORDS = [
  "",
  "Not good",
  "Could be better",
  "Good",
  "Very good",
  "Excellent",
];

/**
 * A quick star prompt that shows after a few visits. It writes a real rating
 * to the server, which is what the landing page total counts.
 */
export function RatingPrompt() {
  const [open, setOpen] = useState(false);
  const [stars, setStars] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ average: number; count: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const visits = recordAppVisit();
    if (!shouldAskForRating(visits)) return;
    const timer = window.setTimeout(() => setOpen(true), 1200);
    return () => window.clearTimeout(timer);
  }, []);

  if (!open) return null;

  const close = () => {
    if (!done) snoozeRating();
    setOpen(false);
  };

  const submit = async () => {
    if (stars < 1) {
      setError("Tap a star first.");
      return;
    }
    setSending(true);
    setError(null);
    try {
      const summary = await submitRating({
        stars,
        comment: comment.trim() || undefined,
        name: name.trim() || undefined,
      });
      markRated();
      notifyRatingsUpdated();
      setDone({ average: summary.average, count: summary.count });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "The rating was not saved.",
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="ec-modal-backdrop fixed inset-x-0 bottom-5 z-[80] flex justify-center px-4"
      role="dialog"
      aria-modal="false"
      aria-label="Rate smartoai.agents"
      data-testid="rating-prompt"
    >
      <div className="ec-pop ec-panel ec-tick relative w-full max-w-md p-5 shadow-2xl shadow-black/60">
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="absolute right-3 top-3 rounded-md p-1 text-[color:var(--ec-bone-faint)] transition-colors hover:bg-white/5 hover:text-[color:var(--ec-bone)]"
        >
          <X className="size-4" />
        </button>

        {done ? (
          <div className="text-center" data-testid="rating-thanks">
            <p className="ec-display text-2xl text-[color:var(--ec-acid)]">
              Thank you.
            </p>
            <p className="mt-2 text-sm text-[color:var(--ec-bone-dim)]">
              Your star is counted. smartoai.agents now shows{" "}
              <span className="font-semibold text-[color:var(--ec-bone)]">
                {done.average.toFixed(1)} / 5
              </span>{" "}
              from {done.count} rating{done.count === 1 ? "" : "s"}.
            </p>
            <button
              type="button"
              onClick={close}
              className="ec-button ec-button-primary mt-4 h-9 px-4 text-xs"
            >
              Back to work
            </button>
          </div>
        ) : (
          <>
            <p className="ec-label">Quick · takes 5 seconds</p>
            <h3 className="mt-1.5 text-base font-semibold">
              How is smartoai.agents working for you?
            </h3>
            <p className="mt-1 text-[12.5px] text-[color:var(--ec-bone-dim)]">
              One tap. Your stars count on the live rating shown to everyone.
            </p>

            <div
              className="mt-4 flex items-center gap-1.5"
              onMouseLeave={() => setHover(0)}
            >
              {[1, 2, 3, 4, 5].map((value) => {
                const active = value <= (hover || stars);
                return (
                  <button
                    key={value}
                    type="button"
                    aria-label={`${value} star${value === 1 ? "" : "s"}`}
                    data-testid={`rating-star-${value}`}
                    onMouseEnter={() => setHover(value)}
                    onClick={() => {
                      setStars(value);
                      setError(null);
                    }}
                    className={`ec-star rounded-md p-1 ${active ? "ec-star-on" : ""}`}
                  >
                    <Star
                      className="size-7"
                      strokeWidth={1.6}
                      fill={active ? "currentColor" : "none"}
                    />
                  </button>
                );
              })}
              <span className="ec-mono ml-2 text-[11px] uppercase tracking-[0.1em] text-[color:var(--ec-bone-faint)]">
                {HOVER_WORDS[hover || stars] || "tap a star"}
              </span>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1.6fr]">
              <input
                className="ec-input h-9 text-[12.5px]"
                placeholder="Name (optional)"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={60}
              />
              <input
                className="ec-input h-9 text-[12.5px]"
                placeholder="One line of feedback (optional)"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                maxLength={280}
              />
            </div>

            {error ? (
              <p role="alert" className="mt-2 text-[12px] text-[#ffb4ae]">
                {error}
              </p>
            ) : null}

            <div className="mt-4 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={close}
                className="ec-mono text-[11px] uppercase tracking-[0.1em] text-[color:var(--ec-bone-faint)] hover:text-[color:var(--ec-bone)]"
              >
                Later
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={sending || stars < 1}
                className="ec-button ec-button-primary h-9 px-4 text-xs"
                data-testid="rating-submit"
              >
                {sending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Star className="size-3.5" />
                )}
                Send my rating
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
