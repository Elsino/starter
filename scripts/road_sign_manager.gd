## RoadSignManager.gd — Autoload singleton
##
## Automatically places four types of road sign whenever the road network changes:
##
##   STOP SIGN      — red octagon on a pole at every T-junction (degree 3), on
##                    the stem approach.  Also marks dead-ends (degree 1).
##   SPEED LIMIT    — white rectangle "30" on straight road sections (degree 2),
##                    roughly every SIGN_INTERVAL tiles.
##   STREET NAME    — dark-green rectangle with the road name at every junction
##                    (degree 3 or 4), placed at the +X +Z corner of the tile.
##   DIRECTIONAL    — small blue arrow sign at each exit arm of every junction,
##                    placed on the right side of the outgoing lane.
##
## Public API
##   rebuild(road_set)         — called by TrafficManager after road changes
##   set_speed_limit(val:int)  — update the number shown on all speed signs
##   toggle_type(key, enabled) — globally show/hide a sign category
##                               keys: "stop", "speed", "name", "arrow"
extends Node

# ── Tuning ────────────────────────────────────────────────────────────────────
var speed_limit   : int  = 30   ## number shown on speed-limit signs
const SIGN_INTERVAL : int  = 5   ## approx tile spacing between speed-limit signs

# ── Geometry (world units; 1 unit ≈ 9 m) ─────────────────────────────────────
const POLE_R       : float = 0.018
const STOP_H       : float = 0.36   ## stop / dead-end pole height
const SPEED_H      : float = 0.32   ## speed-limit pole height
const NAME_H       : float = 0.42   ## street-name pole height
const ARROW_H      : float = 0.24   ## direction-arrow pole height

const FACE_W_STOP  : float = 0.13   ## stop sign face radius (octagon)
const FACE_W_SPEED : float = 0.11   ## speed sign face width
const FACE_H_SPEED : float = 0.14   ## speed sign face height
const FACE_W_NAME  : float = 0.22   ## street-name sign face width
const FACE_H_NAME  : float = 0.07   ## street-name sign face height
const FACE_W_ARROW : float = 0.09   ## arrow sign face size
const FACE_H_ARROW : float = 0.07

# ── Label settings ────────────────────────────────────────────────────────────
## pixel_size × font_size ≈ label height in world units.
## Target: stop "STOP" ≈ 0.04 u tall  → 32 × 0.00125
##         speed "30"  ≈ 0.055 u tall → 40 × 0.00138
##         name  text  ≈ 0.04  u tall → 28 × 0.00145
##         arrow "→"   ≈ 0.040 u tall → 32 × 0.00125
const PS          : float = 0.00130   ## shared pixel_size

# ── Colours ───────────────────────────────────────────────────────────────────
const COL_POLE    := Color(0.55, 0.55, 0.55)
const COL_RED     := Color(0.85, 0.05, 0.05)
const COL_WHITE   := Color(1.00, 1.00, 1.00)
const COL_BLACK   := Color(0.05, 0.05, 0.05)
const COL_GREEN   := Color(0.04, 0.32, 0.10)
const COL_BLUE    := Color(0.08, 0.18, 0.50)
const COL_YELLOW  := Color(1.00, 0.90, 0.00)

# ── Cardinal directions ───────────────────────────────────────────────────────
const DIRS : Array[Vector3i] = [
	Vector3i( 1, 0,  0), Vector3i(-1, 0,  0),
	Vector3i( 0, 0,  1), Vector3i( 0, 0, -1),
]

# ── Toggle flags ──────────────────────────────────────────────────────────────
var _show : Dictionary = { "stop": true, "speed": true, "name": true, "arrow": true }

# ── Runtime state ─────────────────────────────────────────────────────────────
var _nodes       : Array[Node3D] = []   ## every spawned sign node
var _speed_nodes : Array[Node3D] = []   ## speed-sign roots (for live updates)

# ── Public API ────────────────────────────────────────────────────────────────

## Regenerate all signs to match the current road network.
## Called automatically by TrafficManager._rebuild_roads().
func rebuild(road_set: Dictionary) -> void:
	_clear_all()
	for tile : Vector3i in road_set:
		var deg : int   = _degree(tile, road_set)
		var cy  : float = float(TerrainMap.get_height(tile.x, tile.z))
		match deg:
			1:   _place_dead_end(tile, road_set, cy)
			2:   _place_straight(tile, road_set, cy)
			3:   _place_t_junction(tile, road_set, cy)
			4:   _place_crossroads(tile, road_set, cy)

## Change the number displayed on all speed-limit signs.
func set_speed_limit(val: int) -> void:
	speed_limit = val
	for root : Node3D in _speed_nodes:
		if not is_instance_valid(root):
			continue
		for child in root.get_children():
			if child is Label3D and child.name == "SpeedNumber":
				(child as Label3D).text = str(val)

## Show or hide a sign category globally.  key = "stop" / "speed" / "name" / "arrow".
func toggle_type(key: String, enabled: bool) -> void:
	_show[key] = enabled
	rebuild({})   # caller must pass road_set; simplest is to force a full rebuild via TrafficManager

# ── Placement logic ───────────────────────────────────────────────────────────

func _place_dead_end(tile: Vector3i, road_set: Dictionary, cy: float) -> void:
	if not _show["stop"]:
		return
	var dir : Vector3i = _first_neighbor_dir(tile, road_set)
	# Sign faces toward the only connected road (warning: dead end ahead).
	var pos : Vector3 = _tile_v3(tile, cy) + Vector3(float(dir.x), 0.0, float(dir.z)) * 0.40
	_add(_make_stop_sign(pos, dir))

func _place_straight(tile: Vector3i, road_set: Dictionary, cy: float) -> void:
	if not _show["speed"]:
		return
	# Deterministic modulo so only some tiles get signs.
	if (tile.x * 3 + tile.z * 7 + tile.x * tile.z) % SIGN_INTERVAL != 0:
		return
	var road_dir : Vector3i = _first_neighbor_dir(tile, road_set)
	# Right side of road: perpendicular to road direction.
	var rx : float = -float(road_dir.z)
	var rz : float =  float(road_dir.x)
	var pos : Vector3 = _tile_v3(tile, cy) + Vector3(rx, 0.0, rz) * 0.45
	var root : Node3D = _make_speed_sign(pos, road_dir)
	_speed_nodes.append(root)
	_add(root)

func _place_t_junction(tile: Vector3i, road_set: Dictionary, cy: float) -> void:
	var stem : Vector3i = _find_stem(tile, road_set)
	if _show["stop"] and stem != Vector3i.ZERO:
		# Stop sign on the stem side, right edge of the approaching lane.
		var approach_dir : Vector3i = -stem          # car travels INTO junction
		var rx : float = -float(approach_dir.z)
		var rz : float =  float(approach_dir.x)
		var pos : Vector3 = _tile_v3(tile, cy) + Vector3(float(stem.x), 0.0, float(stem.z)) * 0.42 + Vector3(rx, 0.0, rz) * 0.30
		_add(_make_stop_sign(pos, stem))   # face toward approaching car
	if _show["name"]:
		_add(_make_name_sign(tile, road_set, cy))
	if _show["arrow"]:
		_place_exit_arrows(tile, road_set, cy)

func _place_crossroads(tile: Vector3i, road_set: Dictionary, cy: float) -> void:
	if _show["name"]:
		_add(_make_name_sign(tile, road_set, cy))
	if _show["arrow"]:
		_place_exit_arrows(tile, road_set, cy)

## Place one small directional arrow sign per exit arm of the junction.
func _place_exit_arrows(tile: Vector3i, road_set: Dictionary, cy: float) -> void:
	for d : Vector3i in DIRS:
		if not road_set.has(tile + d):
			continue
		# Right side of the outgoing lane for direction d.
		var rx : float = -float(d.z)
		var rz : float =  float(d.x)
		var pos : Vector3 = _tile_v3(tile, cy) + Vector3(float(d.x), 0.0, float(d.z)) * 0.44 + Vector3(rx, 0.0, rz) * 0.28
		_add(_make_arrow_sign(pos, d))

# ── Sign builders ─────────────────────────────────────────────────────────────

## Red octagon stop sign.
## `face_dir` is the direction the sign FACE points (toward approaching car).
func _make_stop_sign(pos: Vector3, face_dir: Vector3i) -> Node3D:
	var root := Node3D.new()
	root.position = pos

	_add_pole(root, STOP_H)

	# Octagon approximated by a CylinderMesh with 8 radial segments.
	var oct := CylinderMesh.new()
	oct.top_radius      = FACE_W_STOP
	oct.bottom_radius   = FACE_W_STOP
	oct.height          = 0.008
	oct.radial_segments = 8
	oct.rings           = 1
	var mat_red := _flat_mat(COL_RED)
	oct.surface_set_material(0, mat_red)
	var mi := MeshInstance3D.new()
	mi.mesh     = oct
	mi.position = Vector3(0.0, STOP_H + 0.004, 0.0)
	# Rotate octagon so a flat edge faces the road (22.5° rotation around Y).
	mi.rotation_degrees = Vector3(90.0, 22.5, 0.0)
	root.add_child(mi)

	# White border ring (slightly larger octagon, just behind).
	var border := CylinderMesh.new()
	border.top_radius      = FACE_W_STOP + 0.012
	border.bottom_radius   = FACE_W_STOP + 0.012
	border.height          = 0.006
	border.radial_segments = 8
	border.rings           = 1
	border.surface_set_material(0, _flat_mat(COL_WHITE))
	var bi := MeshInstance3D.new()
	bi.mesh             = border
	bi.position         = Vector3(0.0, STOP_H + 0.001, 0.0)
	bi.rotation_degrees = Vector3(90.0, 22.5, 0.0)
	root.add_child(bi)

	# "STOP" label.
	var lbl := _make_label("STOP", COL_WHITE, 30)
	lbl.position        = Vector3(0.0, STOP_H + 0.004, 0.006)
	lbl.outline_modulate = COL_RED
	lbl.outline_size     = 0
	_orient_label(lbl, face_dir)
	root.add_child(lbl)

	return root

## White rectangle speed-limit sign.
func _make_speed_sign(pos: Vector3, road_dir: Vector3i) -> Node3D:
	var root := Node3D.new()
	root.position = pos

	_add_pole(root, SPEED_H)

	# White panel.
	_add_panel(root, FACE_W_SPEED, FACE_H_SPEED, 0.008, COL_WHITE,
			Vector3(0.0, SPEED_H + FACE_H_SPEED * 0.5, 0.0))

	# Black border (slightly larger, behind).
	_add_panel(root, FACE_W_SPEED + 0.016, FACE_H_SPEED + 0.016, 0.004, COL_BLACK,
			Vector3(0.0, SPEED_H + FACE_H_SPEED * 0.5, -0.002))

	# "SPEED LIMIT" header text (small).
	var sign_face_dir : Vector3i = _perpendicular_face(road_dir)
	var hdr := _make_label("SPEED\nLIMIT", COL_BLACK, 14)
	hdr.name        = "SpeedHeader"
	hdr.position    = Vector3(0.0, SPEED_H + FACE_H_SPEED * 0.5 + 0.012, 0.009)
	_orient_label(hdr, sign_face_dir)
	root.add_child(hdr)

	# Large speed number.
	var num := _make_label(str(speed_limit), COL_BLACK, 40)
	num.name        = "SpeedNumber"
	num.position    = Vector3(0.0, SPEED_H + FACE_H_SPEED * 0.5 - 0.010, 0.009)
	_orient_label(num, sign_face_dir)
	root.add_child(num)

	return root

## Dark-green street-name sign, mounted at the +X +Z corner of the junction tile.
func _make_name_sign(tile: Vector3i, road_set: Dictionary, cy: float) -> Node3D:
	var root := Node3D.new()
	root.position = Vector3(float(tile.x) + 0.42, cy, float(tile.z) + 0.42)

	_add_pole(root, NAME_H)

	# Green panel.
	_add_panel(root, FACE_W_NAME, FACE_H_NAME, 0.008, COL_GREEN,
			Vector3(0.0, NAME_H + FACE_H_NAME * 0.5, 0.0))

	# White border.
	_add_panel(root, FACE_W_NAME + 0.012, FACE_H_NAME + 0.012, 0.004, COL_WHITE,
			Vector3(0.0, NAME_H + FACE_H_NAME * 0.5, -0.002))

	# Street name text.
	var street := _get_street_name(tile)
	var lbl    := _make_label(street, COL_WHITE, 22)
	lbl.position = Vector3(0.0, NAME_H + FACE_H_NAME * 0.5, 0.009)
	# Billboard so it's always readable from above.
	lbl.billboard    = BaseMaterial3D.BILLBOARD_ENABLED
	lbl.no_depth_test = false
	root.add_child(lbl)

	return root

## Small blue directional arrow sign.
func _make_arrow_sign(pos: Vector3, exit_dir: Vector3i) -> Node3D:
	var root := Node3D.new()
	root.position = pos

	_add_pole(root, ARROW_H)

	# Blue panel.
	_add_panel(root, FACE_W_ARROW, FACE_H_ARROW, 0.007, COL_BLUE,
			Vector3(0.0, ARROW_H + FACE_H_ARROW * 0.5, 0.0))

	# Arrow symbol — pick Unicode arrow to match exit direction.
	var arrow_sym : String
	if   exit_dir.x > 0: arrow_sym = "→"
	elif exit_dir.x < 0: arrow_sym = "←"
	elif exit_dir.z > 0: arrow_sym = "↓"
	else:                 arrow_sym = "↑"

	var lbl := _make_label(arrow_sym, COL_WHITE, 28)
	lbl.position = Vector3(0.0, ARROW_H + FACE_H_ARROW * 0.5, 0.008)
	_orient_label(lbl, exit_dir)
	root.add_child(lbl)

	return root

# ── Construction helpers ──────────────────────────────────────────────────────

## Add a grey steel cylinder pole to `root`.
func _add_pole(root: Node3D, height: float) -> void:
	var cyl := CylinderMesh.new()
	cyl.top_radius      = POLE_R
	cyl.bottom_radius   = POLE_R
	cyl.height          = height
	cyl.radial_segments = 6
	cyl.rings           = 1
	cyl.surface_set_material(0, _flat_mat(COL_POLE))
	var mi := MeshInstance3D.new()
	mi.mesh     = cyl
	mi.position = Vector3(0.0, height * 0.5, 0.0)
	root.add_child(mi)

## Add a thin rectangular box panel (sign face or border) to `root`.
func _add_panel(root: Node3D, w: float, h: float, d: float,
				col: Color, pos: Vector3) -> void:
	var box := BoxMesh.new()
	box.size = Vector3(w, h, d)
	var mat  := _flat_mat(col)
	mat.cull_mode = BaseMaterial3D.CULL_DISABLED   # visible from both sides
	box.surface_set_material(0, mat)
	var mi := MeshInstance3D.new()
	mi.mesh     = box
	mi.position = pos
	root.add_child(mi)

## Create a Label3D with standard settings for pole signs.
func _make_label(txt: String, col: Color, fsize: int) -> Label3D:
	var lbl := Label3D.new()
	lbl.text             = txt
	lbl.font_size        = fsize
	lbl.pixel_size       = PS
	lbl.modulate         = col
	lbl.outline_modulate = Color(0.0, 0.0, 0.0, 0.8)
	lbl.outline_size     = 4
	lbl.shaded           = false
	lbl.double_sided     = true
	lbl.billboard        = BaseMaterial3D.BILLBOARD_DISABLED
	lbl.no_depth_test    = false
	lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	return lbl

## Orient a label to face a given direction (sign face points along `dir`).
func _orient_label(lbl: Label3D, dir: Vector3i) -> void:
	var yaw : float = atan2(float(dir.x), float(dir.z))
	lbl.rotation.y = yaw

## Return a simple unshaded flat material.
func _flat_mat(col: Color) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.albedo_color  = col
	mat.shading_mode  = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.cull_mode     = BaseMaterial3D.CULL_DISABLED
	return mat

# ── Road topology helpers ─────────────────────────────────────────────────────

func _degree(tile: Vector3i, road_set: Dictionary) -> int:
	var n : int = 0
	for d : Vector3i in DIRS:
		if road_set.has(tile + d):
			n += 1
	return n

## The "stem" of a T-junction: the direction with no opposite neighbour.
func _find_stem(tile: Vector3i, road_set: Dictionary) -> Vector3i:
	var connected : Array[Vector3i] = []
	for d : Vector3i in DIRS:
		if road_set.has(tile + d):
			connected.append(d)
	for d : Vector3i in connected:
		if not road_set.has(tile + (-d)):
			return d
	return Vector3i.ZERO

## Return the first connected neighbour direction (used for degree-1 and degree-2 tiles).
func _first_neighbor_dir(tile: Vector3i, road_set: Dictionary) -> Vector3i:
	for d : Vector3i in DIRS:
		if road_set.has(tile + d):
			return d
	return Vector3i(1, 0, 0)

## For a straight tile, return a direction perpendicular to the road axis
## (so that speed-limit signs face approaching traffic).
func _perpendicular_face(road_dir: Vector3i) -> Vector3i:
	if road_dir.x != 0:
		return Vector3i(0, 0, 1)   ## road is E-W → sign faces North
	return Vector3i(1, 0, 0)       ## road is N-S → sign faces East

## Convert a tile to a world-space Vector3 at the road surface.
func _tile_v3(tile: Vector3i, cy: float) -> Vector3:
	return Vector3(float(tile.x), cy, float(tile.z))

## Extract just the street name from an address like "14 Oak Avenue" → "Oak Avenue".
func _get_street_name(tile: Vector3i) -> String:
	var addr  : String = AddressManager.get_address_near_road(tile)
	var space : int    = addr.find(" ")
	if space >= 0 and space < addr.length() - 1:
		return addr.substr(space + 1)
	return addr

# ── Lifecycle helpers ─────────────────────────────────────────────────────────

func _add(node: Node3D) -> void:
	add_child(node)
	_nodes.append(node)

func _clear_all() -> void:
	for n : Node3D in _nodes:
		if is_instance_valid(n):
			n.queue_free()
	_nodes.clear()
	_speed_nodes.clear()
