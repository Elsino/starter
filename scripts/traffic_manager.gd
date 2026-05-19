## TrafficManager.gd — Autoload singleton
##
## Spawns and drives cars on road tiles with two-lane keep-right traffic.
##
## Design:
##   • Road graph built from GridMap tiles that start with "road-" or "zebra-"
##   • Each Car picks a random next direction at every tile junction (no U-turns)
##   • Lane offset: right perpendicular of travel dir × LANE_WIDTH keeps cars
##     on the correct side of the road automatically for all four cardinal directions
##   • Models loaded dynamically from res://models/cars/ (any .glb found)
##   • Falls back to a small coloured BoxMesh if no models are present
##
## See DEV_NOTES.md for tuning variables and iteration log.
extends Node

# ── Constants ─────────────────────────────────────────────────────────────────
const MAX_CARS       : int   = 30     ## hard cap on simultaneous cars
const CAR_SPEED      : float = 0.50   ## tiles/sec  (≈ 3× pedestrian pace)
const LANE_WIDTH     : float = 0.25   ## lateral offset from tile centre — puts car in middle of its half-lane
const CAR_Y_LIFT     : float = 0.04   ## height above terrain surface (adjust if model floats/sinks)
const CAR_SCALE      : float = 0.12   ## GLB wrapper scale (4m car → 0.48 units at this scale)
const SPAWN_INTERVAL : float = 4.0    ## game-seconds between auto-spawn attempts

## ── Collision / awareness tuning ─────────────────────────────────────────────
const FOLLOW_DIST       : float = 1.20  ## world-units ahead to scan for a leading car
const MIN_GAP           : float = 0.35  ## world-units gap for maximum braking
const MIN_FOLLOW_SCALE  : float = 0.20  ## speed floor while following — prevents deadlock
const PED_STOP_RADIUS   : float = 0.40  ## world-units from next-tile centre to detect a pedestrian
const JUNCTION_WAIT_MIN : float = 0.08  ## min game-seconds pause at a true crossroads
const JUNCTION_WAIT_MAX : float = 0.20  ## max game-seconds pause at a true crossroads
const SPAWN_MIN_GAP     : float = 1.20  ## world-units minimum distance between spawned cars
const TURN_SPEED        : float = 5.00  ## max steering rate in rad/sec (game-time) — prevents snap turns

## Car body colour palette — varied but realistic.
const CAR_COLOURS : Array[Color] = [
	Color(0.85, 0.15, 0.15),   # red
	Color(0.15, 0.35, 0.85),   # blue
	Color(0.10, 0.10, 0.10),   # black
	Color(0.92, 0.92, 0.92),   # white
	Color(0.20, 0.55, 0.20),   # green
	Color(0.85, 0.65, 0.10),   # yellow
	Color(0.58, 0.58, 0.58),   # silver
	Color(0.85, 0.45, 0.10),   # orange
	Color(0.40, 0.20, 0.60),   # purple
	Color(0.55, 0.28, 0.10),   # brown
]

const DIRS : Array[Vector3i] = [
	Vector3i( 1, 0,  0),
	Vector3i(-1, 0,  0),
	Vector3i( 0, 0,  1),
	Vector3i( 0, 0, -1),
]

# ── Car data class ────────────────────────────────────────────────────────────
class Car:
	var node         : Node3D    ## visual wrapper node in the scene tree
	var cur          : Vector3i  ## grid tile the car currently occupies (Y=0)
	var dir          : Vector3i  ## cardinal direction of travel
	var from_pos     : Vector3   ## world position at start of current step
	var to_pos       : Vector3   ## world position at end of current step
	var progress      : float = 1.0
	var tiles_driven  : int   = 0    ## odometer — total road tiles traversed
	var model_name    : String = ""  ## GLB base name (e.g. "sedan") or "box"
	var color         : Color  = Color.WHITE  ## tint colour for display
	var speed_scale   : float = 1.0  ## current effective speed multiplier (braking/following)
	var junction_wait : float = 0.0  ## game-seconds remaining before crossing intersection
	## ── Smooth steering ──────────────────────────────────────────────────────
	var visual_yaw  : float = 0.0   ## current displayed rotation (lerped, avoids snap)
	## ── Waypoint path (world-space, pre-processed from BFS tiles) ────────────
	## Each element is a Vector3 the car drives through in order.
	## Turn corners are inserted between tile centres so the car stays in its
	## lane through every junction with no curve math needed.
	var waypoints    : Array = []   ## Array[Vector3]  — positions to visit
	var wp_tiles     : Array = []   ## Array[Vector3i] — road tile each waypoint belongs to
	var wp_is_junc   : Array = []   ## Array[bool]     — true when waypoint is a tile centre
	var wp_index     : int   = 0    ## index of the waypoint the car is currently HEADING TOWARD
	var wp_seg_len   : float = 1.0  ## world-unit length of the active from→to segment
	## ── Route ────────────────────────────────────────────────────────────────
	var path       : Array    = []              ## Array[Vector3i] full BFS route
	var start_tile : Vector3i = Vector3i.ZERO  ## path[0]
	var dest_tile  : Vector3i = Vector3i.ZERO  ## path[-1]
	var start_name : String   = ""             ## address string e.g. "14 Oak Avenue"
	var dest_name  : String   = ""             ## address string e.g. "6 Cedar Street"

# ── Runtime state ─────────────────────────────────────────────────────────────
var _cars             : Array = []         ## Array[Car]
var _road_set         : Dictionary = {}    ## Vector3i → true
var _road_list        : Array      = []    ## Array[Vector3i]
var _car_scenes       : Array      = []    ## Array[PackedScene|null]
var _car_model_names  : Array      = []    ## Array[String] — parallel to _car_scenes
var _builder          : Node       = null
var _spawn_timer      : float      = 0.0

## ── Route marker state ────────────────────────────────────────────────────────
var _selected_car       : Car   = null  ## car whose route markers are shown
var _route_markers      : Array = []    ## Array[MeshInstance3D] — flat glowing rings
var _route_marker_mats  : Array = []    ## Array[StandardMaterial3D] — parallel, for pulsing
var _marker_time        : float = 0.0   ## wall-clock accumulator for pulse animation

## ── Headlight state ──────────────────────────────────────────────────────────
var _headlights_on : bool = false   ## cached so we only toggle when the state changes

## ── Body/glass shader ────────────────────────────────────────────────────────
## Samples the original GLB colormap texture.  Dark UV regions (glass/windows)
## are forced near-black; bright UV regions (painted panels) are replaced by
## the car's assigned body colour.  Created once in _ready() and shared across
## all car instances (ShaderMaterial.set_shader_parameter is per-instance).
var _body_shader  : Shader   = null
var _colormap_tex : Texture2D = null   ## preloaded atlas — avoids runtime mesh-material extraction

# ── Lifecycle ─────────────────────────────────────────────────────────────────
func _ready() -> void:
	_body_shader = Shader.new()
	_body_shader.code = """
shader_type spatial;
render_mode specular_schlick_ggx;

// source_color causes Godot to linearise the atlas from sRGB on sample.
uniform sampler2D colormap   : source_color;
uniform vec4      body_color : source_color = vec4(0.8, 0.1, 0.1, 1.0);
uniform float     roughness  : hint_range(0.0, 1.0) = 0.30;
uniform float     metallic   : hint_range(0.0, 1.0) = 0.10;

// ── Paint detection (linear colour space) ──────────────────────────────────
// UV inspection of Kenney car bodies shows the atlas has two kinds of region:
//
//   Paint  — orange gradient  sRGB(255,125-173,68) → linear R≈1.0, B≈0.07
//             R dominates strongly: R > B * 3.0 in linear space.
//
//   Windows — grayish-blue   sRGB(90-129, 96-134, 120-156) — R < B
//   Chassis — dark grey      sRGB(57-79 …)
//   Lights  — black          sRGB(0,0,0)
//
// Only paint pixels are replaced with the car's assigned colour.
// Windows / chassis / headlights keep their original atlas colour.
bool is_paint(vec3 c) {
	return c.r > c.b * 3.0;
}

void fragment() {
	vec4  tex = texture(colormap, UV);
	float t   = is_paint(tex.rgb) ? 1.0 : 0.0;

	ALBEDO    = mix(tex.rgb,  body_color.rgb, t);
	ROUGHNESS = mix(0.55,     roughness,      t);
	METALLIC  = mix(0.00,     metallic,       t);
}
"""
	# Preload the shared colormap atlas directly — avoids runtime mesh-material extraction
	# which fails on Kenney GLBs (material type unknown / not BaseMaterial3D at runtime).
	var atlas_path : String = "res://models/Textures/colormap.png"
	if ResourceLoader.exists(atlas_path):
		_colormap_tex = load(atlas_path) as Texture2D
		if _colormap_tex:
			print("[Traffic] Colormap preloaded: ", atlas_path)
		else:
			print("[Traffic] WARNING: colormap loaded but cast to Texture2D failed")
	else:
		print("[Traffic] WARNING: colormap not found at ", atlas_path)

	EventBus.building_placed.connect(_on_map_changed)
	EventBus.building_demolished.connect(_on_map_changed)
	EventBus.car_selected.connect(_on_car_selected)
	EventBus.car_deselected.connect(_on_car_deselected)
	_load_car_models()

func _load_car_models() -> void:
	## Scan res://models/cars/ for any .glb file and load them all.
	## This means dropping new GLBs into the folder is enough — no code change needed.
	var dir := DirAccess.open("res://models/cars/")
	if dir:
		dir.list_dir_begin()
		var fname : String = dir.get_next()
		while fname != "":
			if fname.to_lower().ends_with(".glb"):
				var path : String = "res://models/cars/" + fname
				if ResourceLoader.exists(path):
					var scene := load(path) as PackedScene
					if scene != null:
						_car_scenes.append(scene)
						_car_model_names.append(fname.get_basename())
						print("[Traffic] Loaded car model: ", fname)
			fname = dir.get_next()
		dir.list_dir_end()
	if _car_scenes.is_empty():
		print("[Traffic] No car GLBs found in res://models/cars/ — using box fallback")
		_car_scenes.append(null)   # null sentinel → fallback box
		_car_model_names.append("box")

# ── Per-frame ─────────────────────────────────────────────────────────────────
func _process(delta: float) -> void:
	# Wait until the builder node is available, then build the road graph once.
	if _builder == null:
		_builder = get_tree().get_first_node_in_group("builder")
		if _builder != null:
			_rebuild_roads()
		return

	if _road_list.is_empty():
		return

	var gspeed : float = 0.0 if GameManager.is_paused else GameManager.get_speed()
	var gd     : float = delta * gspeed

	# Sync headlights with the current time-of-day (cheap: early-exits if unchanged).
	_update_headlights(GameManager.is_night())

	# Auto-spawn to keep car count proportional to road network size.
	_spawn_timer += gd
	if _spawn_timer >= SPAWN_INTERVAL:
		_spawn_timer = 0.0
		_auto_spawn()

	# Move every car — with following, pedestrian awareness, and junction pauses.
	for car : Car in _cars:
		# ── Junction wait — car pauses briefly at a true 4-way crossroads ────────
		if car.junction_wait > 0.0:
			car.junction_wait = maxf(0.0, car.junction_wait - gd)
			car.speed_scale   = 0.0
			_update_rotation(car, gd)
			continue

		# ── Waypoint boundary — advance to the next waypoint ─────────────────────
		if car.progress >= 1.0:
			# Hold if a pedestrian is on the tile we are about to enter.
			if _is_pedestrian_ahead(car):
				car.speed_scale   = 0.0
				car.node.position = car.to_pos
				_update_rotation(car, gd)
				continue

			# Hold at the stop line when the traffic light ahead is red.
			if _is_red_light_ahead(car):
				car.speed_scale   = 0.0
				car.node.position = car.to_pos
				_update_rotation(car, gd)
				continue

			_next_waypoint(car)

			# Optional brief pause at true crossroads (degree 4, 30% chance).
			# Only trigger at tile-centre waypoints (not the inserted corner points).
			if car.wp_index < car.wp_is_junc.size() and car.wp_is_junc[car.wp_index] \
					and _junction_degree(car.cur) == 4 and randf() < 0.30:
				car.junction_wait = randf_range(JUNCTION_WAIT_MIN, JUNCTION_WAIT_MAX)
				car.speed_scale   = 0.0
				_update_rotation(car, gd)
				continue

		# ── Car-following with minimum speed floor ────────────────────────────────
		car.speed_scale = maxf(_compute_speed_scale(car), MIN_FOLLOW_SCALE)
		# Advance along the current straight segment; normalise by segment length so
		# the car always covers world-space at CAR_SPEED tiles/sec.
		car.progress = minf(car.progress + gd * CAR_SPEED * car.speed_scale / car.wp_seg_len, 1.0)
		# Linear interpolation — corner waypoints keep the car in its lane through turns.
		car.node.position = car.from_pos.lerp(car.to_pos, car.progress)
		_update_rotation(car, gd)

	# ── Route marker pulse (uses real delta, independent of game speed) ─────────
	# Animates emission energy on the glowing ring meshes — visible in full daylight
	# without adding any actual light to the scene.
	if not _route_markers.is_empty():
		_marker_time += delta
		var pulse : float = 1.2 + 1.8 * (0.5 + 0.5 * sin(_marker_time * TAU * 1.4))
		for i in _route_markers.size():
			var mat : StandardMaterial3D = _route_marker_mats[i]
			if mat != null and is_instance_valid(_route_markers[i]):
				mat.emission_energy_multiplier = pulse

# ── Movement ──────────────────────────────────────────────────────────────────

## Advance to the next waypoint in the pre-built list.
## When all waypoints are exhausted the car picks a new route (via
## _assign_new_route, which also calls _build_waypoints) and continues.
func _next_waypoint(car: Car) -> void:
	car.wp_index += 1

	# Route finished — pick a new destination and rebuild the waypoint list.
	if car.wp_index >= car.waypoints.size():
		_assign_new_route(car)   # sets car.path and calls _build_waypoints
		if car.waypoints.size() < 2:
			return   # no reachable route; car stays put
		car.wp_index = 1

	if car.wp_index >= car.waypoints.size():
		return

	car.from_pos   = car.to_pos
	car.to_pos     = car.waypoints[car.wp_index]
	car.cur        = car.wp_tiles[car.wp_index]
	car.wp_seg_len = maxf(car.from_pos.distance_to(car.to_pos), 0.01)
	car.tiles_driven += 1
	car.progress   = 0.0

	# Keep car.dir in sync — used by _compute_speed_scale and _is_pedestrian_ahead.
	var seg : Vector3 = car.to_pos - car.from_pos
	if absf(seg.x) > absf(seg.z):
		car.dir = Vector3i(1 if seg.x > 0.0 else -1, 0, 0)
	else:
		car.dir = Vector3i(0, 0, 1 if seg.z > 0.0 else -1)

## Build the flat waypoint list from car.path.
##
## For every straight run the only waypoint is the lane-centre of that tile.
## At every 90 degree turn an extra corner point is inserted — the exact intersection
## of the two lane-centre lines — so the car travels two short straight segments
## instead of any curve.  Formula:
##   dir_in along X  ->  corner_x = to_lc.x,  corner_z = lc.z
##   dir_in along Z  ->  corner_x = lc.x,     corner_z = to_lc.z
func _build_waypoints(car: Car) -> void:
	car.waypoints.clear()
	car.wp_tiles.clear()
	car.wp_is_junc.clear()

	var plen : int = car.path.size()
	if plen < 2:
		return

	for i in plen:
		var tile   : Vector3i = car.path[i]
		var dir_in : Vector3i
		if i > 0:
			dir_in = tile - car.path[i - 1]
		else:
			dir_in = car.path[1] - car.path[0]

		var cy : float   = float(TerrainMap.get_height(tile.x, tile.z))
		var lc : Vector3 = _lane_centre(tile, dir_in, cy)
		car.waypoints.append(lc)
		car.wp_tiles.append(tile)
		car.wp_is_junc.append(true)

		# Insert corner waypoint between this tile and the next when there is a turn.
		if i < plen - 1:
			var dir_out : Vector3i = car.path[i + 1] - tile
			if dir_out != dir_in and dir_out != -dir_in:
				var nxt   : Vector3i = car.path[i + 1]
				var cy_n  : float    = float(TerrainMap.get_height(nxt.x, nxt.z))
				var to_lc : Vector3  = _lane_centre(nxt, dir_out, cy_n)
				var cx    : float    = lc.x if dir_in.x == 0 else to_lc.x
				var cz    : float    = lc.z if dir_in.z == 0 else to_lc.z
				car.waypoints.append(Vector3(cx, (lc.y + to_lc.y) * 0.5, cz))
				car.wp_tiles.append(tile)
				car.wp_is_junc.append(false)


## World-space centre of the keep-right lane for a car travelling in 'dir' on 'tile'.
##
## Lane formula: right perpendicular of dir (90° CW) × LANE_WIDTH
##   dir(0,0,-1) North → right=(1,0,0) East   → cars on east half  ✓
##   dir(0,0, 1) South → right=(-1,0,0) West  → cars on west half  ✓
##   dir(1,0, 0) East  → right=(0,0,1) South  → cars on south half ✓
##   dir(-1,0,0) West  → right=(0,0,-1) North → cars on north half ✓
func _lane_centre(tile: Vector3i, dir: Vector3i, cy: float) -> Vector3:
	var cx : float = float(tile.x)
	var cz : float = float(tile.z)
	## Right-side perpendicular: rotate dir 90° clockwise in XZ plane
	var rx : float = -float(dir.z)
	var rz : float =  float(dir.x)
	return Vector3(
		cx + rx * LANE_WIDTH,
		cy + CAR_Y_LIFT,
		cz + rz * LANE_WIDTH
	)

## Smooth car steering — rotates toward the segment direction at most TURN_SPEED
## rad/s (game-time) so turns look physically plausible rather than snapping.
## The segment vector (to_pos - from_pos) gives the target angle directly; no
## curve tangent math is needed with the corner-waypoint approach.
func _update_rotation(car: Car, gd: float) -> void:
	if gd <= 0.0:
		return
	var travel : Vector3 = car.to_pos - car.from_pos
	var target_yaw : float
	if travel.length_squared() > 0.0001:
		target_yaw = atan2(travel.x, travel.z)
	else:
		target_yaw = atan2(float(car.dir.x), float(car.dir.z))
	var diff : float = fposmod(target_yaw - car.visual_yaw + PI, TAU) - PI
	car.visual_yaw     += clampf(diff, -gd * TURN_SPEED, gd * TURN_SPEED)
	car.node.rotation.y = car.visual_yaw

# ── Spawn / despawn ───────────────────────────────────────────────────────────
func _auto_spawn() -> void:
	## Target: 1 car per 5 road tiles, capped at MAX_CARS.
	var target : int = mini(MAX_CARS, _road_list.size() / 5)
	if _cars.size() < target:
		_spawn_car()

## Public — called by DebugOverlay buttons.
func spawn_car_debug() -> void:
	_spawn_car()

func clear_all_cars() -> void:
	for car : Car in _cars:
		if is_instance_valid(car.node):
			car.node.queue_free()
	_cars.clear()

func _spawn_car() -> void:
	if _road_list.size() < 2:
		return
	# Try to find a start tile, a reachable destination, and a clear spawn spot.
	for _attempt in 15:
		# Pick random start and destination — both must be road tiles.
		var start : Vector3i = _road_list[randi() % _road_list.size()]
		var dest  : Vector3i = _road_list[randi() % _road_list.size()]
		if dest == start:
			continue

		# BFS path — skip if no route exists (disconnected network segments).
		var path : Array = _find_path(start, dest)
		if path.size() < 2:
			continue

		# Determine initial travel direction from the first step of the path.
		var dir : Vector3i = Vector3i(path[1].x - path[0].x, 0, path[1].z - path[0].z)
		var cy  : float    = float(TerrainMap.get_height(start.x, start.z))
		var pos : Vector3  = _lane_centre(start, dir, cy)

		# Reject spawn position if another car is already too close.
		var too_close : bool = false
		for existing : Car in _cars:
			if is_instance_valid(existing.node) and existing.node.position.distance_to(pos) < SPAWN_MIN_GAP:
				too_close = true
				break
		if too_close:
			continue

		var col       : Color = CAR_COLOURS[randi() % CAR_COLOURS.size()]
		var scene_idx : int   = randi() % _car_scenes.size()

		var car        := Car.new()
		car.cur         = start
		car.dir         = dir
		car.color       = col
		car.model_name  = _car_model_names[scene_idx]
		car.path        = path
		car.start_tile  = start
		car.dest_tile   = dest
		car.start_name  = AddressManager.get_address_near_road(start)
		car.dest_name   = AddressManager.get_address_near_road(dest)
		car.visual_yaw  = atan2(float(dir.x), float(dir.z))

		# Build waypoints and initialise the first segment.
		_build_waypoints(car)
		if car.waypoints.size() < 2:
			continue
		car.wp_index   = 1
		car.from_pos   = car.waypoints[0]
		car.to_pos     = car.waypoints[1]
		car.wp_seg_len = maxf(car.from_pos.distance_to(car.to_pos), 0.01)
		car.progress   = 0.0

		car.node            = _make_car_node(_car_scenes[scene_idx], col)
		car.node.position   = car.from_pos
		car.node.rotation.y = car.visual_yaw
		add_child(car.node)
		_cars.append(car)
		return

# ── Visual ────────────────────────────────────────────────────────────────────
func _make_car_node(scene: PackedScene, color: Color) -> Node3D:
	if scene != null:
		var wrapper := Node3D.new()
		var inner   := scene.instantiate() as Node3D
		inner.scale    = Vector3(CAR_SCALE, CAR_SCALE, CAR_SCALE)
		inner.position = Vector3.ZERO
		wrapper.add_child(inner)
		_tint_recursive(wrapper, color)
		_add_headlights(wrapper)
		return wrapper

	# ── Fallback: tiny coloured box ───────────────────────────────────────────
	var node := Node3D.new()
	var mi   := MeshInstance3D.new()
	var box  := BoxMesh.new()
	box.size = Vector3(0.22, 0.10, 0.40)   # width, height, length
	mi.mesh  = box
	var mat  := StandardMaterial3D.new()
	mat.albedo_color = color
	mi.material_override = mat
	node.add_child(mi)
	return node

## Walk the GLB scene tree and apply part-specific materials.
##
## Uses a BLACKLIST approach so unknown node names (e.g. "glass", "windshield",
## "window") all receive the body-colour + glass-detection shader automatically.
##
## Excluded nodes (keep original atlas material):
##   wheel*  → dark rubber tyre (handled separately below)
##   grill   → keep original atlas (fire-truck / police livery)
##
## Everything else (body, door, glass, window, windshield, unknown …) receives
## the body shader: painted regions → car colour, glass UV regions → dark tint.
func _tint_recursive(node: Node, color: Color) -> void:
	if node is MeshInstance3D:
		var mi : MeshInstance3D = node as MeshInstance3D
		var n  : String         = mi.name.to_lower()

		if n.begins_with("wheel"):
			# ── Tyres: near-black matte rubber ───────────────────────────────
			var mat := StandardMaterial3D.new()
			mat.albedo_color = Color(0.07, 0.07, 0.07)
			mat.roughness    = 0.92
			mat.metallic     = 0.00
			mi.material_override = mat

		elif n == "grill":
			pass   # keep original atlas texture (fire-truck / police colours)

		else:
			# ── Everything else: body, door, glass, window, unknown ───────────
			# Shader detects glass UV regions from the preloaded colormap atlas
			# and renders them dark; all other UV regions use the car colour.
			if _colormap_tex != null and _body_shader != null:
				var smat := ShaderMaterial.new()
				smat.shader = _body_shader
				smat.set_shader_parameter("colormap",   _colormap_tex)
				smat.set_shader_parameter("body_color", color)
				smat.set_shader_parameter("roughness",  0.30)
				smat.set_shader_parameter("metallic",   0.10)
				mi.material_override = smat
			else:
				# Fallback when colormap not yet loaded (box sentinel, etc.)
				var mat := StandardMaterial3D.new()
				mat.albedo_color = color
				mat.roughness    = 0.30
				mat.metallic     = 0.10
				mi.material_override = mat

	for child in node.get_children():
		_tint_recursive(child, color)

# ── Headlights ────────────────────────────────────────────────────────────────

## Attach two SpotLight3D nodes to a car wrapper, positioned at the front
## (–Z is forward in GLB convention).  Lights start OFF; _update_headlights()
## toggles them each frame based on GameManager.is_night().
##
## Position values assume CAR_SCALE = 0.12 and a ≈ 4 m long car model:
##   The car's local +Z is its forward direction, so front-centre is at z = +0.22.
##   SpotLight3D emits along its own local –Z; rotating 180° around Y makes it face +Z (forward).
func _add_headlights(wrapper: Node3D) -> void:
	for side in [-1, 1]:   # –1 = left, +1 = right
		var hl := SpotLight3D.new()
		hl.name              = "Headlight"
		hl.position          = Vector3(side * 0.06, 0.03, 0.22)              # front of car
		hl.rotation_degrees  = Vector3(-8.0, 180.0 + side * -6.0, 0.0)      # face forward, tilt down, toe-out
		hl.light_color       = Color(1.00, 0.97, 0.88)           # warm white
		hl.light_energy      = 0.0                                # off at spawn
		hl.spot_range        = 4.0
		hl.spot_angle        = 22.0
		hl.spot_attenuation  = 1.2
		hl.shadow_enabled    = false   # performance: no per-car shadow casting
		wrapper.add_child(hl)

## Called once per frame from _process to sync headlight state with time-of-day.
## Checks only when the night/day boundary is actually crossed to avoid per-car
## node lookups every frame.
func _update_headlights(night: bool) -> void:
	if night == _headlights_on:
		return   # no change needed
	_headlights_on = night
	var energy : float = 2.2 if night else 0.0
	for car : Car in _cars:
		if not is_instance_valid(car.node):
			continue
		for child in car.node.get_children():
			if child is SpotLight3D:
				(child as SpotLight3D).light_energy = energy

# ── Pathfinding ───────────────────────────────────────────────────────────────

## BFS shortest path on the road graph.
## Returns an Array[Vector3i] from from_tile to to_tile (inclusive),
## or an empty array if no path exists.
func _find_path(from_tile: Vector3i, to_tile: Vector3i) -> Array:
	if from_tile == to_tile:
		return [from_tile]
	# came_from[tile] = the tile we came from; also serves as visited set.
	var came_from : Dictionary = { from_tile: from_tile }  # self-ref = start sentinel
	var queue     : Array      = [from_tile]
	while not queue.is_empty():
		var cur : Vector3i = queue.pop_front()
		for d : Vector3i in DIRS:
			var nb : Vector3i = cur + d
			if not _road_set.has(nb) or came_from.has(nb):
				continue
			came_from[nb] = cur
			if nb == to_tile:
				# Reconstruct path by walking came_from back to start.
				var path : Array = []
				var node : Vector3i = nb
				while node != from_tile:
					path.push_front(node)
					node = came_from[node]
				path.push_front(from_tile)
				return path
			queue.append(nb)
	return []   # no path found

## Pick a random reachable destination and store the route on the car.
## Called on first spawn and every time the car arrives at its destination.
func _assign_new_route(car: Car) -> void:
	if _road_list.is_empty():
		car.path = []
		return
	for _attempt in 8:
		var dest : Vector3i = _road_list[randi() % _road_list.size()]
		if dest == car.cur:
			continue
		var path : Array = _find_path(car.cur, dest)
		if path.size() >= 2:
			car.start_tile = car.cur
			car.dest_tile  = dest
			car.path       = path
			car.start_name = AddressManager.get_address_near_road(car.cur)
			car.dest_name  = AddressManager.get_address_near_road(dest)
			# Rebuild waypoint list for the new route.
			_build_waypoints(car)
			# Refresh blinking markers if this is the currently selected car.
			if car == _selected_car:
				_show_route_markers(car)
			return
	car.path = []   # give up — isolated tile or disconnected network

# ── Collision / awareness helpers ─────────────────────────────────────────────

## Car-following speed multiplier: returns [0, 1] based on gap to the car ahead.
## Pedestrian stopping is handled separately at the tile boundary (progress >= 1.0).
func _compute_speed_scale(car: Car) -> float:
	var dir3      : Vector3 = Vector3(car.dir.x, 0.0, car.dir.z)
	var min_scale : float   = 1.0

	for other : Car in _cars:
		if other == car or not is_instance_valid(other.node):
			continue
		var delta   : Vector3 = other.node.position - car.node.position
		# Project onto travel direction: positive = ahead, negative = behind.
		var ahead   : float   = delta.dot(dir3)
		# Lateral offset — ignore cars in the opposite lane (different lane centre).
		var lateral : float   = absf(delta.x * dir3.z - delta.z * dir3.x)
		if ahead > 0.0 and ahead < FOLLOW_DIST and lateral < 0.28:
			# Linear ramp: full speed at FOLLOW_DIST, zero at MIN_GAP.
			var sc : float = clampf((ahead - MIN_GAP) / (FOLLOW_DIST - MIN_GAP), 0.0, 1.0)
			min_scale = minf(min_scale, sc)

	return min_scale

## True if any citizen's node is within PED_STOP_RADIUS of the centre of the
## tile this car is about to enter.
func _is_pedestrian_ahead(car: Car) -> bool:
	var next_tile : Vector3i = car.cur + car.dir
	if not _road_set.has(next_tile):
		return false
	var cy        : float  = float(TerrainMap.get_height(next_tile.x, next_tile.z))
	var check_pos : Vector3 = _lane_centre(next_tile, car.dir, cy)
	for citizen : Object in AgentManager._citizens:
		if not is_instance_valid(citizen.node):
			continue
		if citizen.node.position.distance_to(check_pos) < PED_STOP_RADIUS:
			return true
	return false

## True when the next junction tile in the car's path has a red signal for
## the car's current direction of travel.  The car should hold at its current
## waypoint until the light changes.
func _is_red_light_ahead(car: Car) -> bool:
	# Look at the next waypoint tile.  Skip corner waypoints (same tile as
	# the current one) to find the actual upcoming road tile.
	var next_wp : int = car.wp_index + 1
	if next_wp >= car.wp_tiles.size():
		return false
	if not car.wp_is_junc[next_wp]:   # corner insert — skip one more
		next_wp += 1
	if next_wp >= car.wp_tiles.size():
		return false
	var next_tile : Vector3i = car.wp_tiles[next_wp]
	return TrafficLightManager.is_red_for(next_tile, car.dir)

## How many cardinal road neighbours does this tile have?  ≥3 = intersection.
func _junction_degree(tile: Vector3i) -> int:
	var n : int = 0
	for d : Vector3i in DIRS:
		if _road_set.has(tile + d):
			n += 1
	return n

# ── Click detection ───────────────────────────────────────────────────────────

## Returns the Car object closest to world_pos within radius, or null if none found.
## Used by builder.gd select-mode to handle car clicks.
func get_car_near(world_pos: Vector3, radius: float) -> Object:
	var best     : Object = null
	var best_d   : float  = radius
	for car : Car in _cars:
		if not is_instance_valid(car.node):
			continue
		var d : float = car.node.global_position.distance_to(world_pos)
		if d < best_d:
			best_d = d
			best   = car
	return best

## Direction string for info panel display.
static func dir_name(d: Vector3i) -> String:
	if d == Vector3i( 1, 0,  0): return "East →"
	if d == Vector3i(-1, 0,  0): return "West ←"
	if d == Vector3i( 0, 0,  1): return "South ↓"
	if d == Vector3i( 0, 0, -1): return "North ↑"
	return "—"

# ── Road graph ────────────────────────────────────────────────────────────────
func _rebuild_roads() -> void:
	_road_set.clear()
	_road_list.clear()
	if _builder == null:
		return
	var gm      : GridMap = _builder.gridmap
	var structs : Array   = _builder.structures
	for cell : Vector3i in gm.get_used_cells():
		var idx  : int     = gm.get_cell_item(cell)
		var flat : Vector3i = Vector3i(cell.x, 0, cell.z)
		if idx < 0 or idx >= structs.size():
			continue
		var fname : String = structs[idx].resource_path.get_file()
		if fname.begins_with("road-") or fname.begins_with("zebra-"):
			_road_set[flat] = true
			_road_list.append(flat)

	# Remove cars whose current tile is no longer a road.
	var to_remove : Array = []
	for car : Car in _cars:
		if not _road_set.has(car.cur):
			to_remove.append(car)
	for car : Car in to_remove:
		_cars.erase(car)
		if is_instance_valid(car.node):
			car.node.queue_free()

	# Invalidate routes for surviving cars — road network may have changed.
	# Each car will compute a fresh BFS route the next time it reaches a tile boundary.
	for car : Car in _cars:
		car.path = []

	# Rebuild address index so street names stay in sync with the new road layout.
	AddressManager.rebuild()

	# Spawn / remove traffic-light poles to match the new junction layout.
	TrafficLightManager.rebuild(_road_set)

	# Spawn / remove road signs (stop, speed-limit, street-name, one-way).
	RoadSignManager.rebuild(_road_set)

func _on_map_changed(_a = null, _b = null) -> void:
	call_deferred("_rebuild_roads")

# ── Car selection / route markers ─────────────────────────────────────────────

func _on_car_selected(car: Object) -> void:
	_selected_car = car as Car
	_marker_time  = 0.0
	_show_route_markers(_selected_car)

func _on_car_deselected() -> void:
	_selected_car = null
	_clear_route_markers()

## Show glowing route dots and endpoint rings for the selected car.
## Each waypoint in the pre-built list gets a dot, so the visualised
## path matches the exact route the car drives — corners included.
func _clear_route_markers() -> void:
	for m in _route_markers:
		if is_instance_valid(m):
			m.queue_free()
	_route_markers.clear()
	_route_marker_mats.clear()

func _show_route_markers(car: Car) -> void:
	_clear_route_markers()
	if car == null or car.waypoints.is_empty():
		return

	var wlen : int = car.waypoints.size()

	# Dot at every waypoint, coloured green -> cyan along the route.
	for i in wlen:
		var pos : Vector3 = car.waypoints[i]
		pos.y = pos.y - CAR_Y_LIFT + 0.10   # road surface height, not car-body height
		var gt  : float = float(i) / float(wlen - 1) if wlen > 1 else 0.0
		var col : Color = Color(0.20, 1.00, 0.40).lerp(Color(0.20, 0.70, 1.00), gt)
		_add_path_dot_at(pos, col)

	# Larger endpoint rings (departure = green, destination = cyan).
	_add_marker(car.start_tile, Color(0.20, 1.00, 0.40))
	_add_marker(car.dest_tile,  Color(0.20, 0.70, 1.00))

## Place a flat glowing ring (TorusMesh) on the tile adjacent to road_tile
## that contains a building, or on road_tile itself if no building is nearby.
## The ring uses an unshaded emissive material — it glows without adding scene light.
func _add_marker(road_tile: Vector3i, col: Color) -> void:
	var place : Vector3i = AddressManager.get_marker_tile(road_tile)
	var cy    : float    = float(TerrainMap.get_height(place.x, place.z))

	# ── Geometry: flat torus ring lying on the ground ─────────────────────────
	var ring := TorusMesh.new()
	ring.inner_radius   = 0.32
	ring.outer_radius   = 0.52
	ring.rings          = 24
	ring.ring_segments  = 12

	# ── Material: unshaded + emissive so it glows in any lighting condition ───
	var mat := StandardMaterial3D.new()
	mat.shading_mode               = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.emission_enabled           = true
	mat.emission                   = col
	mat.emission_energy_multiplier = 2.0
	mat.albedo_color               = Color(col.r, col.g, col.b, 0.90)
	mat.transparency               = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.cull_mode                  = BaseMaterial3D.CULL_DISABLED  # visible from below too

	var mesh_inst := MeshInstance3D.new()
	mesh_inst.mesh = ring
	mesh_inst.set_surface_override_material(0, mat)
	# TorusMesh default: ring lies in XZ plane (visible from above) — no rotation needed.
	mesh_inst.position = Vector3(float(place.x), cy + 0.08, float(place.z))

	add_child(mesh_inst)
	_route_markers.append(mesh_inst)
	_route_marker_mats.append(mat)

## Small flat glowing disc placed at an exact world position.
## Called by _show_route_markers with positions already sampled from the Bezier path,
## so dots follow the lane precisely including through corners.
func _add_path_dot_at(pos: Vector3, col: Color) -> void:
	var cyl := CylinderMesh.new()
	cyl.top_radius      = 0.06
	cyl.bottom_radius   = 0.06
	cyl.height          = 0.03
	cyl.radial_segments = 8
	cyl.rings           = 1

	var mat := StandardMaterial3D.new()
	mat.shading_mode               = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.emission_enabled           = true
	mat.emission                   = col
	mat.emission_energy_multiplier = 2.0
	cyl.surface_set_material(0, mat)

	var mi := MeshInstance3D.new()
	mi.mesh     = cyl
	mi.position = pos
	add_child(mi)
	_route_markers.append(mi)
	_route_marker_mats.append(mat)
