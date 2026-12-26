/**
 * A 3D cube of the four things the agent does, with two rings around it. The
 * cube turns with the page scroll (a scroll-driven animation) and also drifts
 * on its own. It is decoration, so it is hidden from assistive technology.
 */
const FACES = ["Plan", "Write", "Test", "Ship"] as const;

export function LandingCube() {
  return (
    <div
      aria-hidden="true"
      data-testid="landing-cube"
      className="ec-cube-scene pointer-events-none select-none"
    >
      <div className="ec-cube-turn">
        <div className="ec-cube-drift">
          <div className="ec-cube">
            {FACES.map((label, index) => (
              <div
                key={label}
                className={`ec-cube-face ec-cube-face-${index + 1}`}
              >
                <span className="ec-mono">{label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="ec-ring ec-ring-a" />
      <div className="ec-ring ec-ring-b" />
    </div>
  );
}
