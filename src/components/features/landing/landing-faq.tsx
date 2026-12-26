const QUESTIONS = [
  {
    q: "Does it ask me to approve every step?",
    a: "No. It plans, writes, tests and reports without a dialog per file. You review the report before anything is pushed.",
  },
  {
    q: "Where does it run?",
    a: "On the server you run it on, around the clock. It keeps working after you close the tab, and it does not need Docker.",
  },
  {
    q: "Which model does it use?",
    a: "A free model that runs on the server, or a model key you add yourself under Providers.",
  },
  {
    q: "Are my keys safe?",
    a: "Provider keys are sealed with AES-256-GCM, one vault per account. Your passphrase stays in your browser.",
  },
];

/** Native disclosure widgets, so it works without JavaScript and for screen readers. */
export function LandingFaq() {
  return (
    <section
      aria-labelledby="faq-title"
      className="mx-auto mt-20 w-full max-w-3xl sm:mt-28"
      data-testid="landing-faq"
    >
      <p className="ec-label ec-scroll-reveal">Questions</p>
      <h2
        id="faq-title"
        className="ec-display ec-scroll-reveal mt-3 text-[clamp(1.6rem,3vw,2.2rem)]"
      >
        Before you start
      </h2>
      <div className="mt-8 flex flex-col gap-3">
        {QUESTIONS.map((item) => (
          <details key={item.q} className="ec-faq ec-scroll-reveal group">
            <summary className="ec-faq-summary flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-sm font-semibold text-[color:var(--ec-bone)]">
              {item.q}
              <span aria-hidden="true" className="ec-faq-plus">
                +
              </span>
            </summary>
            <p className="px-5 pb-5 text-[13.5px] leading-relaxed text-[color:var(--ec-bone-dim)]">
              {item.a}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}
