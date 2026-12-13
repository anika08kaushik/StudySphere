import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import PersonalAnalyticsPanel from '../components/analytics/PersonalAnalyticsPanel'
import DigitalCampusMap from '../components/dashboard/DigitalCampusMap'
import FocusReportPanel from '../components/focus/FocusReportPanel'

export default function Dashboard() {
  const { user } = useAuth()
  const userName = user?.name?.split(' ')[0] || 'Student'

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Welcome Header */}
      <div className="card-soft p-6 md:p-8 bg-gradient-to-r from-[#F3ECFE] via-white to-[#FDF5F1] border-[#E8E0F2]">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#E9DFFF] text-[#493A63] text-xs font-bold mb-3 border border-[#C9B8E8]">
              <span>✨</span>
              <span>WELCOME TO STUDYSPHERE CAMPUS</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-[#493A63] tracking-tight">
              Welcome back, {userName}
            </h1>
            <p className="text-sm md:text-base text-[#776B88] mt-1">
              Where do you want to study today? Choose a location on campus.
            </p>
          </div>
          <Link
            to="/focus"
            className="px-6 py-3 rounded-2xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-sm shadow-md transition-all flex items-center gap-2 hover:scale-105 active:scale-95"
          >
            <span>📚</span>
            <span>Enter Virtual Library →</span>
          </Link>
        </div>
      </div>

      <DigitalCampusMap />

      <PersonalAnalyticsPanel />
      <FocusReportPanel />
    </div>
  )
}
