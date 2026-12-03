/** Placeholder rows while the first board loads, so Picks, Slips and Trends never look blank. */
export function BoardSkeleton({ label = 'Loading the board', rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div className="code-list code-skel" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, n) => (
        <article className="code-card" key={n} aria-hidden="true">
          <div className="code-card-main">
            <i className="code-skel-bar" />
            <div>
              <strong className="code-skel-bar code-skel-title" />
              <span className="code-skel-bar code-skel-line" />
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
