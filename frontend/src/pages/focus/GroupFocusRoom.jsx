import FocusRoom from './FocusRoom'

export default function GroupFocusRoom({ groupId, group }) {
  return <FocusRoom key={groupId || 'personal'} groupId={groupId} group={group} />
}

