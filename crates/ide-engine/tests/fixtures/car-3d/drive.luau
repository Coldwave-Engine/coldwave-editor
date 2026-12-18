-- The car is driven by hand: the editor writes `Vehicle.forward` and the rest. This draws its
-- four wheels where the engine says they are, each a model of radius 1 scaled to the wheel's.
function step(dt)
  state.wheels = state.wheels or {}
  local wheels = state.wheels
  local car = find("car")
  local at = car and physics.wheels(car)
  if not at then
    return
  end
  local radius, width = get(car, "Vehicle", "wheel"), get(car, "Vehicle", "width")
  for i, wheel in ipairs(at) do
    if not wheels[i] then
      wheels[i] = spawn({
        Transform = { sx = width, sy = radius, sz = radius },
        Mesh = { file = "wheel.glb", tint = 0x15171c },
      })
    end
    place(wheels[i], wheel.x, wheel.y, wheel.z, wheel.qx, wheel.qy, wheel.qz, wheel.qw)
  end
end
