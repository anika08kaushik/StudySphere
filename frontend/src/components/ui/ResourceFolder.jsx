const FOLDER_PALETTE = [
  { surface: '#EDE5FA', tab: '#C6B3E5', accent: '#7255A5' },
  { surface: '#E5F2E8', tab: '#B9D9C0', accent: '#4C8060' },
  { surface: '#E5EFF9', tab: '#B8CFE8', accent: '#4D7295' },
  { surface: '#F9E7EF', tab: '#E8BFD0', accent: '#9B5B73' },
  { surface: '#FBF0D9', tab: '#E7D19B', accent: '#907440' },
]

export default function ResourceFolder({ folder, count, selected, index, onClick }) {
  const colors = FOLDER_PALETTE[index % FOLDER_PALETTE.length]

  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`Open ${folder.name} folder, ${count} ${count === 1 ? 'resource' : 'resources'}`}
      onClick={onClick}
      className={`group flex min-h-44 flex-col items-center justify-center rounded-2xl p-4 text-center transition-all duration-200 hover:-translate-y-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7A58C1] ${
        selected ? 'bg-white shadow-md ring-2 ring-[#9B7EDB]' : 'hover:bg-white/70'
      }`}
    >
      <span className="relative mb-2 block h-24 w-36" aria-hidden="true">
        <span
          className="absolute inset-x-2 top-6 h-16 rotate-[-7deg] rounded-xl shadow-sm transition-transform duration-300 group-hover:-rotate-3"
          style={{ backgroundColor: colors.tab }}
        />
        <span
          className="absolute inset-x-1 top-5 h-16 rotate-[4deg] rounded-xl shadow-sm transition-transform duration-300 group-hover:rotate-2"
          style={{ backgroundColor: colors.surface }}
        />
        <span
          className="absolute inset-x-0 top-6 h-16 rounded-xl border border-black/5 shadow-[0_8px_14px_rgba(73,58,99,.15)] transition-transform duration-300 group-hover:-translate-y-2"
          style={{ backgroundColor: colors.surface }}
        />
        <span
          className="absolute left-1 top-3 h-6 w-16 rounded-t-lg border border-b-0 border-black/5"
          style={{ backgroundColor: colors.tab }}
        />
        <span className="absolute right-4 top-10 rounded-full bg-white/75 px-2 py-1 text-[10px] font-extrabold text-[#493A63] shadow-sm">
          {count}
        </span>
      </span>
      <span className="max-w-full truncate text-sm font-bold text-[#493A63]" style={{ color: colors.accent }}>
        {folder.name}
      </span>
      <span className="mt-1 text-[11px] font-medium text-[#776B88]">
        {count} {count === 1 ? 'resource' : 'resources'}
      </span>
    </button>
  )
}
