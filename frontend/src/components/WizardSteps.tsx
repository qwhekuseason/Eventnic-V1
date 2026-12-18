const STEPS = ['Event details', 'Tickets', 'Schedule', 'Review'];

/** Progress through the create-event wizard. `current` is 0-based. */
export default function WizardSteps({ current }: { current: number }) {
  return (
    <nav aria-label="Create event progress" className="mb-xl md:mb-xxl max-w-3xl mx-auto">
      {/* Phones: a label and a bar */}
      <div className="sm:hidden">
        <p className="text-[13px] text-on-surface-variant">Step {current + 1} of {STEPS.length}</p>
        <p className="font-semibold text-on-surface">{STEPS[current]}</p>
        <div className="mt-2 grid grid-cols-4 gap-1.5" aria-hidden>
          {STEPS.map((s, i) => (
            <span key={s} className={`h-1.5 rounded-full ${i < current ? 'bg-teal' : i === current ? 'bg-primary' : 'bg-surface-container-high'}`} />
          ))}
        </div>
      </div>

      {/* Wider screens: one pill per step */}
      <ol className="hidden sm:grid grid-cols-4 gap-2">
        {STEPS.map((label, i) => {
          const done = i < current;
          const here = i === current;
          return (
            <li
              key={label}
              aria-current={here ? 'step' : undefined}
              className={`flex items-center gap-2 h-12 pl-1.5 pr-3 rounded-full border text-[14px] font-semibold ${
                here ? 'bg-night text-white border-night' : done ? 'bg-surface border-outline-variant text-on-surface' : 'bg-transparent border-outline-variant text-on-surface-variant'
              }`}
            >
              <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 font-display text-[14px] ${
                here ? 'bg-sun text-[#2b2100]' : done ? 'block-teal' : 'bg-surface-container-high text-on-surface-variant'
              }`}>
                {done ? <span className="material-symbols-outlined !text-[18px]">check</span> : i + 1}
              </span>
              <span className="truncate">{label}</span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
