import assert from 'node:assert/strict'
import test from 'node:test'
import { DESK_LAYOUT, getDeskSeatPosition, getDeskSeatRotation } from './deskLayout.js'

test('seat position is offset from each desk in the direction its front faces', () => {
  const expectedOffsets = [
    [0, 0.55],
    [0, 0.55],
    [0, -0.55],
    [0, -0.55],
    [0.55, 0],
    [-0.55, 0],
  ]

  DESK_LAYOUT.forEach((desk, index) => {
    const [x, y, z] = getDeskSeatPosition(desk)
    const [offsetX, offsetZ] = expectedOffsets[index]
    assert.ok(Math.abs(x - desk.pos[0] - offsetX) < 1e-10)
    assert.equal(y, desk.pos[1])
    assert.ok(Math.abs(z - desk.pos[2] - offsetZ) < 1e-10)
  })
})

test('seat orientation faces back toward its desk', () => {
  DESK_LAYOUT.forEach((desk) => {
    assert.deepEqual(getDeskSeatRotation(desk), [0, desk.rot[1] + Math.PI, 0])
  })
})
