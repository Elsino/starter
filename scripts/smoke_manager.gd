## SmokeManager.gd — Autoload singleton
##
## Spawns a rising smoke GPUParticles3D emitter above every placed industrial
## building.  Smoke is active only during working hours (T_WORK_START–T_WORK_END)
## and while the game is not paused.
##
## Call rebuild() after a save/load to re-create emitters from the live map.

extends Node

# ── Working-hours window (mirrors agent_manager.gd constants) ─────────────────
const T_WORK_START : float = 0.35
const T_WORK_END   : float = 0.70

# ── Chimney tip offset above the building tile base ───────────────────────────
const CHIMNEY_Y    : float = 0.95   ## approximate tip height in world units
const CHIMNEY_X    : float = 0.18   ## X offset places smoke over the chimney model

# ── Internal ──────────────────────────────────────────────────────────────────
var _emitters : Dictionary = {}   ## Vector3i → GPUParticles3D
var _active   : bool       = false
var _builder  : Node       = null

# ── Ready ─────────────────────────────────────────────────────────────────────
func _ready() -> void:
	EventBus.building_placed.connect(_on_building_placed)
	EventBus.building_demolished.connect(_on_building_demolished)

# ── Per-frame: toggle emitters at work-hour boundary ─────────────────────────
func _process(_delta: float) -> void:
	if GameManager.is_paused:
		if _active:
			_set_all_emitting(false)
		return
	var t    : float = GameManager.get_time_of_day()
	var work : bool  = t >= T_WORK_START and t <= T_WORK_END
	if work != _active:
		_active = work
		_set_all_emitting(_active)

# ── Building events ───────────────────────────────────────────────────────────
func _on_building_placed(structure_index: int, grid_pos: Vector3i) -> void:
	if not _is_industrial(structure_index):
		return
	_spawn_emitter(grid_pos)

func _on_building_demolished(grid_pos: Vector3i) -> void:
	if not _emitters.has(grid_pos):
		return
	var e = _emitters[grid_pos]
	if is_instance_valid(e):
		e.queue_free()
	_emitters.erase(grid_pos)

# ── Public: rebuild after save/load ──────────────────────────────────────────
func rebuild() -> void:
	for e in _emitters.values():
		if is_instance_valid(e):
			e.queue_free()
	_emitters.clear()
	if _builder == null:
		_builder = get_tree().get_first_node_in_group("builder")
	if _builder == null:
		return
	var structs : Array = _builder.structures
	for cell : Vector3i in BuildingManager.get_all_positions():
		var idx : int = BuildingManager.get_at(cell)
		if idx < 0 or idx >= structs.size():
			continue
		if _is_industrial(idx):
			_spawn_emitter(cell)

# ── Helpers ───────────────────────────────────────────────────────────────────
func _is_industrial(structure_index: int) -> bool:
	if _builder == null:
		_builder = get_tree().get_first_node_in_group("builder")
	if _builder == null:
		return false
	var structs : Array = _builder.structures
	if structure_index < 0 or structure_index >= structs.size():
		return false
	var s = structs[structure_index]
	if not (s is BuildingData):
		return false
	return (s as BuildingData).category == "industrial"

func _set_all_emitting(on: bool) -> void:
	for e in _emitters.values():
		if is_instance_valid(e):
			(e as GPUParticles3D).emitting = on

func _spawn_emitter(cell: Vector3i) -> void:
	var cy : float = float(TerrainMap.get_height(cell.x, cell.z))

	var p               := GPUParticles3D.new()
	p.amount             = 28
	p.lifetime           = 4.0
	p.one_shot           = false
	p.explosiveness      = 0.0
	p.randomness         = 0.55
	p.local_coords       = false
	p.emitting           = _active

	var mat                       := ParticleProcessMaterial.new()
	mat.emission_shape             = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	mat.emission_sphere_radius     = 0.025
	mat.direction                  = Vector3(0.0, 1.0, 0.0)
	mat.spread                     = 14.0
	mat.gravity                    = Vector3(0.0, 0.18, 0.0)
	mat.initial_velocity_min       = 0.25
	mat.initial_velocity_max       = 0.60
	mat.scale_min                  = 0.07
	mat.scale_max                  = 0.20
	mat.turbulence_enabled         = true
	mat.turbulence_noise_strength  = 0.4
	mat.turbulence_noise_scale     = 2.5
	mat.color_ramp                 = _smoke_ramp()
	p.process_material = mat

	var sphere              := SphereMesh.new()
	sphere.radius            = 0.5
	sphere.height            = 1.0
	sphere.radial_segments   = 6
	sphere.rings             = 3
	var mmat                 := StandardMaterial3D.new()
	mmat.albedo_color         = Color(0.60, 0.60, 0.60, 0.75)
	mmat.transparency         = BaseMaterial3D.TRANSPARENCY_ALPHA
	mmat.shading_mode         = BaseMaterial3D.SHADING_MODE_UNSHADED
	sphere.surface_set_material(0, mmat)
	p.draw_pass_1 = sphere

	p.position = Vector3(float(cell.x) + CHIMNEY_X, cy + CHIMNEY_Y, float(cell.z))
	add_child(p)
	_emitters[cell] = p

func _smoke_ramp() -> GradientTexture1D:
	var grad  := Gradient.new()
	grad.set_color(0, Color(0.52, 0.52, 0.52, 0.80))
	grad.add_point(1.0, Color(0.78, 0.78, 0.78, 0.00))
	var tex   := GradientTexture1D.new()
	tex.gradient = grad
	return tex
