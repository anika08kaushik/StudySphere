import { useRef, useState, useEffect } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import StudyAvatar from './StudyAvatar'
import { getDeskSeatPosition, getDeskSeatRotation } from '../library/deskLayout'

export default function WalkController({
  avatarConfig,
  targetDesk,
  onArrived,
  isSeatedInitial = false,
}) {
  // State: 'IDLE' | 'WALKING' | 'APPROACHING_DESK' | 'TURNING' | 'SITTING' | 'STUDYING'
  const [avatarState, setAvatarState] = useState(isSeatedInitial ? 'STUDYING' : 'WALKING')
  const avatarGroupRef = useRef()
  const positionRef = useRef(new THREE.Vector3(0, 0, 5))
  const rotationRef = useRef(0)
  const waypointIndexRef = useRef(0)
  const waypointsRef = useRef([])
  const arrivalTimeoutRef = useRef(null)
  const hasScheduledArrivalRef = useRef(false)

  useEffect(() => {
    if (!targetDesk) {
      positionRef.current.set(0, 0, 5)
      return
    }

    hasScheduledArrivalRef.current = false
    const [seatX, seatY, seatZ] = getDeskSeatPosition(targetDesk)
    const seatYaw = getDeskSeatRotation(targetDesk)[1]
    const outwardX = Math.sin(targetDesk.rot[1])
    const outwardZ = Math.cos(targetDesk.rot[1])
    if (isSeatedInitial) {
      positionRef.current.set(seatX, seatY, seatZ)
      rotationRef.current = seatYaw
      return
    }

    // Calculate path waypoints: Start -> Walk down aisle -> Walk to desk front -> Sit in chair
    waypointsRef.current = [
      new THREE.Vector3(0, 0, 5),
      new THREE.Vector3(seatX, 0, 5),
      new THREE.Vector3(seatX + outwardX, 0, seatZ + outwardZ),
      new THREE.Vector3(seatX, seatY, seatZ),
    ]
    waypointIndexRef.current = 0
    return () => {
      if (arrivalTimeoutRef.current) {
        clearTimeout(arrivalTimeoutRef.current)
      }
    }
  }, [targetDesk, isSeatedInitial])

  useFrame((state, delta) => {
    if (avatarState === 'WALKING') {
      const currentTarget = waypointsRef.current[waypointIndexRef.current]
      if (!currentTarget) return

      const moveSpeed = 3.2 * delta
      const dist = positionRef.current.distanceTo(currentTarget)

      if (dist < 0.15) {
        // Move to next waypoint
        waypointIndexRef.current += 1
        if (waypointIndexRef.current >= waypointsRef.current.length) {
          // Reached final waypoint (chair)
          setAvatarState('TURNING')
        }
      } else {
        // Lerp position towards waypoint
        const dir = new THREE.Vector3().subVectors(currentTarget, positionRef.current).normalize()
        positionRef.current.add(dir.multiplyScalar(moveSpeed))
        // Calculate angle facing direction of movement
        rotationRef.current = THREE.MathUtils.lerp(
          rotationRef.current,
          Math.atan2(dir.x, dir.z),
          0.15
        )
      }
    } else if (avatarState === 'TURNING') {
      // Rotate facing desk
      const targetRot = targetDesk ? getDeskSeatRotation(targetDesk)[1] : 0
      rotationRef.current = THREE.MathUtils.lerp(rotationRef.current, targetRot, 0.15)

      if (Math.abs(rotationRef.current - targetRot) < 0.05 && !hasScheduledArrivalRef.current) {
        hasScheduledArrivalRef.current = true
        setAvatarState('SITTING')
        arrivalTimeoutRef.current = setTimeout(() => {
          setAvatarState('STUDYING')
          if (onArrived) onArrived()
        }, 400)
      }
    }

    if (avatarGroupRef.current) {
      avatarGroupRef.current.position.copy(positionRef.current)
      avatarGroupRef.current.rotation.y = rotationRef.current
    }
  })

  const isSeated = avatarState === 'SITTING' || avatarState === 'STUDYING'
  const isWalking = avatarState === 'WALKING'

  return (
    <group ref={avatarGroupRef}>
      <StudyAvatar
        avatarConfig={avatarConfig}
        isSeated={isSeated}
        isWalking={isWalking}
        isCurrentUser={true}
      />
    </group>
  )
}
