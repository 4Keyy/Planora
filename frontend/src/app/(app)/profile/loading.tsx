export default function ProfileLoading() {
  return (
    <div aria-busy="true" aria-label="Loading profile" className="skeleton-defer space-y-4 sm:space-y-6">
      <div className="rounded-xl border border-line bg-paper p-4 shadow-sm sm:p-6 lg:p-7">
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 sm:gap-x-5 sm:gap-y-4 lg:grid-cols-[auto_minmax(0,1fr)_auto]">
          <div className="skeleton h-16 w-16 rounded-xl sm:row-span-2 sm:h-24 sm:w-24" />
          <div className="space-y-2 sm:self-end">
            <div className="skeleton h-5 w-2/3 max-w-52 rounded sm:h-8" />
            <div className="skeleton h-3 w-4/5 max-w-44 rounded" />
          </div>
          <div className="skeleton col-span-2 h-4 w-4/5 max-w-48 rounded sm:col-span-1 sm:col-start-2 sm:row-start-2 sm:self-start" />
          <div className="col-span-2 grid gap-2 min-[380px]:grid-cols-2 lg:col-span-1 lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:w-72">
            <div className="skeleton h-11 rounded-lg" />
            <div className="skeleton h-11 rounded-lg" />
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:mt-6 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="space-y-3 bg-paper p-3 sm:p-4">
              <div className="skeleton h-3 w-3/4 max-w-28 rounded" />
              <div className="skeleton h-5 w-2/3 max-w-32 rounded xl:h-7" />
            </div>
          ))}
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[252px_minmax(0,1fr)] lg:gap-7">
        <div className="skeleton h-36 rounded-xl min-[440px]:h-20 lg:h-80" />
        <div className="space-y-4">
          <div className="skeleton h-5 w-28 rounded" />
          <div className="skeleton h-4 w-3/4 max-w-xs rounded" />
          <div className="skeleton h-72 rounded-xl" />
        </div>
      </div>
    </div>
  )
}
