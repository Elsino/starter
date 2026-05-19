## WeatherManager.gd — Autoload singleton
##
## Spawns weather particles that follow the camera:
##   Spring (0) + Autumn (2) → rain streaks
##   Winter  (3)             → snow flakes
##
## Also places roof-snow caps on every building in winter.
## Two cap modes can be toggled via cycle_roof_snow_mode():
##   Mode 0 — flat white BoxMesh cap (procedural, instant)
##   Mode 1 — snow-pile look: cluster of small SphereMesh blobs around roof edge
##
## Public API:
##   cycle_roof_snow_mode() → String   (returns mode label)

extends Node

# ── Geometry / physics ────────────────────────────────────────────────────────
const EMIT_HALF   : float = 18.0   ## half-width of emission box in X and Z
const EMITTER_Y   : float = 7.0    ## height above camera for emitter origin

# ── Snow cap ──────────────────────────────────────────────────────────────────
const CAP_Y_OFF   : float = 0.66   ## world units above building tile base
const CAP_THICK   : float = 0.038
const CAP_COL     := Color(0.93, 0.96, 1.00, 0.94)

# ── Internal ──────────────────────────────────────────────────────────────────
var _rain_node   : GPUParticles3D = null
var _snow_node   : GPUParticles3D = null
var _caps        : Array          = []   ## Array[Node3D]
var _mode        : int            = 0    ## 0 = flat cap, 1 = blob pile
var _builder     : Node           = null

# ── Ready ─────────────────────────────────────────────────────────────────────
func _ready() -> void:
	EventBus.season_changed.connect(_on_season_changed)
	_rain_node = _make_rain()
	_snow_node = _make_snow()
	add_child(_rain_node)
	add_child(_snow_node)
	_rain_node.emitting = false
	_snow_node.emitting = false

# ── Follow camera each frame ──────────────────────────────────────────────────
func _process(_delta: float) -> void:
	var cam := get_viewport().get_camera_3d()
	if cam == null:
		return
	var cp    := cam.global_position
	var pivot := Vector3(cp.x, EMITTER_Y, cp.z)
	_rain_node.global_position = pivot
	_snow_node.global_position = pivot

# ── Season hook ───────────────────────────────────────────────────────────────
func _on_season_changed(_n: String, idx: int) -> void:
	_apply_season(idx)

func _apply_season(idx: int) -> void:
	match idx:
		0, 2:   ## Spring, Autumn → rain
			_rain_node.emitting = true
			_snow_node.emitting = false
			_clear_caps()
		3:      ## Winter → snow + roof caps
			_rain_node.emitting = false
			_snow_node.emitting = true
			_place_caps()
		_:      ## Summer
			_rain_node.emitting = false
			_snow_node.emitting = false
			_clear_caps()

# ── Public: cycle snow-cap visual mode ────────────────────────────────────────
func cycle_roof_snow_mode() -> String:
	_mode = (_mode + 1) % 2
	if GameManager.season == 3:
		_clear_caps()
		_place_caps()
	return ["Flat caps", "Blob pile"][_mode]

# ── Roof caps ─────────────────────────────────────────────────────────────────
func _place_caps() -> void:
	_clear_caps()
	if _builder == null:
		_builder = get_tree().get_first_node_in_group("builder")
	if _builder == null:
		return
	var structs : Array = _builder.structures
	for cell : Vector3i in BuildingManager.get_all_positions():
		var idx : int = BuildingManager.get_at(cell)
		if idx < 0 or idx >= structs.size():
			continue
		if not (structs[idx] is BuildingData):
			continue
		_add_cap(cell)

func _add_cap(cell: Vector3i) -> void:
	var cy  : float = float(TerrainMap.get_height(cell.x, cell.z))
	var base := Vector3(float(cell.x), cy + CAP_Y_OFF, float(cell.z))
	var root := Node3D.new()
	root.position = base

	if _mode == 0:
		## ── Mode 0: single flat slab ──────────────────────────────────────────
		var box := BoxMesh.new()
		box.size = Vector3(0.88, CAP_THICK, 0.88)
		var mi  := MeshInstance3D.new()
		mi.mesh = box
		mi.set_surface_override_material(0, _snow_mat(0.88))
		root.add_child(mi)
	else:
		## ── Mode 1: blob pile — 9 small spheres arranged in a 3×3 grid ───────
		for gx in 3:
			for gz in 3:
				var ox : float = (gx - 1) * 0.28
				var oz : float = (gz - 1) * 0.28
				var r  : float = randf_range(0.09, 0.13)
				var sp := SphereMesh.new()
				sp.radius          = r
				sp.height          = r * 2.0
				sp.radial_segments = 6
				sp.rings           = 3
				var mi2 := MeshInstance3D.new()
				mi2.mesh = sp
				mi2.position = Vector3(ox, r * 0.4, oz)
				mi2.set_surface_override_material(0, _snow_mat(r))
				root.add_child(mi2)

	add_child(root)
	_caps.append(root)

func _snow_mat(size: float) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.albedo_color  = CAP_COL
	mat.roughness     = 0.92
	mat.metallic      = 0.00
	if size < 0.5:   ## blobs are fully opaque
		mat.transparency = BaseMaterial3D.TRANSPARENCY_DISABLED
	else:
		mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	return mat

func _clear_caps() -> void:
	for c in _caps:
		if is_instance_valid(c):
			c.queue_free()
	_caps.clear()

# ── Rain particle setup ───────────────────────────────────────────────────────
func _make_rain() -> GPUParticles3D:
	var p            := GPUParticles3D.new()
	p.amount          = 900
	p.lifetime        = 1.1
	p.one_shot        = false
	p.explosiveness   = 0.0
	p.randomness      = 0.15
	p.local_coords    = true   ## stays centred on the emitter as camera moves

	var mat                        := ParticleProcessMaterial.new()
	mat.emission_shape              = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	mat.emission_box_extents        = Vector3(EMIT_HALF, 0.05, EMIT_HALF)
	mat.direction                   = Vector3(0.06, -1.0, 0.0)
	mat.spread                      = 2.0
	mat.gravity                     = Vector3(0.0, -22.0, 0.0)
	mat.initial_velocity_min        = 14.0
	mat.initial_velocity_max        = 18.0
	mat.scale_min                   = 1.0
	mat.scale_max                   = 1.0
	mat.color                       = Color(0.70, 0.82, 1.0, 0.45)
	p.process_material = mat

	var mesh            := CylinderMesh.new()
	mesh.top_radius      = 0.004
	mesh.bottom_radius   = 0.004
	mesh.height          = 0.20
	mesh.radial_segments = 4
	mesh.rings           = 1
	var mmat             := StandardMaterial3D.new()
	mmat.albedo_color     = Color(0.70, 0.82, 1.0, 0.45)
	mmat.transparency     = BaseMaterial3D.TRANSPARENCY_ALPHA
	mmat.shading_mode     = BaseMaterial3D.SHADING_MODE_UNSHADED
	mmat.cull_mode        = BaseMaterial3D.CULL_DISABLED
	mesh.surface_set_material(0, mmat)
	p.draw_pass_1 = mesh
	return p

# ── Snow particle setup ───────────────────────────────────────────────────────
func _make_snow() -> GPUParticles3D:
	var p             := GPUParticles3D.new()
	p.amount           = 450
	p.lifetime         = 5.0
	p.one_shot         = false
	p.explosiveness    = 0.0
	p.randomness       = 0.60
	p.local_coords     = true

	var mat                        := ParticleProcessMaterial.new()
	mat.emission_shape              = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	mat.emission_box_extents        = Vector3(EMIT_HALF, 0.05, EMIT_HALF)
	mat.direction                   = Vector3(0.0, -1.0, 0.0)
	mat.spread                      = 28.0
	mat.gravity                     = Vector3(0.0, -1.4, 0.0)
	mat.initial_velocity_min        = 0.3
	mat.initial_velocity_max        = 1.6
	mat.scale_min                   = 0.05
	mat.scale_max                   = 0.13
	mat.turbulence_enabled          = true
	mat.turbulence_noise_strength   = 0.6
	mat.turbulence_noise_scale      = 3.0
	mat.color                       = Color(0.94, 0.97, 1.0, 0.88)
	p.process_material = mat

	var sphere              := SphereMesh.new()
	sphere.radius            = 0.5
	sphere.height            = 1.0
	sphere.radial_segments   = 4
	sphere.rings             = 2
	var mmat                 := StandardMaterial3D.new()
	mmat.albedo_color         = Color(0.94, 0.97, 1.0, 0.88)
	mmat.transparency         = BaseMaterial3D.TRANSPARENCY_ALPHA
	mmat.shading_mode         = BaseMaterial3D.SHADING_MODE_UNSHADED
	sphere.surface_set_material(0, mmat)
	p.draw_pass_1 = sphere
	return p

## Re-place caps after a save/load rebuild.
func rebuild() -> void:
	if GameManager.season == 3:
		_place_caps()
