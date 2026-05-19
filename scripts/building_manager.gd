## BuildingManager.gd — Autoload singleton
##
## Drives the full per-day economy simulation:
##   • Utility capacity (electricity + water) — powers buildings
##   • Building production (season-scaled food, money, wood, goods)
##   • Goods supply chain — factories fill stockpile; shops consume it
##   • Wages + income tax — each citizen earns by job/wealth; city collects 22 %
##   • Property tax — flat daily levy per placed commercial/industrial building
##   • Crime — unemployment + unhappy citizens vs police coverage
##   • Education — schools raise city-wide education level (0–100)
##   • Hospital coverage — hospitals slow citizen health decay
##   • Radius happiness bonuses (parks, fountains)
##   • Season happiness modifier from GameManager
##   • Population growth / decline
##   • Road maintenance cost — daily upkeep per road tile
##   • Trade surplus — auto-export excess food/wood for cash
##   • Education income multiplier — educated cities earn more tax
##   • Random city events every 7 days (boom, drought, festival, etc.)
##   • Crisis notifications
##   • City milestones delegated to GameManager
extends Node

# ── Wage table ────────────────────────────────────────────────────────────────
## Base daily wage by job title.
const WAGE_BY_JOB : Dictionary = {
	"Doctor":           150.0,
	"Engineer":         120.0,
	"Teacher":           90.0,
	"Office Worker":     80.0,
	"Factory Worker":    65.0,
	"Restaurant Staff":  55.0,
	"Retail Worker":     55.0,
	"Driver":            50.0,
	"Cleaner":           40.0,
	"Student":           10.0,   # small stipend
	"Retired":           35.0,   # pension
	"Baby":               0.0,
	"Child":              0.0,
	"Unemployed":         0.0,
}

## Wage multiplier by wealth class.
const WEALTH_WAGE_MULT : Dictionary = {
	"Poor":          0.75,
	"Working Class": 1.00,
	"Middle Class":  1.25,
	"Wealthy":       1.65,
}

const INCOME_TAX_RATE    : float = 0.22   ## 22 % income tax
const PROPERTY_TAX_DAILY : float = 8.0    ## $ per commercial/industrial building per day
const TAX_PER_CITIZEN    : float = 1.0    ## legacy flat tax (kept as base civic income)

# ── Population simulation constants ──────────────────────────────────────────
const GROWTH_PER_DAY  : int   = 2
const DECLINE_PER_DAY : int   = 3
const FOOD_PER_CITIZEN: float = 0.05
const HAPPY_GAIN      : float = 1.5
const HAPPY_LOSS      : float = 5.0

# ── Crime constants ───────────────────────────────────────────────────────────
const CRIME_PER_UNEMPLOYED : float = 3.0   ## crime pressure per unemployed adult
const CRIME_PER_UNHAPPY    : float = 1.5   ## crime pressure per citizen with low needs
const CRIME_HIGH_THRESHOLD : float = 60.0
const CRIME_HAPPY_PENALTY  : float = 3.0   ## happiness lost per day when crime is high

# ── Education constants ───────────────────────────────────────────────────────
const EDUCATION_DECAY : float = 0.5   ## education drifts down 0.5 pts/day without schools

# ── Road maintenance ──────────────────────────────────────────────────────────
const ROAD_UPKEEP_PER_DAY  : float = 0.5   ## $ per road tile per day

# ── Trade (auto-export surplus resources for cash) ────────────────────────────
const FOOD_TRADE_THRESHOLD : float = 200.0  ## min food stock before auto-export
const FOOD_TRADE_AMOUNT    : float = 50.0   ## food units sold per export tick
const FOOD_TRADE_VALUE     : float = 20.0   ## cash earned per food export
const WOOD_TRADE_THRESHOLD : float = 150.0
const WOOD_TRADE_AMOUNT    : float = 30.0
const WOOD_TRADE_VALUE     : float = 18.0

# ── State ─────────────────────────────────────────────────────────────────────
var _placed          : Dictionary = {}   ## Vector3i → structure index
var _housing_capacity: int        = 0
var _builder         : Node       = null

## Exposed so AgentManager can read hospital influence for health decay.
var hospital_coverage : float = 0.0   ## total health_bonus from all placed hospitals

## Internal utility state (recalculated each day).
var _has_power : bool = true
var _has_water : bool = true

# ── Lifecycle ─────────────────────────────────────────────────────────────────
func _ready() -> void:
	EventBus.building_placed.connect(_on_building_placed)
	EventBus.building_demolished.connect(_on_building_demolished)
	GameManager.day_changed.connect(_on_day_changed)

func _process(_delta: float) -> void:
	if _builder == null:
		_builder = get_tree().get_first_node_in_group("builder")

# ── Building placement / removal ──────────────────────────────────────────────

func _on_building_placed(structure_index: int, grid_pos: Vector3i) -> void:
	_placed[grid_pos] = structure_index
	var data : BuildingData = _get_building_data(structure_index)
	if data and data.max_population > 0:
		_housing_capacity += data.max_population

func _on_building_demolished(grid_pos: Vector3i) -> void:
	if not _placed.has(grid_pos):
		return
	var data : BuildingData = _get_building_data(_placed[grid_pos])
	if data:
		var refund : int = data.get_refund()
		if refund > 0:
			ResourceManager.add(ResourceManager.MONEY, float(refund))
			EventBus.notify("Refund: $%d" % refund, Color.YELLOW)
		if data.max_population > 0:
			_housing_capacity = max(0, _housing_capacity - data.max_population)
			var pop : float = ResourceManager.get_resource(ResourceManager.POPULATION)
			if pop > float(_housing_capacity):
				ResourceManager.set_value(ResourceManager.POPULATION, float(_housing_capacity))
				EventBus.population_changed.emit(_housing_capacity)
	_placed.erase(grid_pos)

# ── Day tick ──────────────────────────────────────────────────────────────────

func _on_day_changed(day: int) -> void:
	# ── 1. Utility capacity ───────────────────────────────────────────────────
	var elec_supply : int = 0
	var elec_demand : int = 0
	var water_supply: int = 0
	var water_demand: int = 0
	for gp : Vector3i in _placed:
		var d : BuildingData = _get_building_data(_placed[gp])
		if d == null: continue
		elec_supply  += d.electricity_provides
		elec_demand  += d.electricity_cost
		water_supply += d.water_provides
		water_demand += d.water_cost
	_has_power = (elec_demand == 0) or (elec_supply >= elec_demand)
	_has_water = (water_demand == 0) or (water_supply >= water_demand)
	ResourceManager.set_value(ResourceManager.ELECTRICITY,
		float(elec_supply - elec_demand))
	ResourceManager.set_value(ResourceManager.WATER,
		float(water_supply - water_demand))
	if not _has_power:
		EventBus.utility_shortage.emit("electricity")
		EventBus.notify("⚡ Power shortage! Buildings going offline.", Color(1.0, 0.8, 0.0))
	if not _has_water:
		EventBus.utility_shortage.emit("water")
		EventBus.notify("💧 Water shortage! Buildings going offline.", Color(0.4, 0.7, 1.0))

	# ── 2. Season modifier ────────────────────────────────────────────────────
	var food_mult : float = GameManager.get_season_food_multiplier()

	# ── 3. Building production + service accumulation ─────────────────────────
	var prod_money  : float = 0.0
	var prod_food   : float = 0.0
	var prod_wood   : float = 0.0
	var goods_in    : float = 0.0   # produced by factories this day
	var goods_out   : float = 0.0   # consumed by shops this day
	var police_total: float = 0.0
	var edu_total   : float = 0.0
	var hosp_total  : float = 0.0
	var radius_happy: float = 0.0

	for gp : Vector3i in _placed:
		var d : BuildingData = _get_building_data(_placed[gp])
		if d == null: continue

		# Accumulate service metrics regardless of operation.
		police_total += d.crime_reduction
		edu_total    += d.education_bonus
		hosp_total   += d.health_bonus

		# Radius happiness (parks, markets near housing).
		if d.happiness_radius > 0:
			for tp : Vector3i in _placed:
				if tp == gp: continue
				var td : BuildingData = _get_building_data(_placed[tp])
				if td == null or td.max_population <= 0: continue
				var dist : int = abs(tp.x - gp.x) + abs(tp.z - gp.z)
				if dist <= d.happiness_radius:
					radius_happy += d.happiness_area_bonus
					break

		# Goods inputs/outputs (supply chain).
		goods_in  += d.produces_goods
		goods_out += d.requires_goods

		# tick() handles consumption + production with side effects.
		var produced : Dictionary = d.tick(food_mult, _has_power, _has_water)
		prod_money += produced.get("money", 0.0)
		prod_food  += produced.get("food",  0.0)
		prod_wood  += produced.get("wood",  0.0)

	# ── 4. Goods supply chain ─────────────────────────────────────────────────
	var goods : float = ResourceManager.get_resource(ResourceManager.GOODS)
	goods += goods_in
	# Shops can only consume what's in stock — partial operation if short.
	var goods_consumed : float = minf(goods, goods_out)
	goods = maxf(0.0, goods - goods_consumed)
	ResourceManager.set_value(ResourceManager.GOODS, goods)
	# If goods short, notify (only every 5 days to avoid spam).
	if goods_out > 0.0 and goods_consumed < goods_out and (day % 5 == 0):
		EventBus.notify("📦 Goods shortage — build more factories!", Color(1.0, 0.65, 0.2))

	# ── 4b. Trade surplus — auto-export excess food / wood for cash ─────────────
	var food_now : float = ResourceManager.get_resource(ResourceManager.FOOD)
	if food_now > FOOD_TRADE_THRESHOLD:
		ResourceManager.spend(ResourceManager.FOOD, FOOD_TRADE_AMOUNT)
		ResourceManager.add(ResourceManager.MONEY, FOOD_TRADE_VALUE)
		if day % 5 == 0:
			EventBus.notify("📤 Exported food → +$%d" % int(FOOD_TRADE_VALUE), Color(0.55, 1.0, 0.35))

	var wood_now : float = ResourceManager.get_resource(ResourceManager.WOOD)
	if wood_now > WOOD_TRADE_THRESHOLD:
		ResourceManager.spend(ResourceManager.WOOD, WOOD_TRADE_AMOUNT)
		ResourceManager.add(ResourceManager.MONEY, WOOD_TRADE_VALUE)
		if day % 5 == 0:
			EventBus.notify("📤 Exported wood → +$%d" % int(WOOD_TRADE_VALUE), Color(0.55, 1.0, 0.35))

	# ── 5. Wages + income tax ─────────────────────────────────────────────────
	var wage_tax_income : float = 0.0
	for c : Object in AgentManager._citizens:
		var base_wage : float = WAGE_BY_JOB.get(c.job, 0.0)
		var w_mult    : float = WEALTH_WAGE_MULT.get(c.wealth, 1.0)
		wage_tax_income += (base_wage * w_mult) * INCOME_TAX_RATE
	# Education multiplier: a more educated city earns more (up to +30% at edu=100).
	var edu_mult : float = 1.0 + (ResourceManager.get_resource(ResourceManager.EDUCATION) * 0.003)
	wage_tax_income *= edu_mult
	if wage_tax_income > 0.0:
		ResourceManager.add(ResourceManager.MONEY, wage_tax_income)

	# ── 6. Property tax ───────────────────────────────────────────────────────
	var prop_tax : float = 0.0
	for gp : Vector3i in _placed:
		var d : BuildingData = _get_building_data(_placed[gp])
		if d == null: continue
		if d.category in ["commercial", "industrial", "service"]:
			prop_tax += PROPERTY_TAX_DAILY
	if prop_tax > 0.0:
		ResourceManager.add(ResourceManager.MONEY, prop_tax)

	# ── 7. Legacy flat civic tax ──────────────────────────────────────────────
	var pop    : int   = int(ResourceManager.get_resource(ResourceManager.POPULATION))
	var flat_tax : float = float(pop) * TAX_PER_CITIZEN
	if flat_tax > 0.0:
		ResourceManager.add(ResourceManager.MONEY, flat_tax)

	# ── 7b. Road maintenance — each road tile costs upkeep per day ───────────────
	var road_count  : int   = _count_road_tiles()
	var road_upkeep : float = float(road_count) * ROAD_UPKEEP_PER_DAY
	if road_upkeep > 0.0:
		ResourceManager.spend(ResourceManager.MONEY, road_upkeep)

	# ── 8. Food consumption ───────────────────────────────────────────────────
	var food_consumed : float = float(pop) * FOOD_PER_CITIZEN
	if food_consumed > 0.0:
		ResourceManager.spend(ResourceManager.FOOD, food_consumed)

	# ── 9. Crime calculation ──────────────────────────────────────────────────
	var unemployed_pressure : float = 0.0
	var unhappy_pressure    : float = 0.0
	for c : Object in AgentManager._citizens:
		if float(c.age) < 18.0: continue
		if c.job == "Unemployed":
			unemployed_pressure += CRIME_PER_UNEMPLOYED
		if float(c.need_fun) < 0.2 or float(c.need_social) < 0.2:
			unhappy_pressure += CRIME_PER_UNHAPPY
	var raw_crime   : float = maxf(0.0, unemployed_pressure + unhappy_pressure - police_total)
	var crime_rate  : float = clampf(raw_crime, 0.0, 100.0)
	ResourceManager.set_value(ResourceManager.CRIME, crime_rate)
	EventBus.crime_changed.emit(crime_rate)
	if crime_rate >= CRIME_HIGH_THRESHOLD:
		ResourceManager.spend(ResourceManager.HAPPINESS, CRIME_HAPPY_PENALTY)
		if day % 3 == 0:
			EventBus.notify("🚨 High crime! Build Police Stations.", Color(1.0, 0.3, 0.3))

	# ── 10. Education ─────────────────────────────────────────────────────────
	var current_edu : float = ResourceManager.get_resource(ResourceManager.EDUCATION)
	var edu_delta   : float = edu_total - EDUCATION_DECAY
	var new_edu     : float = clampf(current_edu + edu_delta, 0.0, 100.0)
	ResourceManager.set_value(ResourceManager.EDUCATION, new_edu)
	EventBus.education_changed.emit(new_edu)

	# ── 11. Hospital coverage (for AgentManager health decay) ─────────────────
	hospital_coverage = hosp_total

	# ── 12. Happiness: radius bonuses + season mood ───────────────────────────
	if radius_happy > 0.0:
		ResourceManager.add(ResourceManager.HAPPINESS, radius_happy)
	var season_mod : float = GameManager.get_season_happy_modifier()
	if season_mod >= 0.0:
		ResourceManager.add(ResourceManager.HAPPINESS, season_mod)
	else:
		ResourceManager.spend(ResourceManager.HAPPINESS, -season_mod)

	# ── 13. Population growth / decline ──────────────────────────────────────
	var food      : float = ResourceManager.get_resource(ResourceManager.FOOD)
	var happiness : float = ResourceManager.get_resource(ResourceManager.HAPPINESS)
	var has_food  : bool  = food > 0.0
	var is_happy  : bool  = happiness >= 50.0

	if pop < _housing_capacity and has_food and is_happy:
		pop = min(pop + GROWTH_PER_DAY, _housing_capacity)
		EventBus.population_grew.emit(GROWTH_PER_DAY)
	elif not has_food or happiness < 20.0:
		pop = max(0, pop - DECLINE_PER_DAY)
		EventBus.population_declined.emit(DECLINE_PER_DAY)

	ResourceManager.set_value(ResourceManager.POPULATION, float(pop))
	EventBus.population_changed.emit(pop)

	# ── 14. Happiness drift from food / general wellbeing ────────────────────
	if has_food and is_happy:
		ResourceManager.add(ResourceManager.HAPPINESS, HAPPY_GAIN)
	elif not has_food:
		ResourceManager.spend(ResourceManager.HAPPINESS, HAPPY_LOSS)

	# ── 15. Day summary notification ─────────────────────────────────────────
	var total_income : float = wage_tax_income + prop_tax + flat_tax + prod_money - road_upkeep
	var net_food     : float = prod_food - food_consumed
	_notify_day_summary(day, total_income, net_food, prod_wood, pop)

	# ── 16. Crisis checks ────────────────────────────────────────────────────
	_check_crises()

	# ── 17. Random city events every 7 days ──────────────────────────────────
	if day % 7 == 0 and pop > 0:
		_maybe_trigger_event(day)

# ── Notifications ─────────────────────────────────────────────────────────────

func _notify_day_summary(day: int, net_money: float, net_food: float, net_wood: float, pop: int) -> void:
	var parts : Array[String] = []
	if net_money != 0.0: parts.append("%s$%d" % ["+" if net_money > 0 else "", int(net_money)])
	if net_food  != 0.0: parts.append("%s%d food" % ["+" if net_food > 0 else "", int(net_food)])
	if net_wood  > 0.0:  parts.append("+%d wood" % int(net_wood))
	if pop > 0:          parts.append("Pop: %d/%d" % [pop, _housing_capacity])
	if not parts.is_empty():
		EventBus.notify("Day %d: %s" % [day, ", ".join(parts)], Color.GREEN)

# ── Crisis detection ──────────────────────────────────────────────────────────

func _check_crises() -> void:
	if ResourceManager.get_resource(ResourceManager.FOOD) == 0.0:
		EventBus.food_shortage.emit()
		EventBus.notify("⚠ Food shortage!", Color.RED)
	if ResourceManager.get_resource(ResourceManager.MONEY) == 0.0:
		EventBus.money_shortage.emit()
		EventBus.notify("⚠ Out of money!", Color.RED)
	var happiness : float = ResourceManager.get_resource(ResourceManager.HAPPINESS)
	if happiness < 20.0:
		EventBus.happiness_critical.emit(happiness)
		EventBus.notify("⚠ Citizens are leaving!", Color.ORANGE_RED)

# ── Public API ────────────────────────────────────────────────────────────────

func get_housing_capacity() -> int:
	return _housing_capacity

## Rebuild _placed and _housing_capacity by scanning the gridmap directly.
## Call this after any bulk set_cell_item() load (sample map, save restore, etc.)
## so the economy simulation has correct state without needing individual signals.
func rebuild_from_gridmap(builder_node: Node) -> void:
	_placed.clear()
	_housing_capacity = 0
	var gm      : GridMap = builder_node.gridmap
	var structs : Array   = builder_node.structures
	for cell : Vector3i in gm.get_used_cells():
		var idx : int = gm.get_cell_item(cell)
		if idx < 0 or idx >= structs.size():
			continue
		_placed[cell] = idx
		var s : Resource = structs[idx]
		if s is BuildingData:
			var bd := s as BuildingData
			if bd.max_population > 0:
				_housing_capacity += bd.max_population
	# Push updated capacity label to HUD.
	var pop : float = ResourceManager.get_resource(ResourceManager.POPULATION)
	EventBus.population_changed.emit(int(pop))

func get_hospital_coverage() -> float:
	return hospital_coverage

func count(structure_index: int) -> int:
	var n : int = 0
	for idx : int in _placed.values():
		if idx == structure_index: n += 1
	return n

func get_all_positions() -> Array:
	return _placed.keys()

func get_at(grid_pos: Vector3i) -> int:
	return _placed.get(grid_pos, -1)

# ── Internal helpers ──────────────────────────────────────────────────────────

## Counts placed road tiles (non-BuildingData entries whose .tres starts with "road-").
func _count_road_tiles() -> int:
	if _builder == null:
		return 0
	var structures : Array = _builder.structures
	var count : int = 0
	for gp : Vector3i in _placed:
		var idx : int = _placed[gp]
		if idx < 0 or idx >= structures.size():
			continue
		var s : Resource = structures[idx]
		if not (s is BuildingData) and s.resource_path.get_file().begins_with("road-"):
			count += 1
	return count

## 25 % chance each check (every 7 days) of triggering a random city event.
func _maybe_trigger_event(_day: int) -> void:
	if randf() > 0.25:
		return
	var events : Array = [
		{ "n": "📈 Business Boom",        "money":  300.0, "food":    0.0, "happy":  5.0 },
		{ "n": "🎉 City Festival",         "money":   50.0, "food":   20.0, "happy": 15.0 },
		{ "n": "☀️ Drought",               "money":    0.0, "food":  -80.0, "happy": -5.0 },
		{ "n": "🏛 Infrastructure Grant",  "money":  500.0, "food":    0.0, "happy":  0.0 },
		{ "n": "🚨 Crime Wave",            "money": -100.0, "food":    0.0, "happy":-10.0 },
		{ "n": "🌾 Good Harvest",          "money":    0.0, "food":  150.0, "happy":  8.0 },
		{ "n": "💥 Industrial Accident",   "money": -150.0, "food":    0.0, "happy": -8.0 },
		{ "n": "🎪 Trade Fair",            "money":  200.0, "food":    0.0, "happy":  5.0 },
	]
	var e : Dictionary = events[randi() % events.size()]
	if e.money > 0.0:
		ResourceManager.add(ResourceManager.MONEY, e.money)
	elif e.money < 0.0:
		ResourceManager.spend(ResourceManager.MONEY, -e.money)
	if e.food > 0.0:
		ResourceManager.add(ResourceManager.FOOD, e.food)
	elif e.food < 0.0:
		ResourceManager.spend(ResourceManager.FOOD, -e.food)
	if e.happy > 0.0:
		ResourceManager.add(ResourceManager.HAPPINESS, e.happy)
	elif e.happy < 0.0:
		ResourceManager.spend(ResourceManager.HAPPINESS, -e.happy)
	var col : Color = Color.GOLD if float(e.money) >= 0.0 else Color.ORANGE_RED
	EventBus.notify("⚡ Event: %s!" % e.n, col)

func _get_building_data(structure_index: int) -> BuildingData:
	if _builder == null:
		return null
	var structures : Array = _builder.structures
	if structure_index < 0 or structure_index >= structures.size():
		return null
	var s : Resource = structures[structure_index]
	if s is BuildingData:
		return s as BuildingData
	return null
