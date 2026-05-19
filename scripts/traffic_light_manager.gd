## TrafficLightManager.gd — Autoload singleton
##
## Spawns a traffic-light pole at every 3-way and 4-way road junction.
## The pole has three coloured bulbs (red / yellow / green) that cycle on a
## fixed timer driven by game-speed.  Cars query is_red_for() each frame to
## decide whether to stop before entering a junction tile.
##
## Signal phases (one full cycle = 18 game-seconds at 1x):
##   Phase 0 — NS green  (8 s)
##   Phase 1 — NS yellow (2 s)
##   Phase 2 — EW green  (8 s)
##   Phase 3 — EW yellow (2 s)
## "NS" = cars moving North or South;  "EW" = cars moving East or West.
extends Node

# ── Timing (game-seconds at 1x speed) ────────────────────────────────────────
const GREEN_TIME  : float = 8.0
const YELLOW_TIME : float = 2.0
const PHASE_TIMES : Array[float] = [GREEN_TIME, YELLOW_TIME, GREEN_TIME, YELLOW_TIME]

# ── Pole geometry (world units; 1 unit ≈ 9 m in this project) ────────────────
const POLE_RADIUS  : float = 0.022   ## thin steel pole
const POLE_HEIGHT  : float = 0.48   ## ≈ 4 m real-world height
const HOUSING_W    : float = 0.09   ## width  of the light housing box
const HOUSING_H    : float = 0.21   ## height of the light housing box
const HOUSING_D    : float = 0.06   ## depth  of the light housing box
const BULB_RADIUS  : float = 0.030  ## radius of each coloured sphere
## Corner offset from tile centre — places pole on the pavement, not the lane.
const CORNER_OFF   : float = 0.42

# ── Colours ───────────────────────────────────────────────────────────────────
const COL_RED    := Color(1.00, 0.06, 0.06)
const COL_YELLOW := Color(1.00, 0.78, 0.00)
const COL_GREEN  := Color(0.06, 1.00, 0.15)
const COL_OFF    := Color(0.10, 0.10, 0.10)
const EMIT_ON    : float = 4.0
const EMIT_OFF   : float = 0.0

# ── Cardinal directions (used for neighbour counting) ─────────────────────────
const DIRS : Array[Vector3i] = [
	Vector3i( 1, 0,  0), Vector3i(-1, 0,  0),
	Vector3i( 0, 0,  1), Vector3i( 0, 0, -1),
]

# ── Internal junction record ──────────────────────────────────────────────────
class Junction:
	var tile  : Vector3i
	var node  : Node3D
	var phase : int   = 0   ## 0=NS green, 1=NS yellow, 2=EW green, 3=EW yellow
	var timer : float = 0.0
	var mats  : Array = []  ## Array[StandardMaterial3D] — [red, yellow, green]
	var omnis : Array = []  ## Array[OmniLight3D]        — [red, yellow, green]

var _junctions : Dictionary = {}   ## Vector3i → Junction

# ── Road rebuild hook ─────────────────────────────────────────────────────────

## Called by TrafficManager._rebuild_roads() whenever the road network changes.
## Removes all old poles and respawns them at every qualifying junction.
func rebuild(road_set: Dictionary) -> void:
	for j : Junction in _junctions.values():
		if is_instance_valid(j.node):
			j.node.queue_free()
	_junctions.clear()

	for tile : Vector3i in road_set:
		var n : int = 0
		for d : Vector3i in DIRS:
			if road_set.has(tile + d):
				n += 1
		if n >= 4:   ## traffic lights only at 4-way crossroads; stop signs handle T-junctions
			_spawn_junction(tile)

# ── Per-frame update ──────────────────────────────────────────────────────────
func _process(delta: float) -> void:
	if GameManager.is_paused:
		return
	var gd : float = delta * GameManager.get_speed()
	for j : Junction in _junctions.values():
		j.timer += gd
		if j.timer >= PHASE_TIMES[j.phase]:
			j.timer -= PHASE_TIMES[j.phase]
			j.phase  = (j.phase + 1) % 4
			_update_visuals(j)

# ── Public API ────────────────────────────────────────────────────────────────

## Returns true when a car travelling in direction `dir` must stop before
## entering `tile`.  Called by TrafficManager before each waypoint advance.
func is_red_for(tile: Vector3i, dir: Vector3i) -> bool:
	if not _junctions.has(tile):
		return false
	var j  : Junction = _junctions[tile]
	var ns : bool     = dir.z != 0   ## true for North / South movement
	match j.phase:
		0: return not ns   ## NS green  → EW cars stopped
		1: return not ns   ## NS yellow → EW cars still stopped
		2: return ns       ## EW green  → NS cars stopped
		3: return ns       ## EW yellow → NS cars still stopped
	return false

# ── Spawn helpers ─────────────────────────────────────────────────────────────
func _spawn_junction(tile: Vector3i) -> void:
	var j        := Junction.new()
	j.tile        = tile
	## Stagger phase and timer so junctions aren't all in sync.
	j.phase       = randi() % 4
	j.timer       = randf() * PHASE_TIMES[j.phase]

	var pole_data : Array = _make_pole(tile)
	j.node        = pole_data[0]
	j.mats        = pole_data[1]
	j.omnis       = pole_data[2]

	add_child(j.node)
	_junctions[tile] = j
	_update_visuals(j)

## Builds the 3D pole node tree.  Returns [Node3D, mats_array, omnis_array].
func _make_pole(tile: Vector3i) -> Array:
	var cy   : float   = float(TerrainMap.get_height(tile.x, tile.z))
	var root := Node3D.new()
	root.name = "TrafficLight_%d_%d" % [tile.x, tile.z]
	## Offset to the +X +Z corner of the tile (pavement, not lane).
	root.position = Vector3(float(tile.x) + CORNER_OFF, cy, float(tile.z) + CORNER_OFF)

	# ── Vertical pole ─────────────────────────────────────────────────────────
	var cyl := CylinderMesh.new()
	cyl.top_radius      = POLE_RADIUS
	cyl.bottom_radius   = POLE_RADIUS
	cyl.height          = POLE_HEIGHT
	cyl.radial_segments = 8
	cyl.rings           = 1
	var pole_mat := StandardMaterial3D.new()
	pole_mat.albedo_color = Color(0.14, 0.14, 0.14)
	pole_mat.roughness    = 0.85
	pole_mat.metallic     = 0.20
	cyl.surface_set_material(0, pole_mat)
	var pole_mi := MeshInstance3D.new()
	pole_mi.mesh     = cyl
	pole_mi.position = Vector3(0.0, POLE_HEIGHT * 0.5, 0.0)
	root.add_child(pole_mi)

	# ── Housing box ───────────────────────────────────────────────────────────
	var box := BoxMesh.new()
	box.size = Vector3(HOUSING_W, HOUSING_H, HOUSING_D)
	var box_mat := StandardMaterial3D.new()
	box_mat.albedo_color = Color(0.10, 0.10, 0.10)
	box_mat.roughness    = 0.80
	box.surface_set_material(0, box_mat)
	var box_mi := MeshInstance3D.new()
	box_mi.mesh     = box
	box_mi.position = Vector3(0.0, POLE_HEIGHT + HOUSING_H * 0.5, 0.0)
	root.add_child(box_mi)

	# ── Three bulbs: red (top) · yellow (middle) · green (bottom) ────────────
	var bulb_cols  : Array[Color]  = [COL_RED, COL_YELLOW, COL_GREEN]
	## Vertical offsets within the housing (positive = up)
	var offsets    : Array[float]  = [HOUSING_H * 0.30, 0.0, -HOUSING_H * 0.30]
	var mats  : Array = []
	var omnis : Array = []

	for b in 3:
		var sphere := SphereMesh.new()
		sphere.radius          = BULB_RADIUS
		sphere.height          = BULB_RADIUS * 2.0
		sphere.radial_segments = 8
		sphere.rings           = 4

		var mat := StandardMaterial3D.new()
		mat.albedo_color           = COL_OFF
		mat.emission_enabled       = true
		mat.emission               = COL_OFF
		mat.emission_energy_multiplier = EMIT_OFF
		sphere.surface_set_material(0, mat)
		mats.append(mat)

		var mi := MeshInstance3D.new()
		mi.mesh     = sphere
		## Bulbs face the road: protrude slightly out the front face of the housing.
		mi.position = Vector3(
			0.0,
			POLE_HEIGHT + HOUSING_H * 0.5 + offsets[b],
			HOUSING_D * 0.5 + BULB_RADIUS * 0.5
		)
		root.add_child(mi)

		## Small point light — gives a soft coloured glow to surrounding road.
		var omni := OmniLight3D.new()
		omni.light_color    = bulb_cols[b]
		omni.light_energy   = 0.0
		omni.omni_range     = 0.70
		omni.shadow_enabled = false
		omni.position       = mi.position
		root.add_child(omni)
		omnis.append(omni)

	return [root, mats, omnis]

# ── Visual update ─────────────────────────────────────────────────────────────

## Called whenever the phase changes. Lights up the correct bulb; dims the rest.
## The pole shows the state for the NS axis (cars going N or S).
##   Phase 0 (NS green)  → green bulb on
##   Phase 1 (NS yellow) → yellow bulb on
##   Phase 2 (EW green)  → red bulb on  (NS is stopped)
##   Phase 3 (EW yellow) → red bulb on  (NS still stopped)
func _update_visuals(j: Junction) -> void:
	var active : int   ## index of the lit bulb: 0=red, 1=yellow, 2=green
	match j.phase:
		0: active = 2   ## NS green
		1: active = 1   ## NS yellow
		2: active = 0   ## NS red
		3: active = 0   ## NS red
		_: active = 0

	var on_cols : Array[Color] = [COL_RED, COL_YELLOW, COL_GREEN]
	for b in 3:
		var mat  : StandardMaterial3D = j.mats[b]
		var omni : OmniLight3D        = j.omnis[b]
		if b == active:
			mat.albedo_color           = on_cols[b]
			mat.emission               = on_cols[b]
			mat.emission_energy_multiplier = EMIT_ON
			omni.light_energy          = 1.2
		else:
			mat.albedo_color           = COL_OFF
			mat.emission               = COL_OFF
			mat.emission_energy_multiplier = EMIT_OFF
			omni.light_energy          = 0.0
