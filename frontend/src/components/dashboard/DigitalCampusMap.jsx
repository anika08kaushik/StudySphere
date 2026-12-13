import { Link } from 'react-router-dom'

const LOCATIONS = [
  {
    id: 'library',
    name: 'Virtual Library',
    description: 'Choose a desk and begin a focused study session.',
    route: '/focus',
    icon: '📚',
    x: 190,
    y: 175,
    roof: '#A58AD8',
  },
  {
    id: 'study-hub',
    name: 'Study Hub',
    description: 'Meet classmates and collaborate in study groups.',
    route: '/groups',
    icon: '👥',
    x: 460,
    y: 130,
    roof: '#86BDA2',
  },
  {
    id: 'focus-centre',
    name: 'Focus Centre',
    description: 'Enter a shared focus room and study together.',
    route: '/focus',
    icon: '🎯',
    x: 840,
    y: 175,
    roof: '#9CC8DA',
  },
  {
    id: 'resource-centre',
    name: 'Resource Centre',
    description: 'Browse and share your group study resources.',
    route: '/resources',
    icon: '🗂️',
    x: 925,
    y: 370,
    roof: '#E7AFBE',
  },
  {
    id: 'student-lounge',
    name: 'Student Lounge',
    description: 'Chat with classmates in the shared study lounge.',
    route: '/chat',
    icon: '💬',
    x: 700,
    y: 535,
    roof: '#E5C47E',
  },
  {
    id: 'task-centre',
    name: 'Task Centre',
    description: 'Plan assignments and follow your task progress.',
    route: '/tasks',
    icon: '✅',
    x: 460,
    y: 520,
    roof: '#88B9B0',
  },
  {
    id: 'calendar-hall',
    name: 'Calendar Hall',
    description: 'Keep study sessions, deadlines, and events organized.',
    route: '/calendar',
    icon: '🗓️',
    x: 190,
    y: 430,
    roof: '#C99378',
  },
]

const TREES = [
  [88, 125, 0.9], [255, 104, 0.8], [320, 305, 0.75], [285, 555, 0.9],
  [405, 86, 0.75], [550, 108, 0.9], [625, 190, 0.75], [708, 108, 0.85],
  [1030, 115, 0.9], [1030, 278, 0.75], [900, 520, 0.85], [600, 555, 0.8],
  [330, 420, 0.75], [82, 550, 0.85], [860, 310, 0.7], [555, 400, 0.7],
]

function MapTree({ x, y, scale }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <ellipse cx="0" cy="21" rx="19" ry="5" fill="#627F5A" opacity=".18" />
      <rect x="-3" y="4" width="6" height="20" rx="2" fill="#9A7652" />
      <circle cx="-9" cy="1" r="12" fill="#93BD8E" />
      <circle cx="8" cy="-4" r="14" fill="#A8CD9C" />
      <circle cx="0" cy="-13" r="11" fill="#BBD9AA" />
      <circle cx="-4" cy="-16" r="3" fill="#D6E8C8" opacity=".8" />
    </g>
  )
}

function CampusBuilding({ roof }) {
  return (
    <svg
      aria-hidden="true"
      className="h-[30px] w-[38px] drop-shadow-[0_2px_1px_rgba(73,58,99,.18)] transition-transform duration-200 group-hover:scale-110 sm:h-[40px] sm:w-[52px]"
      viewBox="0 0 72 56"
    >
      <ellipse cx="36" cy="51" rx="29" ry="4" fill="#718568" opacity=".28" />
      <path d="M8 26 36 6l28 20-4 4L36 12 12 30z" fill={roof} stroke="#69577D" strokeWidth="2" strokeLinejoin="round" />
      <path d="M15 27h42v22H15z" fill="#FFF8E8" stroke="#806D82" strokeWidth="2" />
      <path d="M31 35h11v14H31z" fill="#B98A76" stroke="#806D82" strokeWidth="1.5" />
      <path d="M20 32h7v7h-7zM45 32h7v7h-7z" fill="#B9DDE2" stroke="#806D82" strokeWidth="1.5" />
      <path d="M23.5 32v7M20 35.5h7M48.5 32v7M45 35.5h7" stroke="#FFFDF5" strokeWidth="1" />
      <path d="M34 40h5" stroke="#E8D8B9" strokeWidth="1" />
    </svg>
  )
}

function FoldedCampusIllustration() {
  return (
    <svg
      aria-hidden="true"
      className="absolute inset-0 h-full w-full"
      viewBox="0 0 1100 650"
      preserveAspectRatio="none"
    >
      <defs>
        <filter id="folded-map-shadow" x="-10%" y="-10%" width="120%" height="130%">
          <feDropShadow dx="0" dy="10" stdDeviation="9" floodColor="#493A63" floodOpacity=".18" />
        </filter>
        <pattern id="map-paper-grain" width="34" height="34" patternUnits="userSpaceOnUse">
          <circle cx="7" cy="9" r="1" fill="#9A7652" opacity=".12" />
          <circle cx="25" cy="27" r=".8" fill="#9A7652" opacity=".1" />
          <path d="M2 29h5M20 5h4" stroke="#FFFFFF" strokeOpacity=".24" strokeWidth="1" />
        </pattern>
      </defs>

      <path
        d="M34 46 356 25l20 17 352-15 20 17 321 1v573l-317 10-23-15-350 19-20-17-325 7z"
        fill="#F2E5C5"
        stroke="#D3C39F"
        strokeWidth="5"
        filter="url(#folded-map-shadow)"
      />
      <path d="M42 54 358 34l11 12v560l-11 13-317 7z" fill="#F7EED9" />
      <path d="m369 46 359-15v575l-359 15z" fill="#F4E9D1" />
      <path d="m728 31 333 10v570l-333-5z" fill="#F7EED9" />

      <path
        d="M48 54 356 35v568l-308 7z M380 46l337-14v560l-337 14z M740 38l313 9v553l-313-5z"
        fill="url(#map-paper-grain)"
        opacity=".75"
      />

      <path
        d="M64 82c84-24 152 6 177 56 18 37-1 75-44 91-50 18-88 5-123 36-32 28-38 78-14 113 24 36 83 33 126 60 39 24 50 70 23 119-24 44-81 52-130 25z"
        fill="#D6E8CA"
      />
      <path
        d="M388 74c78-28 171-9 206 34 31 39 2 80-31 104-31 22-38 52-16 77 25 29 85 23 115 56 35 40 13 102-39 122-59 23-153-6-199 28-23 17-28 56-3 83l-33 2z"
        fill="#D7E9CC"
      />
      <path
        d="M752 70c71-31 159-17 211 9 44 22 68 67 52 104-16 37-67 45-86 78-24 41 8 77 47 102 37 25 54 67 30 107-20 33-74 47-128 36-44-9-81-36-129-25z"
        fill="#D1E5C7"
      />
      <path
        d="M66 484c33-23 76-20 101 4 22 21 24 54 4 75-26 27-74 29-112 12z"
        fill="#B7DFE6"
        stroke="#91C9D3"
        strokeWidth="4"
      />
      <path
        d="M912 76c39-20 83-16 108 7 22 21 21 51-3 68-28 19-77 19-111 2-31-16-28-57 6-77z"
        fill="#B7DFE6"
        stroke="#91C9D3"
        strokeWidth="4"
      />
      <path d="M76 519c27-11 57-9 75 4M928 104c26-10 54-7 73 4" fill="none" stroke="#F2FAFA" strokeWidth="4" strokeLinecap="round" />

      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path
          d="M58 327c105 8 150-87 247-121 78-27 129 1 187 74 52 65 124 76 211 49 91-28 126-112 199-128 64-14 120 18 174 59M58 327c101 29 158 54 224 127 61 67 112 103 184 76 77-28 120-76 191-68 75 8 130 74 233 40"
          stroke="#D6B66C"
          strokeWidth="57"
        />
        <path
          d="M58 327c105 8 150-87 247-121 78-27 129 1 187 74 52 65 124 76 211 49 91-28 126-112 199-128 64-14 120 18 174 59M58 327c101 29 158 54 224 127 61 67 112 103 184 76 77-28 120-76 191-68 75 8 130 74 233 40"
          stroke="#F8E8B4"
          strokeWidth="43"
        />
        <path
          d="M58 327c105 8 150-87 247-121 78-27 129 1 187 74 52 65 124 76 211 49 91-28 126-112 199-128 64-14 120 18 174 59M58 327c101 29 158 54 224 127 61 67 112 103 184 76 77-28 120-76 191-68 75 8 130 74 233 40"
          stroke="#FFF9E8"
          strokeWidth="3"
          strokeDasharray="4 20"
        />
        <path d="M368 72c-9 114 9 208 0 314-6 71-3 136 2 204" stroke="#D6B66C" strokeWidth="39" />
        <path d="M368 72c-9 114 9 208 0 314-6 71-3 136 2 204" stroke="#F8E8B4" strokeWidth="28" />
        <path d="M728 48c7 101-3 191 6 282 7 79-2 157-5 263" stroke="#D6B66C" strokeWidth="39" />
        <path d="M728 48c7 101-3 191 6 282 7 79-2 157-5 263" stroke="#F8E8B4" strokeWidth="28" />
      </g>

      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M375 42v568M735 35v573" stroke="#9F8B68" strokeOpacity=".15" strokeWidth="12" />
        <path d="M368 42v568M728 35v573" stroke="#FFFFFF" strokeOpacity=".62" strokeWidth="5" />
        <path d="M381 42v568M742 35v573" stroke="#BDAE8B" strokeOpacity=".5" strokeWidth="2" strokeDasharray="7 9" />
      </g>

      <path d="M458 335c34-31 91-31 124 0-19 38-95 50-124 0z" fill="#B5D9C1" stroke="#8DBA9A" strokeWidth="3" />
      <circle cx="520" cy="349" r="13" fill="#9EC9D3" stroke="#FFFFFF" strokeWidth="4" />
      <circle cx="520" cy="349" r="4" fill="#F8F3DE" />

      <g fill="#9FC894">
        <path d="M98 276c18-14 39-12 52 1-13 18-35 22-52 8z" />
        <path d="M267 151c15-12 34-10 45 2-12 15-30 18-45 7z" />
        <path d="M596 146c20-12 39-8 47 7-16 14-35 14-47 4z" />
        <path d="M852 488c17-15 40-15 53-2-12 19-35 23-53 11z" />
        <path d="M295 548c17-12 37-9 47 5-14 16-33 17-47 6z" />
      </g>
      <g fill="#E8AFC4">
        <circle cx="121" cy="290" r="4" /><circle cx="135" cy="294" r="3" />
        <circle cx="285" cy="161" r="3" /><circle cx="613" cy="153" r="4" />
        <circle cx="874" cy="491" r="3" /><circle cx="313" cy="554" r="4" />
      </g>

      {TREES.map(([x, y, scale]) => (
        <MapTree key={`${x}-${y}`} x={x} y={y} scale={scale} />
      ))}

      <g transform="translate(572 445)" stroke="#977B5C" strokeLinecap="round" strokeWidth="4">
        <path d="M-17 0h34M-12 0v11M12 0v11M-15 11h30" />
        <path d="M-17 -5h34" stroke="#C69166" strokeWidth="6" />
      </g>
      <g transform="translate(185 335)">
        <path d="M0 5v38" stroke="#8A7B68" strokeWidth="4" />
        <path d="M-12 8a12 12 0 0 1 24 0z" fill="#FFF2BC" stroke="#D8B86B" strokeWidth="3" />
      </g>
      <g transform="translate(915 295)">
        <path d="M0 5v38" stroke="#8A7B68" strokeWidth="4" />
        <path d="M-12 8a12 12 0 0 1 24 0z" fill="#FFF2BC" stroke="#D8B86B" strokeWidth="3" />
      </g>
    </svg>
  )
}

export default function DigitalCampusMap() {
  return (
    <section
      aria-labelledby="campus-map-title"
      className="card-soft border-[#E8E0F2] bg-white p-5 sm:p-7"
    >
      <div className="mb-5 text-center">
        <div className="flex items-center justify-center gap-2">
          <span className="text-xl" aria-hidden="true">🗺️</span>
          <h2 id="campus-map-title" className="text-xl font-extrabold text-[#493A63] md:text-2xl">
            Digital Campus Map
          </h2>
        </div>
        <p className="mt-1 text-xs text-[#776B88]">
          Select a campus pin or building to go straight to that feature.
        </p>
      </div>

      <div className="mx-auto w-full max-w-[700px]">
        <div className="relative aspect-[1100/650] w-full">
          <FoldedCampusIllustration />

          {LOCATIONS.map((location) => (
            <Link
              key={location.id}
              to={location.route}
              aria-label={`Go to ${location.name}. ${location.description}`}
              title={location.name}
              style={{
                left: `${(location.x / 1100) * 100}%`,
                top: `${(location.y / 650) * 100}%`,
              }}
              className="group absolute z-10 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-lg px-1 pb-1 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#493A63]"
            >
              <span
                aria-hidden="true"
                className="relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-[3px] border-white bg-[#7655BC] text-[11px] shadow-[0_3px_8px_rgba(50,34,81,.3)] transition duration-200 group-hover:-translate-y-0.5 group-hover:scale-110 group-hover:bg-[#6242A3] sm:h-11 sm:w-11 sm:text-sm"
              >
                {location.icon}
                <span className="absolute -bottom-1 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 bg-[#7655BC] group-hover:bg-[#6242A3]" />
              </span>
              <CampusBuilding roof={location.roof} />
              <span className="whitespace-nowrap text-[10px] font-extrabold leading-tight text-[#493A63] [text-shadow:0_1px_2px_#fff,0_-1px_2px_#fff] sm:text-xs">
                {location.name}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  )
}
