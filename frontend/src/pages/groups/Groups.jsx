import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import api from '../../services/api'

const GROUP_ACCENTS = [
  'from-[#E9DFFF] via-[#F3ECFE] to-white',
  'from-[#DCEFE3] via-[#EDF7F0] to-white',
  'from-[#DDECF4] via-[#EFF6FA] to-white',
  'from-[#F8E2E8] via-[#FCF0F3] to-white',
  'from-[#F8EBCB] via-[#FCF6E8] to-white',
]

export default function Groups() {
  const [groupList, setGroupList] = useState([])
  const [search, setSearch] = useState('')
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [joinModalGroup, setJoinModalGroup] = useState(null)
  const [loading, setLoading] = useState(true)
  const navigate = useNavigate()

  useEffect(() => {
    const fetchGroups = async () => {
      try {
        const res = await api.get('/groups')
        setGroupList(res.data.data || res.data.groups || [])
      } catch (error) {
        console.error('Failed to fetch groups', error)
      } finally {
        setLoading(false)
      }
    }
    fetchGroups()
  }, [])

  // New Group Form State
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupDesc, setNewGroupDesc] = useState('')
  const [newGroupSubject, setNewGroupSubject] = useState('')

  const handleCreateGroup = async (e) => {
    e.preventDefault()
    if (!newGroupName.trim()) return

    try {
      const res = await api.post('/groups', {
        name: newGroupName,
        description: newGroupDesc || 'A cozy new study group on campus.',
        subjects: newGroupSubject ? [newGroupSubject] : ['General Study'],
        coverImage: 'from-purple-500 to-indigo-500'
      })
      
      const newGroup = {
        ...res.data.data,
        memberCount: 1,
        joined: true,
        shortName: newGroupName.slice(0, 3).toUpperCase(),
        isStudying: false,
      }

      setGroupList([newGroup, ...groupList])
      setNewGroupName('')
      setNewGroupDesc('')
      setNewGroupSubject('')
      setShowCreateModal(false)
    } catch (error) {
      console.error('Failed to create group', error)
      alert('Failed to create group')
    }
  }

  const toggleJoin = async (groupId, isJoined, e) => {
    e.preventDefault()
    e.stopPropagation()

    try {
      if (isJoined) {
        await api.post('/groups/leave', { groupId })
      } else {
        await api.post('/groups/join', { groupId })
      }

      setGroupList((prev) =>
        prev.map((g) => {
          if (g._id === groupId) {
            return {
              ...g,
              joined: !isJoined,
              memberCount: isJoined ? Math.max(0, g.memberCount - 1) : g.memberCount + 1,
            }
          }
          return g
        })
      )
    } catch (error) {
      console.error('Failed to toggle join status', error)
    }
  }

  const filtered = groupList.filter((g) =>
    g.name.toLowerCase().includes(search.toLowerCase()) ||
    g.subjects?.some((s) => s.toLowerCase().includes(search.toLowerCase()))
  )

  if (loading) return <div className="text-center p-8 text-[#776B88]">Loading study groups...</div>

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="card-soft p-6 bg-white border-[#E8E0F2] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xl">👥</span>
            <h1 className="text-xl font-bold text-[#493A63]">Study Community</h1>
          </div>
          <p className="text-xs text-[#776B88] mt-1">
            {groupList.length} study groups • {groupList.filter((g) => g.isStudying).length} currently studying in room
          </p>
        </div>

        <button
          onClick={() => setShowCreateModal(true)}
          className="px-5 py-2.5 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-sm shadow-xs transition-all flex items-center gap-2"
        >
          <span>➕</span>
          <span>Create Study Group</span>
        </button>
      </div>

      {/* Search Filter */}
      <div className="flex justify-center">
        <div className="relative w-full max-w-3xl">
          <span aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg text-[#7655BC]">
            🔎
          </span>
          <input
            type="text"
            placeholder="Search study groups or subjects..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-14 w-full rounded-lg border border-[#D8C8ED] bg-white pl-12 pr-4 text-base font-medium text-[#493A63] shadow-[0_8px_24px_rgba(73,58,99,.08)] outline-none transition focus:border-[#7655BC] focus:ring-4 focus:ring-[#E9DFFF] placeholder:text-[#9789B0]"
          />
        </div>
      </div>

      {/* Groups Grid */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        {filtered.map((group, index) => {
          const shortName = group.name.slice(0, 3).toUpperCase()
          
          const handleGroupClick = (e) => {
            if (!group.joined) {
              e.preventDefault()
              setJoinModalGroup(group)
            }
          }

          return (
            <Link key={group._id} to={`/groups/${group._id}`} onClick={handleGroupClick}>
              <div className="card-soft overflow-hidden bg-white shadow-[0_12px_28px_rgba(73,58,99,.09)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_18px_36px_rgba(73,58,99,.15)] flex flex-col h-full group">
                {/* Banner */}
                <div className={`h-28 bg-gradient-to-br ${GROUP_ACCENTS[index % GROUP_ACCENTS.length]} relative p-4 flex items-center justify-between border-b border-[#E8E0F2]`}>
                  <div className="w-14 h-14 rounded-2xl bg-white/90 text-[#493A63] font-extrabold text-lg flex items-center justify-center shadow-[0_6px_16px_rgba(73,58,99,.12)]">
                    {shortName}
                  </div>
                  {group.isStudying && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                      Studying Now
                    </span>
                  )}
                </div>

                {/* Content */}
                <div className="p-5 flex-1 flex flex-col justify-between">
                  <div>
                    <h3 className="text-lg font-extrabold text-[#493A63] group-hover:text-[#7655BC] transition-colors">
                      {group.name}
                    </h3>
                    <p className="text-xs text-[#776B88] mt-1 line-clamp-2">{group.description}</p>
                  </div>

                  <div className="pt-4 mt-4 border-t border-[#E8E0F2] flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#776B88]">
                      <span className="w-2 h-2 rounded-full bg-emerald-400" />
                      <span>{group.memberCount} members</span>
                    </div>

                    <button
                      onClick={(e) => toggleJoin(group._id, group.joined, e)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                        group.joined
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-[#F8F5FF] hover:bg-[#E9DFFF] text-[#493A63] border border-[#E8E0F2]'
                      }`}
                    >
                      {group.joined ? '✓ Joined' : '+ Join'}
                    </button>
                  </div>
                </div>
              </div>
            </Link>
          )
        })}
      </div>

      {/* Create Group Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#493A63]/30 backdrop-blur-sm">
          <div className="card-soft p-6 bg-white border-[#E8E0F2] max-w-md w-full shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8E0F2]">
              <h2 className="text-base font-bold text-[#493A63]">Create New Study Group</h2>
              <button onClick={() => setShowCreateModal(false)} className="text-[#776B88] font-bold">
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateGroup} className="py-4 space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">
                  Group Name
                </label>
                <input
                  type="text"
                  required
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="e.g. Computer Science 101 Study Sync"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">
                  Subject Tag
                </label>
                <input
                  type="text"
                  value={newGroupSubject}
                  onChange={(e) => setNewGroupSubject(e.target.value)}
                  placeholder="e.g. Algorithms, Mathematics, Biology"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#776B88] uppercase mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  placeholder="Describe your study group's focus and goals..."
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E8E0F2] bg-[#F8F5FF] text-[#493A63] font-semibold text-xs focus:outline-none focus:border-[#9B7EDB]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#E8E0F2] text-xs font-bold text-[#776B88]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold text-xs shadow-xs"
                >
                  Create Group
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Join Group Modal */}
      {joinModalGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#493A63]/30 backdrop-blur-sm">
          <div className="card-soft p-6 bg-white border-[#E8E0F2] max-w-md w-full shadow-xl text-center">
            <div className="w-16 h-16 rounded-2xl bg-[#F8F5FF] border border-[#E8E0F2] flex items-center justify-center mx-auto mb-4 shadow-xs">
              <span className="text-2xl font-extrabold text-[#493A63]">
                {joinModalGroup.name.slice(0, 3).toUpperCase()}
              </span>
            </div>
            
            <h2 className="text-xl font-bold text-[#493A63] mb-2">{joinModalGroup.name}</h2>
            <p className="text-sm text-[#776B88] mb-6 font-medium">
              To explore this group, you need to join it first. By joining, you'll get access to the group's workspace, study sessions, and community chat.
            </p>
            
            <div className="flex flex-col gap-3">
              <button
                onClick={async () => {
                  const dummyEvent = { preventDefault: () => {}, stopPropagation: () => {} }
                  await toggleJoin(joinModalGroup._id, false, dummyEvent)
                  setJoinModalGroup(null)
                  navigate(`/groups/${joinModalGroup._id}`)
                }}
                className="w-full px-5 py-3 rounded-xl bg-[#9B7EDB] hover:bg-[#7A58C1] text-white font-bold shadow-xs transition-all text-sm"
              >
                Join Group Now
              </button>
              <button
                onClick={() => setJoinModalGroup(null)}
                className="w-full px-5 py-3 rounded-xl bg-[#F8F5FF] hover:bg-[#E9DFFF] text-[#493A63] font-bold transition-all text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

