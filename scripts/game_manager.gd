## GameManager.gd — Autoload singleton
## Handles game time, speed, pause state, seasons, and milestone unlocks.
extends Node

# ── Signals ──────────────────────────────────────────────────────────────────
signal day_changed(day: int)
signal speed_changed(speed: float)
signal game_paused(paused: bool)

# ── Constants ────────────────────────────────────────────────────────────────
const SPEED_STEPS: Array[float] = [0.0, 1.0, 2.0, 4.0, 8.0]
const DAY_DURATION_SECONDS: float = 120.0  # Real seconds per in-game day at 1× (≈ 2 min)

# ── Population goals (existing system) ───────────────────────────────────────
const POPULATION_GOALS : Array[int] = [10, 25, 50, 100, 250, 500]
var _goals_done : Array = []   # indices of completed goals

# ── Seasons ───────────────────────────────────────────────────────────────────
const SEASON_LENGTH     : int            = 15   ## in-game days per season
const SEASON_NAMES      : Array[String]  = ["Spring", "Summer", "Autumn", "Winter"]
const SEASON_ICONS      : Array[String]  = ["🌸", "☀️", "🍂", "❄️"]
## Multiplier applied to all food production this season.
const SEASON_FOOD_MULT  : Array[float]   = [1.20, 1.50, 0.75, 0.30]
## Daily happiness add/subtract from season mood.
const SEASON_HAPPY_MOD  : Array[float]   = [2.0,  3.5,  0.0, -4.0]

var season : int = 0   ## current season index 0–3

# ── Milestones ────────────────────────────────────────────────────────────────
## {population_threshold: milestone_label}  — notified once each.
const MILESTONES : Dictionary = {
	10:  "🏥 Hospital unlocked",
	25:  "🚔 Police Station unlocked",
	50:  "⚡ Power Plant unlocked",
	100: "🎓 University unlocked",
	250: "🏟 Stadium unlocked",
	500: "🏛 City Hall unlocked",
}
var _milestones_done : Array = []   ## population thresholds already triggered

# ── State ─────────────────────────────────────────────────────────────────────
var day: int = 1
var speed_index: int = 1          # 1 = normal (1x)
var is_paused: bool = false

var _day_timer: float = 0.0

# ── Lifecycle ─────────────────────────────────────────────────────────────────
func _ready() -> void:
	set_process(true)

func _process(delta: float) -> void:
	if is_paused:
		return

	var effective_speed: float = SPEED_STEPS[speed_index]
	_day_timer += delta * effective_speed

	if _day_timer >= DAY_DURATION_SECONDS:
		_day_timer -= DAY_DURATION_SECONDS
		day += 1
		day_changed.emit(day)
		EventBus.day_passed.emit(day)
		_check_season()
		_check_goals()
		_check_milestones()

# ── Public API ────────────────────────────────────────────────────────────────

## Toggle pause on/off.
func toggle_pause() -> void:
	set_paused(!is_paused)

## Set pause state explicitly.
func set_paused(value: bool) -> void:
	is_paused = value
	game_paused.emit(is_paused)

## Cycle through speed steps: 1x → 2x → 4x → 1x.
func cycle_speed() -> void:
	# Skip index 0 (paused) when cycling; use toggle_pause() for that.
	speed_index = (speed_index % (SPEED_STEPS.size() - 1)) + 1
	speed_changed.emit(SPEED_STEPS[speed_index])

## Set speed by index (0=pause, 1=1x, 2=2x, 3=4x, 4=8x).
func set_speed_index(index: int) -> void:
	if index == 0:
		set_paused(true)
	else:
		is_paused = false
		speed_index = clamp(index, 1, SPEED_STEPS.size() - 1)
		speed_changed.emit(SPEED_STEPS[speed_index])
		game_paused.emit(false)

## Get current speed multiplier.
func get_speed() -> float:
	return SPEED_STEPS[speed_index]

## Returns the normalised time-of-day (0.0 = midnight, 0.5 = noon, 1.0 = midnight).
## Mirrors the 't' value used by sun_cycle.gd.
func get_time_of_day() -> float:
	return _day_timer / DAY_DURATION_SECONDS

## Returns true when headlights should be on (before sunrise or after sunset).
## SUNRISE / SUNSET match the constants defined in sun_cycle.gd.
func is_night() -> bool:
	var t : float = get_time_of_day()
	return t < 0.22 or t > 0.78

## Get current day as formatted string.
func get_day_string() -> String:
	return "Day %d" % day

# ── Goal system ───────────────────────────────────────────────────────────────

func _check_goals() -> void:
	var pop : int = int(ResourceManager.get_resource(ResourceManager.POPULATION))

	for i in POPULATION_GOALS.size():
		if _goals_done.has(i):
			continue
		if pop >= POPULATION_GOALS[i]:
			_goals_done.append(i)
			var goal_name : String = "Population %d" % POPULATION_GOALS[i]
			EventBus.goal_completed.emit(goal_name)
			EventBus.notify("🏆 Goal: %s reached!" % goal_name, Color(1.0, 0.85, 0.0))

	# Emit current goal progress for HUD
	for i in POPULATION_GOALS.size():
		if not _goals_done.has(i):
			EventBus.goal_updated.emit("Pop %d" % POPULATION_GOALS[i], pop, POPULATION_GOALS[i])
			break

	# Game over: day > 10, no money, no population
	if day > 10:
		var money : float = ResourceManager.get_resource(ResourceManager.MONEY)
		if pop == 0 and money <= 0.0:
			EventBus.game_over_triggered.emit()
			EventBus.notify("💀 City abandoned — game over!", Color.RED)

# ── Season system ─────────────────────────────────────────────────────────────

func _check_season() -> void:
	var new_season : int = ((day - 1) / SEASON_LENGTH) % 4
	if new_season != season:
		season = new_season
		EventBus.season_changed.emit(SEASON_NAMES[season], season)
		EventBus.notify("%s Season: %s" % [SEASON_ICONS[season], SEASON_NAMES[season]],
			Color(1.0, 0.90, 0.45))

## Current season food production multiplier (1.5 in summer, 0.3 in winter).
func get_season_food_multiplier() -> float:
	return SEASON_FOOD_MULT[season]

## Daily happiness delta from season mood (+3.5 summer, -4 winter).
func get_season_happy_modifier() -> float:
	return SEASON_HAPPY_MOD[season]

## Human-readable season label e.g. "☀️ Summer".
func get_season_label() -> String:
	return "%s %s" % [SEASON_ICONS[season], SEASON_NAMES[season]]

# ── Milestone system ──────────────────────────────────────────────────────────

func _check_milestones() -> void:
	var pop : int = int(ResourceManager.get_resource(ResourceManager.POPULATION))
	for threshold : int in MILESTONES.keys():
		if _milestones_done.has(threshold):
			continue
		if pop >= threshold:
			_milestones_done.append(threshold)
			var label : String = MILESTONES[threshold]
			EventBus.milestone_unlocked.emit(label, threshold)
			EventBus.notify("🏆 Pop %d — %s!" % [threshold, label], Color(0.4, 1.0, 0.6))
