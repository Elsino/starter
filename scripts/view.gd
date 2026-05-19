extends Node3D

# ── Follow-camera mode constants ──────────────────────────────────────────────
const FOLLOW_NONE    : int = 0
const FOLLOW_CHASE   : int = 1
const FOLLOW_TOPDOWN : int = 2

# ── Follow tuning ─────────────────────────────────────────────────────────────
const CHASE_ZOOM    : float = 10.0   ## camera local-Z in chase mode
const TOPDOWN_ZOOM  : float = 16.0   ## camera local-Z in top-down mode
const CHASE_TILT    : float = 32.0   ## View X-rotation for chase (degrees)
const TOPDOWN_TILT  : float = 82.0   ## View X-rotation for top-down

# ── Follow state ──────────────────────────────────────────────────────────────
var follow_target : Node3D = null
var follow_mode   : int    = FOLLOW_NONE

## Saved free-camera state — restored when stop_follow() is called.
## _saved_rot is seeded from the scene node's actual rotation in _ready() so
## that releasing follow always returns to the correct angle, never flat/horizontal.
var _saved_pos  : Vector3 = Vector3.ZERO
var _saved_rot  : Vector3 = Vector3(45.0, 0.0, 0.0)   ## overwritten in _ready()
var _saved_zoom : float   = 30.0

# ── Free-camera state ─────────────────────────────────────────────────────────
var camera_position : Vector3
var camera_rotation : Vector3
var zoom            : float = 30.0

@onready var camera = $Camera

func _ready() -> void:
	add_to_group("view")
	camera_position = position
	camera_rotation = rotation_degrees
	# Seed saved state from the scene node's actual transform so that
	# restoring after a follow call always returns to the correct angle.
	_saved_pos  = camera_position
	_saved_rot  = camera_rotation
	_saved_zoom = zoom

func _process(delta: float) -> void:
	# ── Follow mode: take full control, skip all free-camera logic ────────────
	if follow_target != null:
		if not is_instance_valid(follow_target):
			stop_follow()   # car despawned — release cleanly
		else:
			_update_follow(delta)
		return              # ← RETURN: free-camera code never runs while following

	# ── Free camera ───────────────────────────────────────────────────────────
	handle_input(delta)
	position         = position.lerp(camera_position, delta * 8.0)
	rotation_degrees = rotation_degrees.lerp(camera_rotation, delta * 6.0)
	camera.position  = camera.position.lerp(Vector3(0.0, 0.0, zoom), delta * 8.0)

# ── Public follow API ─────────────────────────────────────────────────────────

## Start following `target` in FOLLOW_CHASE or FOLLOW_TOPDOWN mode.
## Calling this while already following just switches mode / target.
func start_follow(target: Node3D, mode: int) -> void:
	# Save free-camera state only on the very first call.
	if follow_target == null:
		_saved_pos  = camera_position
		_saved_rot  = camera_rotation
		_saved_zoom = zoom

	follow_target = target
	follow_mode   = mode

	# Snap pivot instantly to the car so there is no slow fly-in.
	var fp := target.global_position
	position        = Vector3(fp.x, 0.0, fp.z)
	camera_position = position

## Release follow and restore the saved free-camera state.
## Guard: if not currently following, this is a no-op so pressing the Chase /
## Top-Down buttons or deselecting a car never corrupts the camera angle.
func stop_follow() -> void:
	if follow_target == null:
		return   # already in free mode — nothing to restore, do not overwrite state

	follow_target   = null
	follow_mode     = FOLLOW_NONE

	# Restore positions directly (no lerp drift).
	camera_position  = _saved_pos
	camera_rotation  = _saved_rot
	zoom             = _saved_zoom
	position         = _saved_pos
	rotation_degrees = _saved_rot
	camera.position  = Vector3(0.0, 0.0, _saved_zoom)

# ── Internal follow update ────────────────────────────────────────────────────

func _update_follow(delta: float) -> void:
	var fp  : Vector3 = follow_target.global_position
	var xz  : Vector3 = Vector3(fp.x, 0.0, fp.z)

	# Track position — fast lerp keeps camera right on the car.
	position        = position.lerp(xz, delta * 12.0)
	camera_position = position   # keep in sync so restore is correct

	match follow_mode:
		FOLLOW_CHASE:
			# Point from behind the car. Car local +Z = forward direction.
			var fwd : Vector3 = follow_target.global_transform.basis.z.normalized()
			var yaw : float   = rad_to_deg(atan2(fwd.x, fwd.z)) + 180.0
			var want_rot      := Vector3(CHASE_TILT, yaw, 0.0)
			rotation_degrees  = _lerp_rot(rotation_degrees, want_rot, delta * 8.0)
			camera_rotation   = rotation_degrees
			zoom              = lerpf(zoom, CHASE_ZOOM,   delta * 5.0)

		FOLLOW_TOPDOWN:
			var want_rot  := Vector3(TOPDOWN_TILT, camera_rotation.y, 0.0)
			rotation_degrees = _lerp_rot(rotation_degrees, want_rot, delta * 8.0)
			camera_rotation  = rotation_degrees
			zoom             = lerpf(zoom, TOPDOWN_ZOOM, delta * 5.0)

	# Apply zoom directly — lerp is handled inside each branch above.
	camera.position = Vector3(0.0, 0.0, zoom)

## Lerp Euler Y through the shortest arc so the camera never spins 340°.
func _lerp_rot(current: Vector3, target: Vector3, t: float) -> Vector3:
	var result := current
	result.x = lerpf(current.x, target.x, t)
	result.z = lerpf(current.z, target.z, t)
	var dy   := fmod(target.y - current.y + 540.0, 360.0) - 180.0
	result.y  = current.y + dy * t
	return result

# ── Free-camera input ─────────────────────────────────────────────────────────

func handle_input(_delta: float) -> void:
	var input := Vector3.ZERO
	input.x = Input.get_axis("camera_left", "camera_right")
	input.z = Input.get_axis("camera_forward", "camera_back")
	if input != Vector3.ZERO:
		input = input.rotated(Vector3.UP, rotation.y).normalized()
	camera_position += input / 4.0

	if Input.is_action_just_released("zoom_in"):
		zoom = max(5.0, zoom - 8.0)
	if Input.is_action_just_released("zoom_out"):
		zoom = min(150.0, zoom + 8.0)
	if Input.is_action_pressed("camera_center"):
		camera_position = Vector3.ZERO

func _input(event: InputEvent) -> void:
	if event is InputEventMouseMotion:
		if Input.is_action_pressed("camera_rotate"):
			camera_rotation.y += -event.relative.x / 10.0
