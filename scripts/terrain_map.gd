## TerrainMap.gd — Autoload singleton
##
## Infinite chunked terrain with smooth continuous height interpolation,
## 3-level LOD, and texture-splatting shader.
##
## Architecture
## ────────────
## • No stored height array — heights are sampled live from FastNoiseLite.
## • The map is divided into CHUNK_CELLS × CHUNK_CELLS cell chunks.
## • _process() tracks which chunk the camera is in; newly visible chunks
##   are queued and built CHUNKS_PER_FRAME per frame to avoid stutter.
## • Chunks too far from the camera are freed automatically.
##
## Mesh generation
## ───────────────
## • Each chunk is a shared-vertex grid (indexed, LOD0 = 33×33 verts).
## • Vertex Y is continuous noise × MAX_H — no discrete staircase levels.
## • generate_normals() averages across shared vertices → smooth shading.
## • No cliff walls; slopes handle elevation changes naturally.
##
## LOD levels (Chebyshev distance in chunks from camera)
## ──────────────────────────────────────────────────────
##   LOD 0  (dist ≤ LOD0_RADIUS) : step = 1 cell,  33×33 vertex grid
##   LOD 1  (dist ≤ LOD1_RADIUS) : step = 2 cells, 17×17 vertex grid
##   LOD 2  (dist ≤ LOAD_RADIUS) : step = 4 cells,  9×9  vertex grid
##
## Public API (used by builder.gd and hud.gd — unchanged)
## ────────────────────────────────────────────────────────
##   get_height(wx, wz)            → 0 / 1 / 2
##   get_cost_multiplier(wx, wz)   → 1.0 / 1.25 / 1.5
##   get_terrain_name(wx, wz)      → "Plains" / "Hills" / "Highland"
##   generate(seed)                → reseed + clear all chunks
extends Node

## Master switch — set false to use a flat ground plane and skip all noise/chunk code.
## Change back to true at any time to restore hills; no other file changes needed.
const TERRAIN_ENABLED : bool = false

# ── Chunk / LOD constants ─────────────────────────────────────────────────────
const CHUNK_CELLS      : int   = 32
const CELL_SIZE        : float = 1.0
const CHUNK_WORLD      : float = CHUNK_CELLS * CELL_SIZE

const LOD0_RADIUS      : int   = 5
const LOD1_RADIUS      : int   = 9
const LOAD_RADIUS      : int   = 14
const UNLOAD_RADIUS    : int   = 16
const CHUNKS_PER_FRAME : int   = 4

# ── Continuous height ─────────────────────────────────────────────────────────
## Heights cluster around each tier's integer value with only ±MICRO variation.
## h=0 → [-MICRO, +MICRO], h=1 → [1-MICRO, 1+MICRO], h=2 → [2-MICRO, 2+MICRO].
## This limits the depth of any flatten_cell() cut to at most MICRO units,
## preventing the sunken-pit appearance when roads are placed.
const MICRO : float = 0.12

## How many cells outside a flat structure the slope blends over.
## 2 gives a 1-cell transition zone at half-weight (pulls terrain to h±0.06),
## preventing pavement/road edge clipping without visible pits.
const FLAT_RAMP : int = 2

# ── Texture tile scale ────────────────────────────────────────────────────────
## UV = world_pos × TILE_SCALE → one texture tile per (1/TILE_SCALE) world units.
const TILE_SCALE : float = 0.2

# ── Game data (discrete 0/1/2 mapping for gameplay) ──────────────────────────
const COST_MULT  : Array[float]  = [1.0, 1.25, 1.5]
const LEVEL_NAME : Array[String] = ["Plains", "Hills", "Highland"]

# ── Runtime state ─────────────────────────────────────────────────────────────
var _noise          : FastNoiseLite
var _terrain_mat    : ShaderMaterial   ## shared across all chunks
var _chunks         : Dictionary = {}
var _pending        : Array      = []
var _pending_set    : Dictionary = {}
var _camera         : Camera3D   = null
var _last_cam_chunk : Vector2i   = Vector2i(-99999, -99999)

## Cells that have been flattened by a placed structure.
## Key: Vector2i(gix, giz)  Value: float Y (= h - 0.002, just below tile bottom)
var _flat_cells     : Dictionary = {}

# ── Lifecycle ─────────────────────────────────────────────────────────────────
func _ready() -> void:
	if not TERRAIN_ENABLED:
		_spawn_flat_ground()
		return
	_noise = FastNoiseLite.new()
	_noise.noise_type      = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
	_noise.frequency       = 0.028
	_noise.fractal_octaves = 2

	_build_material()
	generate()

## Spawns a single large flat quad when TERRAIN_ENABLED = false.
func _spawn_flat_ground() -> void:
	var plane      := PlaneMesh.new()
	plane.size     = Vector2(2000.0, 2000.0)
	var mat        := StandardMaterial3D.new()
	mat.albedo_color = Color(0.36, 0.50, 0.26)   ## soft grass green
	mat.roughness    = 0.95
	plane.material   = mat
	var mi           := MeshInstance3D.new()
	mi.mesh          = plane
	mi.position      = Vector3(0.0, -0.02, 0.0)  ## just below Y=0 grid level
	add_child(mi)

func _build_material() -> void:
	_terrain_mat = ShaderMaterial.new()
	_terrain_mat.shader = load("res://shaders/terrain.gdshader") as Shader

	var T := "res://textures/terrain/"
	_terrain_mat.set_shader_parameter("tex_grass",  _load_tex(T + "Grass001_1K-JPG_Color.jpg"))
	_terrain_mat.set_shader_parameter("tex_dirt",   _load_tex(T + "Ground037_1K-JPG_Color.jpg"))
	_terrain_mat.set_shader_parameter("tex_rock",   _load_tex(T + "Rock022_1K-JPG_Color.jpg"))
	_terrain_mat.set_shader_parameter("tex_snow",   _load_tex(T + "Snow007A_1K-JPG_Color.jpg"))
	_terrain_mat.set_shader_parameter("norm_grass", _load_tex(T + "Grass001_1K-JPG_NormalGL.jpg"))
	_terrain_mat.set_shader_parameter("norm_dirt",  _load_tex(T + "Ground037_1K-JPG_NormalGL.jpg"))
	_terrain_mat.set_shader_parameter("norm_rock",  _load_tex(T + "Rock022_1K-JPG_NormalGL.jpg"))

func _load_tex(path: String) -> Texture2D:
	var t : Texture2D = load(path)
	if t == null:
		push_error("TerrainMap: missing texture %s" % path)
	return t

func _process(_delta: float) -> void:
	if not TERRAIN_ENABLED:
		return
	if _camera == null:
		var b := get_tree().get_first_node_in_group("builder")
		if b and b.get("view_camera"):
			_camera = b.view_camera
		return

	var cp  : Vector3  = _camera.global_position
	var cck : Vector2i = Vector2i(
		int(floor(cp.x / CHUNK_WORLD)),
		int(floor(cp.z / CHUNK_WORLD))
	)
	if cck != _last_cam_chunk:
		_last_cam_chunk = cck
		_schedule_chunks(cck)

	var built : int = 0
	while not _pending.is_empty() and built < CHUNKS_PER_FRAME:
		var entry : Array    = _pending.pop_front()
		var cpos  : Vector2i = entry[0]
		var lod   : int      = entry[1]
		_pending_set.erase(cpos)
		if not _chunks.has(cpos):
			_build_chunk(cpos, lod)
		built += 1

# ── Chunk scheduling ──────────────────────────────────────────────────────────

func _schedule_chunks(cam_ck: Vector2i) -> void:
	for cpos : Vector2i in _chunks.keys().duplicate():
		if _cdist(cpos, cam_ck) > UNLOAD_RADIUS:
			_free_chunk(cpos)

	for r in range(LOAD_RADIUS + 1):
		for cx in range(cam_ck.x - r, cam_ck.x + r + 1):
			for cz in range(cam_ck.y - r, cam_ck.y + r + 1):
				var cpos := Vector2i(cx, cz)
				var dist := _cdist(cpos, cam_ck)
				if dist != r:
					continue
				if dist > LOAD_RADIUS:
					continue
				var lod : int = _lod(dist)
				if _chunks.has(cpos):
					if _chunks[cpos]["lod"] == lod:
						continue
					_free_chunk(cpos)
				if not _pending_set.has(cpos):
					_pending.append([cpos, lod])
					_pending_set[cpos] = true

func _cdist(a: Vector2i, b: Vector2i) -> int:
	return maxi(absi(a.x - b.x), absi(a.y - b.y))

func _lod(dist: int) -> int:
	if dist <= LOD0_RADIUS: return 0
	if dist <= LOD1_RADIUS: return 1
	return 2

func _free_chunk(cpos: Vector2i) -> void:
	if _chunks.has(cpos):
		var mi : MeshInstance3D = _chunks[cpos]["mesh"]
		if is_instance_valid(mi):
			mi.queue_free()
		_chunks.erase(cpos)

func _clear_all() -> void:
	for cpos : Vector2i in _chunks.keys():
		_free_chunk(cpos)
	_chunks.clear()
	_pending.clear()
	_pending_set.clear()

# ── Public API ────────────────────────────────────────────────────────────────

func get_height(world_x: int, world_z: int) -> int:
	if not TERRAIN_ENABLED:
		return 0
	## If this cell has been explicitly flattened (road/pavement/slope-end),
	## return that flat height so the cursor and neighbour lookups stay consistent.
	var key := Vector2i(world_x, world_z)
	if _flat_cells.has(key):
		return roundi(_flat_cells[key])   ## _flat_cells stores float(h)-0.002; roundi → h
	return _sample(floorf(float(world_x) / CELL_SIZE),
				   floorf(float(world_z) / CELL_SIZE))

func get_cost_multiplier(world_x: int, world_z: int) -> float:
	return COST_MULT[get_height(world_x, world_z)]

func get_terrain_name(world_x: int, world_z: int) -> String:
	return LEVEL_NAME[get_height(world_x, world_z)]

func generate(seed_val: int = -1) -> void:
	if not TERRAIN_ENABLED:
		return
	_noise.seed = seed_val if seed_val >= 0 else randi()
	_flat_cells.clear()   ## new terrain — wipe all structure-flattened cells
	_clear_all()
	_last_cam_chunk = Vector2i(-99999, -99999)

# ── Noise & height sampling ───────────────────────────────────────────────────

func _raw_noise(gix: float, giz: float) -> float:
	return (_noise.get_noise_2d(gix, giz) + 1.0) * 0.5

## Continuous visual Y for a grid position (used by mesh builder).
##
## Each noise value is mapped to its tier (0/1/2), then the within-tier
## position is used to add a small ±MICRO variation around the integer base.
## This keeps terrain per-tier very flat (±0.12) while still allowing
## natural-looking micro-relief, and ensures flatten_cell() never digs more
## than MICRO units — no pits or trenches around roads.
func _continuous_height(gix: float, giz: float) -> float:
	var n  : float = _raw_noise(gix, giz)
	var h  : int   = _n_to_h(n)
	# Normalise noise within its tier range → −1 … +1
	const TIER_LO : Array[float] = [0.0,  0.53, 0.74]
	const TIER_HI : Array[float] = [0.53, 0.74, 1.0 ]
	var t : float = ((n - TIER_LO[h]) / (TIER_HI[h] - TIER_LO[h])) * 2.0 - 1.0
	return float(h) + t * MICRO

## Discrete gameplay tier: 0 = Plains, 1 = Hills, 2 = Highland.
func _n_to_h(n: float) -> int:
	if n > 0.74: return 2
	if n > 0.53: return 1
	return 0

func _sample(gix: float, giz: float) -> int:
	return _n_to_h(_raw_noise(gix, giz))

# ── Terrain flattening (public API called by builder.gd) ─────────────────────

## Mark a grid cell as flattened by a placed structure.
## h is the GridMap Y tier (0/1/2); flat Y is set to h-0.002 (just below tile).
## Rebuilds the up to 4 chunks whose corner vertices touch this cell immediately.
func flatten_cell(gix: int, giz: int, h: int) -> void:
	if not TERRAIN_ENABLED:
		return
	var key     := Vector2i(gix, giz)
	var flat_y  := float(h) - 0.002
	if _flat_cells.get(key, -999.0) == flat_y:
		return
	_flat_cells[key] = flat_y
	_rebuild_affected_chunks(gix, giz)

## Flatten a cell to an arbitrary float Y (used by slope tiles for the high end).
## Unlike flatten_cell(), accepts any float — not just integer tier levels.
func flatten_cell_y(gix: int, giz: int, y: float) -> void:
	if not TERRAIN_ENABLED:
		return
	var key := Vector2i(gix, giz)
	if _flat_cells.get(key, -999.0) == y:
		return
	_flat_cells[key] = y
	_rebuild_affected_chunks(gix, giz)

## Returns the continuous float terrain surface height at the centre of a grid cell.
## Considers _flat_cells so slope high-ends are reflected correctly.
func get_surface_y(world_x: int, world_z: int) -> float:
	if not TERRAIN_ENABLED:
		return -0.002
	## Average the four corner vertices (each respects flat_cells).
	var h00 := _vertex_height(world_x,     world_z)
	var h10 := _vertex_height(world_x + 1, world_z)
	var h01 := _vertex_height(world_x,     world_z + 1)
	var h11 := _vertex_height(world_x + 1, world_z + 1)
	return (h00 + h10 + h01 + h11) * 0.25

## Returns the exact flat Y stored for this cell when it was explicitly flattened
## (e.g. by a slope tile high-end), bypassing the vertex-averaging of get_surface_y().
## Falls back to get_surface_y() for cells that were never explicitly flattened.
## Road visuals must use this so they sit exactly at the slope endpoint height.
func get_flat_y(world_x: int, world_z: int) -> float:
	if not TERRAIN_ENABLED:
		return -0.002
	var key := Vector2i(world_x, world_z)
	if _flat_cells.has(key):
		return _flat_cells[key]
	return get_surface_y(world_x, world_z)

## Remove flattening from a cell (called on demolish).
## Terrain height reverts to continuous noise at that corner.
func unflatten_cell(gix: int, giz: int) -> void:
	if not TERRAIN_ENABLED:
		return
	var key := Vector2i(gix, giz)
	if not _flat_cells.has(key):
		return
	_flat_cells.erase(key)
	_rebuild_affected_chunks(gix, giz)

## Flatten many cells at once without redundant chunk rebuilds (used on map load).
## cells: Array of { gix: int, giz: int, h: int }
func bulk_flatten(cells: Array) -> void:
	if not TERRAIN_ENABLED:
		return
	for c : Dictionary in cells:
		_flat_cells[Vector2i(c.gix, c.giz)] = float(c.h) - 0.002
	# Collect unique chunks affected by all cells, then rebuild each once.
	var dirty : Dictionary = {}
	for c : Dictionary in cells:
		for di : int in [0, 1]:
			for dj : int in [0, 1]:
				var cx : int = floori(float(c.gix + di) / float(CHUNK_CELLS))
				var cz : int = floori(float(c.giz + dj) / float(CHUNK_CELLS))
				dirty[Vector2i(cx, cz)] = true
	for cpos : Vector2i in dirty:
		if _chunks.has(cpos):
			var lod : int = _chunks[cpos]["lod"]
			_free_chunk(cpos)
			_build_chunk(cpos, lod)

## Rebuild every chunk that has a corner vertex touching (gix, giz).
func _rebuild_affected_chunks(gix: int, giz: int) -> void:
	var seen : Dictionary = {}
	for di : int in [0, 1]:
		for dj : int in [0, 1]:
			var cx   : int     = floori(float(gix + di) / float(CHUNK_CELLS))
			var cz   : int     = floori(float(giz + dj) / float(CHUNK_CELLS))
			var cpos : Vector2i = Vector2i(cx, cz)
			if seen.has(cpos):
				continue
			seen[cpos] = true
			if _chunks.has(cpos):
				var lod : int = _chunks[cpos]["lod"]
				_free_chunk(cpos)
				_build_chunk(cpos, lod)

## Height for a single corner vertex at integer grid position.
##
## Samples flat cells within FLAT_RAMP cells of this vertex and blends
## between natural terrain and the flat road/building surface.
##
## Effective distance from vertex to a flat cell at offset (di, dj):
##   eff_di = max(0, -di-1)  for di < -1  (cells to the left)
##          = 0              for di in {-1, 0}  (immediate cells)
##          = di             for di > 0  (cells to the right)
## blend factor = max_weight (strongest single influence), which prevents
## the ramp from saturating when many distant cells accumulate.
func _vertex_height(world_gix: int, world_giz: int) -> float:
	var flat_accum : float = 0.0
	var weight_sum : float = 0.0
	var max_weight : float = 0.0

	for di : int in range(-(1 + FLAT_RAMP), FLAT_RAMP + 1):
		for dj : int in range(-(1 + FLAT_RAMP), FLAT_RAMP + 1):
			var cell := Vector2i(world_gix + di, world_giz + dj)
			if not _flat_cells.has(cell):
				continue
			var eff_di : int = maxi(maxi(0, -di - 1), maxi(0, di))
			var eff_dj : int = maxi(maxi(0, -dj - 1), maxi(0, dj))
			var dist   : int = maxi(eff_di, eff_dj)
			if dist >= FLAT_RAMP:
				continue
			var w : float = 1.0 - float(dist) / float(FLAT_RAMP)
			flat_accum += _flat_cells[cell] * w
			weight_sum += w
			max_weight  = maxf(max_weight, w)

	var terrain_h := _continuous_height(float(world_gix), float(world_giz))
	if weight_sum <= 0.0:
		return terrain_h
	# max_weight drives blend so distant cells don't saturate the ramp.
	return lerpf(terrain_h, flat_accum / weight_sum, max_weight)

# ── Vertex colour = shader blend weights ──────────────────────────────────────
## ch is continuous height (0 … MAX_H ≈ 2.2).
## COLOR.r = grass   COLOR.g = dirt   COLOR.b = rock   COLOR.a = snow (0–0.4)
##
## Texture blend weights mapped to the tier-clustered height distribution.
##
## Tier zones (±MICRO around integer):
##   h=0 zone : -0.12 … +0.12  → pure grass
##   slope 0→1: +0.12 … +0.88  → grass ↔ dirt
##   h=1 zone : +0.88 … +1.12  → pure dirt
##   slope 1→2: +1.12 … +1.88  → dirt ↔ rock
##   h=2 zone : +1.88 … +2.12  → rock (+ snow hint at peak)
func _blend_continuous(ch: float) -> Color:
	if ch > 1.88:
		var t := clampf((ch - 1.88) / 0.24, 0.0, 1.0)
		return Color(0.0, 0.0, 1.0, t * 0.3)          # rock + slight snow at peak
	if ch > 1.12:
		var t := clampf((ch - 1.12) / 0.76, 0.0, 1.0)
		return Color(0.0, 1.0 - t, t, 0.0)             # dirt → rock
	if ch > 0.88:
		return Color(0.0, 1.0, 0.0, 0.0)               # pure dirt
	if ch > 0.12:
		var t := clampf((ch - 0.12) / 0.76, 0.0, 1.0)
		return Color(1.0 - t, t, 0.0, 0.0)             # grass → dirt
	return Color(1.0, 0.0, 0.0, 0.0)                   # pure grass

# ── Chunk mesh building ───────────────────────────────────────────────────────

func _build_chunk(cpos: Vector2i, lod: int) -> void:
	var step : int = 1 << lod                       # 1, 2, or 4
	var ix0  : int = cpos.x * CHUNK_CELLS
	var iz0  : int = cpos.y * CHUNK_CELLS
	var vps  : int = CHUNK_CELLS / step + 1         # verts per side (33 / 17 / 9)

	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)

	# ── Pass 1: emit all vertices (shared at grid corners) ────────────────────
	for vi in range(vps):
		for vj in range(vps):
			var world_gix : int   = ix0 + vi * step
			var world_giz : int   = iz0 + vj * step
			var ch        : float = _vertex_height(world_gix, world_giz)
			var wx        : float = float(world_gix) * CELL_SIZE
			var wz        : float = float(world_giz) * CELL_SIZE
			st.set_color(_blend_continuous(ch))
			st.set_uv(Vector2(wx * TILE_SCALE, wz * TILE_SCALE))
			st.add_vertex(Vector3(wx, ch, wz))

	# ── Pass 2: emit triangle indices ─────────────────────────────────────────
	# Winding matches original _add_quad (CCW from above → normal points up).
	for vi in range(vps - 1):
		for vj in range(vps - 1):
			var i00 : int = vi * vps + vj
			var i10 : int = (vi + 1) * vps + vj
			var i01 : int = vi * vps + (vj + 1)
			var i11 : int = (vi + 1) * vps + (vj + 1)
			# Triangle 1
			st.add_index(i00); st.add_index(i10); st.add_index(i01)
			# Triangle 2
			st.add_index(i10); st.add_index(i11); st.add_index(i01)

	# generate_normals() first — averages across shared indexed vertices.
	# generate_tangents() needs normals + UVs to be present.
	st.generate_normals()
	st.generate_tangents()

	var mi := MeshInstance3D.new()
	mi.mesh              = st.commit()
	mi.material_override = _terrain_mat   ## shared ShaderMaterial — no alloc per chunk
	mi.cast_shadow       = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mi)

	_chunks[cpos] = {"mesh": mi, "lod": lod}
