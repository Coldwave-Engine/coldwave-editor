-- The rules of the first 2D fixture: a player that runs and jumps under gravity, lands on
-- solids from above, and collects the notes it touches. Sizes and positions come from the
-- renderer's Transform and Rect, so what you see is what collides.

-- Change these while the game runs: a reload keeps the world and `state`.
local TUNING = {
    run_speed = 240, -- sideways, in units a second
    jump_speed = 620, -- upwards at the start of a jump, in units a second
    gravity = 1800, -- downwards, in units a second squared
    landing_slack = 0.01, -- how far below a solid's top the feet may start a step and still land
}

state.score = state.score or 0

-- Centre and size of an entity that has Transform and Rect.
local function shape(entity)
    return get(entity, "Transform", "x"),
        get(entity, "Transform", "y"),
        get(entity, "Rect", "w"),
        get(entity, "Rect", "h")
end

local function move(player, dt)
    local x, y, w, h = shape(player)
    local vy = get(player, "Player", "vy")
    if get(player, "Player", "grounded") and input.held(0, "jump") then
        vy = TUNING.jump_speed
    end
    vy -= TUNING.gravity * dt
    x += input.get(0, "move_x") * TUNING.run_speed * dt
    local new_y = y + vy * dt

    -- Solids are landed on from above only: the highest top the feet crossed this step.
    local feet = y - h / 2
    local landing = nil
    for _, solid in each("Solid", "Transform", "Rect") do
        local sx, sy, sw, sh = shape(solid)
        local top = sy + sh / 2
        local over = math.abs(x - sx) < (w + sw) / 2
        if over and vy <= 0 and feet >= top - TUNING.landing_slack and new_y - h / 2 <= top then
            landing = if landing then math.max(landing, top) else top
        end
    end
    if landing then
        new_y = landing + h / 2
        vy = 0
    end

    set(player, "Transform", "x", x)
    set(player, "Transform", "y", new_y)
    set(player, "Player", "vy", vy)
    set(player, "Player", "grounded", landing ~= nil)
end

-- Removes every note the player overlaps, and tells the rest of the game.
local function collect(player)
    local x, y, w, h = shape(player)
    for _, note in each("Note", "Transform", "Rect") do
        local nx, ny, nw, nh = shape(note)
        if math.abs(x - nx) < (w + nw) / 2 and math.abs(y - ny) < (h + nh) / 2 then
            despawn(note)
            state.score += 1
            send("collected", player, state.score)
        end
    end
end

function step(dt)
    for _, player in each("Player", "Transform", "Rect") do
        move(player, dt)
        collect(player)
    end
end
