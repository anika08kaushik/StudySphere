// Phase 11: slightly wider desk spacing so avatars never overlap and stay clearly visible
export const DESK_LAYOUT = [
  { id: 'desk-01', pos: [-3.6, 0, -1.2], rot: [0, 0, 0], chairRot: [0, Math.PI, 0] },
  { id: 'desk-02', pos: [3.6, 0, -1.2], rot: [0, 0, 0], chairRot: [0, Math.PI, 0] },
  { id: 'desk-03', pos: [-3.6, 0, 3.2], rot: [0, Math.PI, 0], chairRot: [0, 0, 0] },
  { id: 'desk-04', pos: [3.6, 0, 3.2], rot: [0, Math.PI, 0], chairRot: [0, 0, 0] },
  { id: 'desk-05', pos: [0, 0, 1], rot: [0, Math.PI / 2, 0], chairRot: [0, Math.PI / 2, 0] },
  { id: 'desk-06', pos: [0, 0, 4.7], rot: [0, -Math.PI / 2, 0], chairRot: [0, -Math.PI / 2, 0] },
]

export const getDeskSeatPosition = (desk, distance = 0.55) => {
  const yaw = desk.rot[1]
  return [
    desk.pos[0] + Math.sin(yaw) * distance,
    desk.pos[1],
    desk.pos[2] + Math.cos(yaw) * distance,
  ]
}

export const getDeskSeatRotation = (desk) => [0, desk.rot[1] + Math.PI, 0]
