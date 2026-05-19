## ResourceManager.gd — Autoload singleton
## Tracks all game resources: money, food, wood, population, happiness.
## NOTE: The starter kit tracks cash directly in DataMap via builder.gd.
## This manager will be the single source of truth for Phase 3+.
## For now it runs independently and does not alter builder.gd behaviour.
extends Node

# ── Signals ──────────────────────────────────────────────────────────────────
signal resource_changed(type: String, new_value: float)
signal resource_depleted(type: String)

# ── Resource keys ─────────────────────────────────────────────────────────────
const MONEY:       String = "money"
const FOOD:        String = "food"
const WOOD:        String = "wood"
const POPULATION:  String = "population"
const HAPPINESS:   String = "happiness"
const ELECTRICITY: String = "electricity"   ## net capacity (supply - demand); negative = shortage
const WATER:       String = "water"         ## net capacity (supply - demand); negative = shortage
const CRIME:       String = "crime"         ## 0–100; higher = worse
const EDUCATION:   String = "education"     ## 0–100; higher = better
const GOODS:       String = "goods"         ## stockpile of manufactured goods

# ── Starting values ───────────────────────────────────────────────────────────
var _resources: Dictionary = {
	MONEY:       10000.0,
	FOOD:        500.0,
	WOOD:        200.0,
	POPULATION:  0.0,
	HAPPINESS:   100.0,
	ELECTRICITY: 0.0,
	WATER:       0.0,
	CRIME:       0.0,
	EDUCATION:   0.0,
	GOODS:       0.0,
}

# ── Public API ────────────────────────────────────────────────────────────────

## Get current value of a resource.
func get_resource(type: String) -> float:
	return _resources.get(type, 0.0)

## Add (positive) or subtract (negative) an amount. Floors at 0.
func add(type: String, amount: float) -> void:
	if not _resources.has(type):
		push_warning("ResourceManager: unknown resource '%s'" % type)
		return
	var previous: float = _resources[type]
	_resources[type] = maxf(0.0, previous + amount)
	resource_changed.emit(type, _resources[type])
	if _resources[type] == 0.0 and previous > 0.0:
		resource_depleted.emit(type)

## Spend resources. Returns false and does nothing if insufficient funds.
func spend(type: String, amount: float) -> bool:
	if _resources.get(type, 0.0) < amount:
		return false
	add(type, -amount)
	return true

## Set a resource to an exact value (clamped to >= 0).
func set_value(type: String, value: float) -> void:
	if not _resources.has(type):
		push_warning("ResourceManager: unknown resource '%s'" % type)
		return
	_resources[type] = maxf(0.0, value)
	resource_changed.emit(type, _resources[type])

## Snapshot all resources (for save system).
func get_snapshot() -> Dictionary:
	return _resources.duplicate()

## Restore from snapshot (for load system).
func load_snapshot(snapshot: Dictionary) -> void:
	for key in snapshot:
		if _resources.has(key):
			_resources[key] = maxf(0.0, float(snapshot[key]))
			resource_changed.emit(key, _resources[key])
