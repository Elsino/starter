## FollowCamera.gd — Autoload singleton
##
## Takes control of the existing View camera rig (view.gd) to follow a car.
## Sets view.locked = true so view.gd's own _process does nothing while we
## drive position / rotation_degrees / zoom directly each frame.
##
## Usage (from hud.gd or anywhere):
##   FollowCamera.start_follow(car_node, FollowCamera.MODE_CHASE)
##   FollowCamera.start_follow(car_node, FollowCamera.MODE_TOPDOWN)
##   FollowCamera.stop_follow()
##
extends Node

# ── Mode constants ────────────────────────────────────────────────────────────
const MODE_NONE    : int = 0
const MODE_CHASE   : int = 1
const MODE_TOPDOWN : int = 2

# ── Camera tuning ─────────────────────────────────────────────────────────────
const CHASE_TILT   : float = 32.0   ## View X-rotation degrees (looking down)
const TOPDOWN_TILT : float = 82.0   ## near-overhead tilt
const CHASE_ZOOM   : float = 10.0   ## camera local-Z in chase mode
const TOPDOWN_ZOOM : float = 16.0   ## camera local-Z in top-down mode
const POS_SMOOTH   : float = 10.0   ## lerp rate for position tracking
const ROT_SMOOTH   : float = 8.0    ## lerp rate for rotation tracking
const ZOOM_SMOOTH  : float = 5.0    ## lerp rate for zoom

# ── Runtime state ─────────────────────────────────────────────────────────────
var _target  : Node3D = null
var _mode    : int    = MODE_NONE
var _view              = null   ## cached View node (untyped for duck-typing)

## Saved camera state — restored when stop_follow() is called.
var _saved_pos  : Vector3 = Vector3.ZERO
var _saved_rot  : Vector3 = Vector3.ZERO
var _saved_zoom : float   = 30.0
var _state_saved : bool   = false

# ── Lifecycle ─────────────────────────────────────────────────────────────────
func _ready() -> void:
	set_process_priority(10)   ## run AFTER view.gd (priority 0) so we always win

func _process(delta: float) -> void:
	if _mode == MODE_NONE or _target == null:
		return
	if not is_instance_valid(_target):
		stop_follow()
		return
	_update(delta)

# ── Public API ────────────────────────────────────────────────────────────────

func start_follow(target: Node3D, mode: int) -> void:
	var view = _get_view()
	if view == null:
		push_warning("[FollowCamera] View node not found — cannot follow")
		return

	## Save camera state only the very first time (not when switching modes).
	if not _state_saved:
		_saved_pos   = view.camera_position
		_saved_rot   = view.camera_rotation
		_saved_zoom  = view.zoom
		_state_saved = true

	_target = target
	_mode   = mode

	## Instantly snap pivot to car so there is no slow fly-in at start.
	var tp : Vector3 = target.global_position
	view.position          = Vector3(tp.x, 0.0, tp.z)
	view.camera_position   = view.position
	view.rotation_degrees  = view.camera_rotation   ## keep current rotation as starting point

	## Lock view.gd — it will do nothing in _process while we drive it.
	view.locked = true

func stop_follow() -> void:
	var view = _get_view()
	if view != null:
		## Restore the saved free-camera state.
		view.camera_position  = _saved_pos
		view.camera_rotation  = _saved_rot
		view.zoom             = _saved_zoom
		## Snap actual position too so there is no lerp drift back.
		view.position         = _saved_pos
		view.rotation_degrees = _saved_rot
		view.locked           = false

	_target      = null
	_mode        = MODE_NONE
	_state_saved = false

# ── Internal ──────────────────────────────────────────────────────────────────

func _update(delta: float) -> void:
	var view = _get_view()
	if view == null:
		return

	var tp  : Vector3 = _target.global_position
	var xz  : Vector3 = Vector3(tp.x, 0.0, tp.z)

	match _mode:
		MODE_CHASE:
			## Car's local +Z is its forward direction (atan2 yaw from traffic_manager).
			var fwd : Vector3 = _target.global_transform.basis.z.normalized()
			var yaw : float   = rad_to_deg(atan2(fwd.x, fwd.z)) + 180.0
			var want_rot      := Vector3(CHASE_TILT, yaw, 0.0)
			var want_zoom     := CHASE_ZOOM

			## Smoothly move pivot to car's XZ and rotate behind it.
			view.position         = view.position.lerp(xz, delta * POS_SMOOTH)
			view.camera_position  = view.position   ## keep in sync so free-cam restore is correct
			view.rotation_degrees = _lerp_rot(view.rotation_degrees, want_rot, delta * ROT_SMOOTH)
			view.camera_rotation  = view.rotation_degrees
			view.zoom             = lerpf(view.zoom, want_zoom, delta * ZOOM_SMOOTH)

		MODE_TOPDOWN:
			var want_rot  := Vector3(TOPDOWN_TILT, view.camera_rotation.y, 0.0)
			var want_zoom := TOPDOWN_ZOOM

			view.position         = view.position.lerp(xz, delta * POS_SMOOTH)
			view.camera_position  = view.position
			view.rotation_degrees = _lerp_rot(view.rotation_degrees, want_rot, delta * ROT_SMOOTH)
			view.camera_rotation  = view.rotation_degrees
			view.zoom             = lerpf(view.zoom, want_zoom, delta * ZOOM_SMOOTH)

	## Drive the Camera child position to match zoom directly (view.gd lerp is off).
	var cam = view.get_node_or_null("Camera")
	if cam:
		cam.position = Vector3(0.0, 0.0, view.zoom)

## Angle-aware lerp for Euler Y so the camera doesn't spin the long way round.
func _lerp_rot(current: Vector3, target: Vector3, t: float) -> Vector3:
	var result := current
	result.x = lerpf(current.x, target.x, t)
	result.z = lerpf(current.z, target.z, t)
	## Wrap Y delta to [-180, 180] to always take the short arc.
	var dy : float = fmod(target.y - current.y + 540.0, 360.0) - 180.0
	result.y = current.y + dy * t
	return result

## Find and cache the View node (added to group "view" by view.gd).
func _get_view():
	if _view != null and is_instance_valid(_view):
		return _view
	_view = get_tree().get_first_node_in_group("view")
	if _view == null:
		push_warning("[FollowCamera] Could not find a node in group 'view'")
	return _view
