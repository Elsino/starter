## RoadAutoConnector.gd — Autoload singleton
##
## Automatically selects the correct road variant and rotation based on
## the 4-directional (N/E/S/W) neighbor bitmask whenever a tile is placed
## or demolished. Never modifies non-road tiles.
##
## HOW IT WORKS:
##   1. Finds the GridMap when the main scene loads (via node_added signal).
##   2. Detects the "build" / "demolish" input actions (same as builder.gd).
##   3. Schedules _run_auto_connect() via call_deferred so it runs AFTER
##      builder.gd has already written the cell for this frame.
##   4. Compares the new cell snapshot against the previous one to find
##      changed cells, then updates each changed road cell and its neighbors.
##
## STRUCTURE INDICES (must match Builder.structures array order in main.tscn):
##   0 = road-straight          ← base auto-connect road
##   1 = road-straight-lightposts ← preserved if already placed as straight
##   2 = road-corner
##   3 = road-split  (T-junction)
##   4 = road-intersection
##
## ROTATION ASSUMPTIONS (verify with your GLB models, adjust consts below):
##   road-straight base: road runs along Z-axis (North↔South)
##   road-corner   base: connects North + East
##   road-split    base: connects North + East + South (open to West, mask=7)
##
## If a road appears rotated wrongly in-game, adjust the CORNER_BASE_MASK
## and T_BASE_MASK constants to match your actual model orientations.

extends Node

# ── Structure index constants ─────────────────────────────────────────────────
const IDX_STRAIGHT:     int = 0
const IDX_LIGHTPOST:    int = 1   # straight variant — preserved, not replaced
const IDX_CORNER:       int = 2
const IDX_T_SPLIT:      int = 3
const IDX_INTERSECTION: int = 4
const IDX_SLOPE:        int = 22  # slope road — preserved, never auto-replaced

## All indices that count as "road" for neighbor detection.
const ROAD_INDICES: Array[int] = [
	IDX_STRAIGHT, IDX_LIGHTPOST, IDX_CORNER, IDX_T_SPLIT, IDX_INTERSECTION, IDX_SLOPE
]

# ── Rotation model assumptions ────────────────────────────────────────────────
## Bitmask for the corner model's base (0°) orientation.
## N=1, E=2, S=4, W=8. Default assumes corner connects North+East.
const CORNER_BASE_MASK: int = 3   # N(1) + E(2)

## Bitmask for the T-split model's base (0°) orientation.
## Default assumes T-split connects North+East+South (open to West).
const T_BASE_MASK: int = 7        # N(1) + E(2) + S(4)

# ── Internal state ────────────────────────────────────────────────────────────
var _gridmap: GridMap = null
var _deferred_pending: bool = false

## Y-axis rotation orthogonal indices: [0°, 90°, 180°, 270°]
var _rot: Array[int] = [0, 0, 0, 0]

## Previous cell snapshot: Vector3i → item_id (int)
var _prev_cells: Dictionary = {}

# ── Neighbor direction vectors ────────────────────────────────────────────────
const DIR_N := Vector3i(0, 0, -1)
const DIR_E := Vector3i(1, 0,  0)
const DIR_S := Vector3i(0, 0,  1)
const DIR_W := Vector3i(-1, 0, 0)

# ── Lifecycle ─────────────────────────────────────────────────────────────────

func _ready() -> void:
	get_tree().node_added.connect(_on_node_added)

func _on_node_added(node: Node) -> void:
	if node is GridMap and not is_instance_valid(_gridmap):
		_gridmap = node as GridMap
		_init_rotations()
		_snapshot()

func _init_rotations() -> void:
	# Pre-compute orthogonal indices for 0°, 90°, 180°, 270° Y-axis rotations.
	_rot[0] = _gridmap.get_orthogonal_index_from_basis(Basis.IDENTITY)
	_rot[1] = _gridmap.get_orthogonal_index_from_basis(
		Basis(Vector3.UP, PI * 0.5))
	_rot[2] = _gridmap.get_orthogonal_index_from_basis(
		Basis(Vector3.UP, PI))
	_rot[3] = _gridmap.get_orthogonal_index_from_basis(
		Basis(Vector3.UP, PI * 1.5))

func _process(_delta: float) -> void:
	if not is_instance_valid(_gridmap):
		return
	# Mirror the same input actions builder.gd uses.
	if Input.is_action_just_pressed("build") or Input.is_action_just_pressed("demolish"):
		if not _deferred_pending:
			_deferred_pending = true
			# Deferred: runs after builder.gd has written the cell this frame.
			call_deferred("_run_auto_connect")

# ── Core logic ────────────────────────────────────────────────────────────────

func _run_auto_connect() -> void:
	_deferred_pending = false

	# Build current snapshot.
	var current: Dictionary = {}
	for cell: Vector3i in _gridmap.get_used_cells():
		current[cell] = _gridmap.get_cell_item(cell)

	# Collect cells to re-evaluate:
	#   • Newly placed road cells + their 4 neighbors
	#   • Neighbors of demolished road cells
	var dirty: Dictionary = {}

	for cell: Vector3i in current:
		var item: int = current[cell]
		if not _is_road(item):
			continue
		var was_different: bool = (
			not _prev_cells.has(cell) or _prev_cells[cell] != item
		)
		if was_different:
			dirty[cell] = true
			for nb: Vector3i in _neighbors(cell):
				if current.has(nb) and _is_road(current[nb]):
					dirty[nb] = true

	for cell: Vector3i in _prev_cells:
		if not current.has(cell) and _is_road(_prev_cells[cell]):
			for nb: Vector3i in _neighbors(cell):
				if current.has(nb) and _is_road(current[nb]):
					dirty[nb] = true

	# Apply auto-connect to each dirty road cell.
	for cell: Vector3i in dirty:
		_connect_cell(cell, current.get(cell, GridMap.INVALID_CELL_ITEM))

	_prev_cells = current

func _connect_cell(cell: Vector3i, current_item: int) -> void:
	if not _is_road(current_item):
		return
	# Slope tiles are placed manually — never auto-replace them.
	if current_item == IDX_SLOPE:
		return

	# Build 4-bit neighbor mask: N=1, E=2, S=4, W=8
	var mask: int = 0
	if _has_road_at(cell + DIR_N): mask |= 1
	if _has_road_at(cell + DIR_E): mask |= 2
	if _has_road_at(cell + DIR_S): mask |= 4
	if _has_road_at(cell + DIR_W): mask |= 8

	var result: Array = _resolve(mask, current_item)  # [item_id, rotation]
	var new_item: int = result[0]
	var new_rot: int  = result[1]

	# Only write if something actually changes (avoids unnecessary GridMap updates).
	if _gridmap.get_cell_item(cell) != new_item or \
	   _gridmap.get_cell_item_orientation(cell) != new_rot:
		_gridmap.set_cell_item(cell, new_item, new_rot)

## Returns [item_id, orthogonal_rotation] for the given neighbor mask.
func _resolve(mask: int, current_item: int) -> Array:
	# ── 4-way intersection ────────────────────────────────────────────────
	if mask == 0b1111:
		return [IDX_INTERSECTION, _rot[0]]

	# ── T-junctions (3 connections) ───────────────────────────────────────
	if _count_bits(mask) == 3:
		return [IDX_T_SPLIT, _t_rotation(mask)]

	# ── Corners (2 adjacent connections) ──────────────────────────────────
	if _count_bits(mask) == 2 and not _is_straight_mask(mask):
		return [IDX_CORNER, _corner_rotation(mask)]

	# ── Straights: opposite pair, dead-end, or isolated ───────────────────
	# Preserve lightpost variant if this cell stays a straight road.
	var item: int = IDX_LIGHTPOST if current_item == IDX_LIGHTPOST else IDX_STRAIGHT
	return [item, _straight_rotation(mask)]

# ── Rotation helpers ──────────────────────────────────────────────────────────

func _straight_rotation(mask: int) -> int:
	# East↔West pair OR single E/W connection → road runs along X-axis (rot 90°)
	if mask == 0b1010 or mask == 0b0010 or mask == 0b1000:
		return _rot[1]
	# All other cases (N↔S, single N/S, or isolated) → along Z-axis (rot 0°)
	return _rot[0]

func _corner_rotation(mask: int) -> int:
	# Rotate CORNER_BASE_MASK into alignment with the actual mask.
	# Each 90° CW rotation maps bits: N→E→S→W→N  (i.e. << 1, wrap at 4 bits).
	var base: int = CORNER_BASE_MASK
	for i: int in range(4):
		if base == mask:
			return _rot[i]
		base = _rotate_mask_90cw(base)
	return _rot[0]  # fallback

func _t_rotation(mask: int) -> int:
	var base: int = T_BASE_MASK
	for i: int in range(4):
		if base == mask:
			return _rot[i]
		base = _rotate_mask_90cw(base)
	return _rot[0]  # fallback

## Rotate a 4-bit NESW mask 90° clockwise: N→E, E→S, S→W, W→N
func _rotate_mask_90cw(m: int) -> int:
	# bit positions: N=0, E=1, S=2, W=3
	# CW rotation: N→E, E→S, S→W, W→N  →  new_bit[i] = old_bit[(i+3)%4]
	var result: int = 0
	for i: int in range(4):
		if m & (1 << i):
			result |= (1 << ((i + 1) % 4))
	return result

# ── Utility ───────────────────────────────────────────────────────────────────

func _is_road(item: int) -> bool:
	return item in ROAD_INDICES

func _has_road_at(cell: Vector3i) -> bool:
	return _is_road(_gridmap.get_cell_item(cell))

func _neighbors(cell: Vector3i) -> Array[Vector3i]:
	return [cell + DIR_N, cell + DIR_E, cell + DIR_S, cell + DIR_W]

func _count_bits(v: int) -> int:
	var c: int = 0
	while v:
		c += v & 1
		v >>= 1
	return c

func _is_straight_mask(mask: int) -> bool:
	# N+S=5, E+W=10 are straight pairs
	return mask == 0b0101 or mask == 0b1010

func _snapshot() -> void:
	_prev_cells.clear()
	for cell: Vector3i in _gridmap.get_used_cells():
		_prev_cells[cell] = _gridmap.get_cell_item(cell)
