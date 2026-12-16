/** Placeholder shown while event data is still loading (instead of a premature "not found"). */
export default function PageSkeleton() {
  return (
    <main className="pt-[96px] pb-xxl min-h-[70vh]" aria-busy="true" aria-label="Loading">
      <div className="max-w-container-max mx-auto px-margin">
        <div className="skeleton aspect-[21/9] max-h-[420px] w-full !rounded-3xl" />
        <div className="grid lg:grid-cols-[1fr_380px] gap-xl mt-xl">
          <div className="space-y-3">
            <div className="skeleton h-4 w-40" />
            <div className="skeleton h-9 w-3/4" />
            <div className="skeleton h-4 w-1/2" />
            <div className="skeleton h-4 w-full mt-lg" />
            <div className="skeleton h-4 w-11/12" />
            <div className="skeleton h-4 w-4/5" />
          </div>
          <div className="skeleton h-64 !rounded-2xl" />
        </div>
      </div>
    </main>
  );
}
