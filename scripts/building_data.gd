## BuildingData.gd
## Extends Structure with economy and gameplay data.
## All fields show as simple number/text boxes in the Inspector.
##
## HOW TO CREATE A NEW BUILDING:
##   1. FileSystem → right-click structures/ → New Resource → BuildingData → Create
##   2. Fill fields in the Inspector, save as res://structures/your_building.tres
##   3. Add the .tres to Builder node's Structures array in main.tscn
class_name BuildingData extends Structure

# ── Identity ──────────────────────────────────────────────────────────────────
@export var display_name: String = ""
@export_enum("road","residential","commercial","industrial","nature","service") \
	var category: String = "residential"
@export_multiline var description: String = ""

# ── Produces per game day ─────────────────────────────────────────────────────
@export_group("Produces (per day)")
@export var produces_money:     float = 0.0
@export var produces_food:      float = 0.0
@export var produces_wood:      float = 0.0
@export var produces_happiness: float = 0.0

# ── Requires per game day ─────────────────────────────────────────────────────
@export_group("Requires (per day)")
@export var requires_food:      float = 0.0
@export var requires_wood:      float = 0.0
@export var requires_money:     float = 0.0

# ── Construction ──────────────────────────────────────────────────────────────
@export_group("Construction")
## Fraction of price returned when demolished (0 = no refund, 1 = full refund).
@export_range(0.0, 1.0, 0.05) var refund_percent: float = 0.5
## Minimum city population required to place this building (0 = always available).
@export var unlock_population: int = 0

# ── Population ────────────────────────────────────────────────────────────────
@export_group("Population")
@export var max_population: int = 0

# ── Area effects ──────────────────────────────────────────────────────────────
@export_group("Area Effects")
## Radius in grid cells where this building boosts happiness (parks, schools).
## 0 = no area effect.
@export var happiness_radius: int = 0
## Happiness added per day to buildings within radius.
@export var happiness_area_bonus: float = 0.0

# ── Utilities ──────────────────────────────────────────────────────────────────
@export_group("Utilities")
## Electricity capacity provided per day (power plants, solar).
@export var electricity_provides : int   = 0
## Water capacity provided per day (water towers, wells).
@export var water_provides       : int   = 0
## Electricity consumed per day. Building goes offline if city has a shortage.
@export var electricity_cost     : int   = 0
## Water consumed per day. Building goes offline if city has a shortage.
@export var water_cost           : int   = 0

# ── Services ──────────────────────────────────────────────────────────────────
@export_group("Services")
## Crime reduction points provided by this building (police stations).
@export var crime_reduction      : float = 0.0
## Education bonus points added to city education per day (schools, libraries).
@export var education_bonus      : float = 0.0
## Health bonus applied city-wide per day when this building is present (hospitals).
@export var health_bonus         : float = 0.0

# ── Supply chain ──────────────────────────────────────────────────────────────
@export_group("Supply Chain")
## Goods produced per day (factories, workshops).
@export var produces_goods       : float = 0.0
## Goods consumed per day to operate (shops, restaurants). Building is idle if goods unavailable.
@export var requires_goods       : float = 0.0

# ── Helpers ───────────────────────────────────────────────────────────────────

## True if all required resources are currently available.
func can_operate() -> bool:
	if requires_food > 0.0 and ResourceManager.get_resource(ResourceManager.FOOD) < requires_food:
		return false
	if requires_wood > 0.0 and ResourceManager.get_resource(ResourceManager.WOOD) < requires_wood:
		return false
	if requires_money > 0.0 and ResourceManager.get_resource(ResourceManager.MONEY) < requires_money:
		return false
	return true

## Called by BuildingManager every game day.
## food_mult: season multiplier applied to food output (1.0 = normal).
## has_power / has_water: false if the city has a utility shortage.
## Returns a summary dict (empty if idle).
func tick(food_mult: float = 1.0, has_power: bool = true, has_water: bool = true) -> Dictionary:
	# Go offline if required utilities are unavailable.
	if electricity_cost > 0 and not has_power:
		return {}
	if water_cost > 0 and not has_water:
		return {}
	if not can_operate():
		return {}

	# Consume inputs.
	if requires_food  > 0.0: ResourceManager.add(ResourceManager.FOOD,  -requires_food)
	if requires_wood  > 0.0: ResourceManager.add(ResourceManager.WOOD,  -requires_wood)
	if requires_money > 0.0: ResourceManager.add(ResourceManager.MONEY, -requires_money)

	# Produce outputs (food scaled by season).
	var actual_food : float = produces_food * food_mult
	if produces_money     > 0.0: ResourceManager.add(ResourceManager.MONEY,     produces_money)
	if actual_food        > 0.0: ResourceManager.add(ResourceManager.FOOD,       actual_food)
	if produces_wood      > 0.0: ResourceManager.add(ResourceManager.WOOD,      produces_wood)
	if produces_happiness > 0.0: ResourceManager.add(ResourceManager.HAPPINESS, produces_happiness)

	# Goods production tracked here for supply-chain logic in BuildingManager.
	# (Actual ResourceManager update done by BuildingManager to control goods stockpile.)

	# Return summary of what was produced.
	var summary: Dictionary = {}
	if produces_money     > 0.0: summary["money"]     = produces_money
	if actual_food        > 0.0: summary["food"]      = actual_food
	if produces_wood      > 0.0: summary["wood"]      = produces_wood
	if produces_happiness > 0.0: summary["happiness"] = produces_happiness
	return summary

## Cash refund on demolish.
func get_refund() -> int:
	return int(price * refund_percent)
