/**
 * The shared brand block: accent mark + wordmark, ONE recipe for every
 * screen's header (owner review: the library/app-header/title insets
 * drifted a few px between screens — editor vs library vs account —
 * because each header carried its own padding recipe). Screens compose
 * their own right-hand content; the brand side is this component plus
 * the `.app-header` bar geometry in app.css.
 */

export function BrandMark() {
  return (
    <div class="appbar-logo">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2.5c4.7 0 8 3 8 7.2 0 5.9-4.7 10.4-8 11.8-3.3-1.4-8-5.9-8-11.8 0-4.2 3.3-7.2 8-7.2z" />
      </svg>
      StringTab
    </div>
  );
}
