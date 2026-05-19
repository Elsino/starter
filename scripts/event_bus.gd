## EventBus.gd — Autoload singleton
## Central signal hub. Systems emit here; other systems connect here.
## Keeps all nodes decoupled — no direct node references needed.
extends Node

# ── Economy ───────────────────────────────────────────────────────────────────
signal cash_updated(new_cash: int)           # Emitted by builder.gd wrapper in Phase 3
signal resource_produced(type: String, amount: float)
signal resource_consumed(type: String, amount: float)

# ── Buildings ─────────────────────────────────────────────────────────────────
signal building_placed(structure_index: int, grid_pos: Vector3i)
signal building_demolished(grid_pos: Vector3i)
signal building_selected(structure_index: int, grid_pos: Vector3i, display_name: String)
signal selection_cleared()
signal build_mode_changed(is_build_mode: bool)
signal demolish_requested(grid_pos: Vector3i)
signal citizen_selected(citizen: Object)
signal citizen_deselected()
signal car_selected(car: Object)
signal car_deselected()

# ── Population ────────────────────────────────────────────────────────────────
signal population_changed(new_population: int)
signal population_grew(amount: int)
signal population_declined(amount: int)

# ── Time ──────────────────────────────────────────────────────────────────────
signal day_passed(day: int)
signal speed_changed(speed: float)
signal game_paused(paused: bool)

# ── Crisis / Events ───────────────────────────────────────────────────────────
signal food_shortage()
signal money_shortage()
signal happiness_critical(happiness: float)
signal disaster_triggered(type: String, location: Vector3i)
signal utility_shortage(type: String)            # "electricity" or "water"
signal crime_changed(new_rate: float)
signal education_changed(new_level: float)

# ── Seasons ────────────────────────────────────────────────────────────────────
signal season_changed(season_name: String, season_index: int)

# ── Citizens ──────────────────────────────────────────────────────────────────
signal citizen_died(citizen_name: String)

# ── Milestones ────────────────────────────────────────────────────────────────
signal milestone_unlocked(milestone_name: String, pop_required: int)

# ── Build palette ─────────────────────────────────────────────────────────────
signal structure_changed(index: int, display_name: String, price: int)

# ── Goals ─────────────────────────────────────────────────────────────────────
signal goal_updated(goal_name: String, current: int, target: int)
signal goal_completed(goal_name: String)
signal game_over_triggered()

# ── UI ────────────────────────────────────────────────────────────────────────
signal notification_requested(message: String, color: Color)

# ── Helpers ───────────────────────────────────────────────────────────────────

## Convenience: push a floating notification message.
func notify(message: String, color: Color = Color.WHITE) -> void:
	notification_requested.emit(message, color)
