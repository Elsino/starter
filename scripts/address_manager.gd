## AddressManager.gd — Autoload singleton
##
## Detects named road corridors and assigns building addresses.
##
## Roads running East–West get "Avenue / Boulevard / Drive / Parkway" names.
## Roads running North–South get "Street / Road / Lane / Way" names.
##
## Address numbers are derived from each tile's position along its corridor
## (2, 4, 6 … so they look like real house numbers).
##
## Street names are deterministic: the same road coordinate always produces
## the same name, so adding new roads elsewhere never renames existing streets.
##
## A Label3D sign is placed at the midpoint of every named segment so the player
## can read street names in the 3D world.
##
## Public API used by TrafficManager:
##   get_address_near_road(road_tile) → String        — "14 Oak Avenue"
##   get_marker_tile(road_tile)       → Vector3i      — for ring marker placement
extends Node

# ── Word pools ────────────────────────────────────────────────────────────────
const EW_SUFFIXES : Array[String] = ["Avenue", "Boulevard", "Drive", "Parkway"]
const NS_SUFFIXES : Array[String] = ["Street", "Road", "Lane", "Way"]
const NAME_WORDS  : Array[String] = [
	"Oak", "Maple", "Main", "Park", "Cedar", "Pine", "Elm", "River",
	"Lake", "Hill", "Grand", "Royal", "Spring", "Sunset", "Union",
	"Harbor", "Valley", "Forest", "Market", "Bridge",
]

const DIRS : Array[Vector3i] = [
	Vector3i( 1, 0, 0), Vector3i(-1, 0, 0),
	Vector3i( 0, 0, 1), Vector3i( 0, 0,-1),
]

# ── Internal tables ───────────────────────────────────────────────────────────
## road tile → full address string  (e.g.  "8 Oak Avenue")
var _road_addr      : Dictionary = {}
## building tile → full address string (e.g. "8 Oak Avenue")
var _building_addr  : Dictionary = {}
## Label3D nodes placed in the 3D world, one per named street segment
var _street_labels  : Array      = []   # Array[Label3D]

var _builder : Node = null

# ── Lifecycle ─────────────────────────────────────────────────────────────────
func _ready() -> void:
	EventBus.building_placed.connect(_on_map_changed)
	EventBus.building_demolished.connect(_on_map_changed)

func _on_map_changed(_a = null, _b = null) -> void:
	call_deferred("rebuild")

# ── Public rebuild ────────────────────────────────────────────────────────────
## Called by TrafficManager._rebuild_roads() and builder._post_load_rebuild().
## Safe to call at any time; silently returns if builder is not yet in the tree.
func rebuild() -> void:
	_road_addr.clear()
	_building_addr.clear()
	_clear_labels()

	if _builder == null:
		_builder = get_tree().get_first_node_in_group("builder")
	if _builder == null:
		return

	var gm      : GridMap = _builder.gridmap
	var structs : Array   = _builder.structures

	# ── 1. Collect road set ───────────────────────────────────────────────────
	var road_set : Dictionary = {}   # Vector3i → true
	for cell : Vector3i in gm.get_used_cells():
		var idx  : int      = gm.get_cell_item(cell)
		var flat : Vector3i = Vector3i(cell.x, 0, cell.z)
		if idx < 0 or idx >= structs.size():
			continue
		var fname : String = structs[idx].resource_path.get_file()
		if fname.begins_with("road-") or fname.begins_with("zebra-"):
			road_set[flat] = true

	if road_set.is_empty():
		return

	# ── 2. Group tiles into E-W rows and N-S columns ──────────────────────────
	# A tile enters a row    if it has at least one horizontal (X-axis) neighbour.
	# A tile enters a column if it has at least one vertical   (Z-axis) neighbour.
	var rows    : Dictionary = {}   # Z → Array[Vector3i]
	var columns : Dictionary = {}   # X → Array[Vector3i]

	for tile : Vector3i in road_set:
		var has_h : bool = (road_set.has(tile + Vector3i(1,0,0)) or
		                    road_set.has(tile + Vector3i(-1,0,0)))
		var has_v : bool = (road_set.has(tile + Vector3i(0,0,1)) or
		                    road_set.has(tile + Vector3i(0,0,-1)))
		if has_h:
			if not rows.has(tile.z):    rows[tile.z]    = []
			rows[tile.z].append(tile)
		if has_v:
			if not columns.has(tile.x): columns[tile.x] = []
			columns[tile.x].append(tile)

	# ── 3. Assign addresses along each E-W corridor + place street labels ─────
	for z : int in rows:
		var tiles : Array = rows[z]
		tiles.sort_custom(func(a: Vector3i, b: Vector3i) -> bool: return a.x < b.x)
		var segments : Array = _split_segments(tiles, true)
		for seg : Array in segments:
			var street : String = _ew_name(z)
			for i in seg.size():
				_road_addr[seg[i]] = "%d %s" % [(i + 1) * 2, street]
			# Only label segments longer than 1 tile (avoids tiny stub labels)
			if seg.size() >= 2:
				_place_label(seg, street, true)

	# ── 4. Assign addresses along each N-S corridor + place street labels ─────
	# Intersection tiles already have an E-W address → skip them (prefer rows).
	for x : int in columns:
		var tiles : Array = columns[x]
		tiles.sort_custom(func(a: Vector3i, b: Vector3i) -> bool: return a.z < b.z)
		var segments : Array = _split_segments(tiles, false)
		for seg : Array in segments:
			var street : String = _ns_name(x)
			for i in seg.size():
				var t : Vector3i = seg[i]
				if not _road_addr.has(t):
					_road_addr[t] = "%d %s" % [(i + 1) * 2, street]
			if seg.size() >= 2:
				_place_label(seg, street, false)

	# ── 5. Map building tiles to an adjacent road's address ───────────────────
	for cell : Vector3i in gm.get_used_cells():
		var idx  : int      = gm.get_cell_item(cell)
		var flat : Vector3i = Vector3i(cell.x, 0, cell.z)
		if idx < 0 or idx >= structs.size():
			continue
		var fname : String = structs[idx].resource_path.get_file()
		if fname.begins_with("road-") or fname.begins_with("zebra-"):
			continue   # roads are not buildings
		for d : Vector3i in DIRS:
			var adj : Vector3i = flat + d
			if _road_addr.has(adj):
				_building_addr[flat] = _road_addr[adj]
				break

# ── Public API ────────────────────────────────────────────────────────────────

## Returns the address string for the car info panel (road tile → "14 Oak Avenue").
## Prefers an adjacent building's address; falls back to the road tile's own address.
func get_address_near_road(road_tile: Vector3i) -> String:
	for d : Vector3i in DIRS:
		var adj : Vector3i = road_tile + d
		if _building_addr.has(adj):
			return _building_addr[adj]
	return _road_addr.get(road_tile, "Unknown Road")

## Returns the world tile to place a ring marker on.
## Returns an adjacent building tile if one exists; otherwise the road tile itself.
func get_marker_tile(road_tile: Vector3i) -> Vector3i:
	for d : Vector3i in DIRS:
		var adj : Vector3i = road_tile + d
		if _building_addr.has(adj):
			return adj
	return road_tile

# ── Street label helpers ──────────────────────────────────────────────────────

## Spawn a floating billboard Label3D above the midpoint of a road segment.
## The label always faces the camera (BILLBOARD_ENABLED) and hovers ~1.2 units
## above the road, so it is readable at any camera angle without cluttering the
## road surface. One label per segment (gap between intersections).
func _place_label(seg: Array, street_name: String, _is_ew: bool) -> void:
	var mid_tile : Vector3i = seg[seg.size() / 2]
	var cy       : float    = float(TerrainMap.get_height(mid_tile.x, mid_tile.z))

	var lbl := Label3D.new()
	lbl.text             = street_name
	lbl.font_size        = 52
	lbl.pixel_size       = 0.0045           ## world-units per pixel → text ≈ 0.23 u tall
	lbl.modulate         = Color(1.0, 1.0, 1.0, 1.0)
	lbl.outline_modulate = Color(0.0, 0.0, 0.0, 1.0)
	lbl.outline_size     = 8
	lbl.shaded           = false
	lbl.double_sided     = true
	lbl.billboard        = BaseMaterial3D.BILLBOARD_ENABLED   ## always faces camera
	lbl.no_depth_test    = true             ## never occluded — always readable

	## No rotation needed — billboard mode handles orientation automatically.
	lbl.rotation_degrees = Vector3.ZERO

	## Hover above the road so the label floats over buildings/terrain cleanly.
	lbl.position = Vector3(float(mid_tile.x), cy + 1.4, float(mid_tile.z))

	add_child(lbl)
	_street_labels.append(lbl)

func _clear_labels() -> void:
	for lbl in _street_labels:
		if is_instance_valid(lbl):
			lbl.queue_free()
	_street_labels.clear()

# ── Private address helpers ───────────────────────────────────────────────────

func _split_segments(sorted_tiles: Array, is_ew: bool) -> Array:
	## Split a sorted tile list into contiguous connected segments (no gaps).
	if sorted_tiles.is_empty():
		return []
	var segments : Array = []
	var current  : Array = [sorted_tiles[0]]
	for i in range(1, sorted_tiles.size()):
		var prev : Vector3i = sorted_tiles[i - 1]
		var curr : Vector3i = sorted_tiles[i]
		var gap  : int      = abs(curr.x - prev.x) if is_ew else abs(curr.z - prev.z)
		if gap == 1:
			current.append(curr)
		else:
			segments.append(current)
			current = [curr]
	segments.append(current)
	return segments

func _ew_name(z: int) -> String:
	## Deterministic E-W street name seeded by the row's Z coordinate.
	var rng := RandomNumberGenerator.new()
	rng.seed = (z * 1_234_567 + 111_111) & 0x7FFF_FFFF
	var word   : String = NAME_WORDS[rng.randi() % NAME_WORDS.size()]
	var suffix : String = EW_SUFFIXES[rng.randi() % EW_SUFFIXES.size()]
	return word + " " + suffix

func _ns_name(x: int) -> String:
	## Deterministic N-S street name seeded by the column's X coordinate.
	var rng := RandomNumberGenerator.new()
	rng.seed = (x * 7_654_321 + 999_999) & 0x7FFF_FFFF
	var word   : String = NAME_WORDS[rng.randi() % NAME_WORDS.size()]
	var suffix : String = NS_SUFFIXES[rng.randi() % NS_SUFFIXES.size()]
	return word + " " + suffix
