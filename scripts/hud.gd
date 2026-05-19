## HUD.gd — Autoload CanvasLayer
##
## Adds the game HUD entirely in code — no .tscn files modified.
## Sits on CanvasLayer layer=2 so it renders above the existing UI (layer=1).
##
## Displays:
##   • Resource bar  — Food, Wood, Population, Happiness, current Day
##   • Speed buttons — Pause / 1× / 2× / 4×
##   • Notification toasts — fade-out messages from EventBus.notify()
extends CanvasLayer

# ── Palette ───────────────────────────────────────────────────────────────────
const C_FOOD  := Color(0.35, 0.80, 0.25)
const C_WOOD  := Color(0.72, 0.52, 0.25)
const C_POP   := Color(0.45, 0.65, 1.00)
const C_HAPPY := Color(1.00, 0.82, 0.20)
const C_DAY   := Color(0.85, 0.92, 1.00)
const C_WHITE := Color.WHITE
const C_PANEL := Color(0.08, 0.08, 0.08, 0.65)
const C_ELEC  := Color(1.00, 0.95, 0.30)
const C_WATER := Color(0.30, 0.70, 1.00)
const C_CRIME := Color(1.00, 0.35, 0.35)
const C_EDU   := Color(0.55, 0.90, 1.00)
const C_GOODS := Color(0.90, 0.60, 0.20)

# ── UI references ─────────────────────────────────────────────────────────────
var _lbl_food:  Label
var _lbl_wood:  Label
var _lbl_pop:   Label
var _lbl_happy: Label
var _lbl_day:   Label
var _lbl_clock: Label   ## 24-hour clock updated every frame
# ── Second resource row ────────────────────────────────────────────────────────
var _lbl_elec  : Label
var _lbl_water : Label
var _lbl_crime : Label
var _lbl_edu   : Label
var _lbl_goods : Label

var _speed_btns: Array[Button] = []
var _notify_root: VBoxContainer
var _mode_btn: Button
var _pave_btn: Button
var _info_panel: PanelContainer
var _info_lbl: Label
var _demolish_panel: PanelContainer
var _demolish_btn: Button
var _selected_pos: Vector3i = Vector3i(-9999, -9999, -9999)
var _citizen_panel: PanelContainer
var _citizen_lbl: Label
var _car_panel: PanelContainer
var _car_lbl: Label
var _selected_car = null   ## Car inner-class instance; untyped so duck-typing works on .node etc.
var _follow_btns : Array[Button] = []   ## [Chase, TopDown, Free] — highlight active mode

# ── Structure indicator + palette ─────────────────────────────────────────────
var _struct_lbl:    Label
var _goal_lbl:      Label
var _palette_hbox:  HBoxContainer
var _palette_btns:  Array[Button] = []
var _palette_built: bool = false

# ── Font (reuse the project font if available) ────────────────────────────────
var _font: Font = null

# ── Root control (all panels parented here so anchors resolve to screen size) ─
var _root: Control

# ── Pause / Escape menu ───────────────────────────────────────────────────────
var _pause_menu : Control = null
var _pm_content : Control = null
var _pm_active  : String  = ""
var _esc_count  : int     = 0
var _esc_timer  : float   = 0.0
const ESC_WINDOW : float  = 0.45

# ── Mini-map ──────────────────────────────────────────────────────────────────
var _minimap_img   : Image        = null
var _minimap_tex   : ImageTexture = null
var _minimap_rect  : TextureRect  = null
var _minimap_timer : float        = 0.0
const MM_PX    : int = 96   ## pixel dimensions of the minimap image
const MM_CELLS : int = 96   ## world cells visible (1 px = 1 cell)

# ── Lifecycle ─────────────────────────────────────────────────────────────────
func _ready() -> void:
	layer = 2

	# Full-screen root so anchor presets resolve against the actual viewport size.
	_root = Control.new()
	_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_root)

	# Try to load project font; fall back to default silently.
	if ResourceLoader.exists("res://fonts/lilita_one_regular.ttf"):
		_font = load("res://fonts/lilita_one_regular.ttf")

	_build_resource_bar()
	_build_economy_bar()
	_build_speed_controls()
	_build_notification_area()
	_build_info_panel()
	_build_citizen_panel()
	_build_car_panel()
	_build_structure_indicator()
	_build_palette_strip()
	_build_minimap()

	# Connect signals.
	ResourceManager.resource_changed.connect(_on_resource_changed)
	GameManager.day_changed.connect(_on_day_changed)
	EventBus.season_changed.connect(_on_season_changed)
	EventBus.notification_requested.connect(_on_notification)
	EventBus.build_mode_changed.connect(_on_build_mode_changed)
	EventBus.building_selected.connect(_on_building_selected)
	EventBus.selection_cleared.connect(_on_selection_cleared)
	EventBus.citizen_selected.connect(_on_citizen_selected)
	EventBus.citizen_deselected.connect(_on_citizen_deselected)
	EventBus.car_selected.connect(_on_car_selected)
	EventBus.car_deselected.connect(_on_car_deselected)
	EventBus.structure_changed.connect(_on_structure_changed)
	EventBus.goal_updated.connect(_on_goal_updated)
	EventBus.goal_completed.connect(_on_goal_completed)
	# Refresh pop label whenever housing capacity changes
	EventBus.building_placed.connect(func(_a, _b): _refresh_pop_label())
	EventBus.building_demolished.connect(func(_a): _refresh_pop_label())
	# Refresh palette locks when population changes (buildings unlock at thresholds)
	EventBus.population_changed.connect(func(_p): _refresh_palette_locks())

	# Seed labels with current values on startup.
	for res in [ResourceManager.FOOD, ResourceManager.WOOD, ResourceManager.POPULATION,
				ResourceManager.HAPPINESS, ResourceManager.ELECTRICITY, ResourceManager.WATER,
				ResourceManager.CRIME, ResourceManager.EDUCATION, ResourceManager.GOODS]:
		_on_resource_changed(res, ResourceManager.get_resource(res))
	_on_day_changed(GameManager.day)
	_highlight_speed_btn()

# ── Builder helpers ───────────────────────────────────────────────────────────

func _make_label(text: String, color: Color, size: int = 18) -> Label:
	var lbl := Label.new()
	lbl.text = text
	lbl.add_theme_color_override("font_color", color)
	lbl.add_theme_font_size_override("font_size", size)
	if _font:
		lbl.add_theme_font_override("font", _font)
	return lbl

func _make_panel(pos: Vector2, min_size: Vector2) -> PanelContainer:
	var style := StyleBoxFlat.new()
	style.bg_color = C_PANEL
	style.corner_radius_top_left    = 6
	style.corner_radius_top_right   = 6
	style.corner_radius_bottom_left = 6
	style.corner_radius_bottom_right= 6
	style.content_margin_left   = 10.0
	style.content_margin_right  = 10.0
	style.content_margin_top    = 6.0
	style.content_margin_bottom = 6.0

	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", style)
	panel.position = pos
	panel.custom_minimum_size = min_size
	_root.add_child(panel)
	return panel

# ── Resource bar ──────────────────────────────────────────────────────────────

func _build_resource_bar() -> void:
	# Sits to the right of the existing cash display (which ends around x=280)
	var panel := _make_panel(Vector2(290, 14), Vector2(0, 40))

	var hbox := HBoxContainer.new()
	hbox.add_theme_constant_override("separation", 20)
	panel.add_child(hbox)

	_lbl_food  = _make_label("Food: 500",   C_FOOD)
	_lbl_wood  = _make_label("Wood: 200",   C_WOOD)
	_lbl_pop   = _make_label("Pop: 0",      C_POP)
	_lbl_happy = _make_label("Happy: 100",  C_HAPPY)
	_lbl_day   = _make_label("Day 1",       C_DAY)
	_lbl_clock = _make_label("🕛 00:00",    C_DAY)

	for lbl in [_lbl_food, _lbl_wood, _lbl_pop, _lbl_happy, _lbl_day, _lbl_clock]:
		hbox.add_child(lbl)

# ── Economy / services bar (row 2) ───────────────────────────────────────────

func _build_economy_bar() -> void:
	var panel := _make_panel(Vector2(290, 60), Vector2(0, 36))

	var hbox := HBoxContainer.new()
	hbox.add_theme_constant_override("separation", 18)
	panel.add_child(hbox)

	_lbl_elec  = _make_label("⚡ --",   C_ELEC,  15)
	_lbl_water = _make_label("💧 --",   C_WATER, 15)
	_lbl_crime = _make_label("🚔 0%",   C_CRIME, 15)
	_lbl_edu   = _make_label("📚 0%",   C_EDU,   15)
	_lbl_goods = _make_label("📦 0",    C_GOODS, 15)

	for lbl in [_lbl_elec, _lbl_water, _lbl_crime, _lbl_edu, _lbl_goods]:
		hbox.add_child(lbl)

# ── Speed controls ────────────────────────────────────────────────────────────

func _build_speed_controls() -> void:
	var panel := _make_panel(Vector2(0, 14), Vector2(0, 40))
	panel.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT)
	panel.position.y = 14
	panel.offset_left  = -435
	panel.offset_right = -10

	var hbox := HBoxContainer.new()
	hbox.add_theme_constant_override("separation", 4)
	panel.add_child(hbox)

	# ── Mode button ──────────────────────────────────────────────────────────
	_mode_btn = Button.new()
	_mode_btn.text = "🔨 Build"
	_mode_btn.custom_minimum_size = Vector2(90, 30)
	_mode_btn.toggle_mode = false
	if _font: _mode_btn.add_theme_font_override("font", _font)
	_mode_btn.add_theme_font_size_override("font_size", 15)
	_mode_btn.modulate = Color(1.0, 0.85, 0.2)
	_mode_btn.pressed.connect(func() -> void:
		var builder := get_tree().get_first_node_in_group("builder")
		if builder: builder.set_build_mode(not builder.build_mode)
	)
	hbox.add_child(_mode_btn)

	# ── Pave toggle button ───────────────────────────────────────────────────
	_pave_btn = Button.new()
	_pave_btn.text = "🛤 Pave: ON"
	_pave_btn.custom_minimum_size = Vector2(105, 30)
	_pave_btn.toggle_mode = false
	if _font: _pave_btn.add_theme_font_override("font", _font)
	_pave_btn.add_theme_font_size_override("font_size", 15)
	_pave_btn.modulate = Color(1.0, 0.85, 0.2)
	_pave_btn.pressed.connect(func() -> void:
		var builder := get_tree().get_first_node_in_group("builder")
		if builder:
			builder.auto_pavement = not builder.auto_pavement
			var on : bool = builder.auto_pavement
			_pave_btn.text    = "🛤 Pave: %s" % ("ON" if on else "OFF")
			_pave_btn.modulate = Color(1.0, 0.85, 0.2) if on else Color(0.6, 0.6, 0.6)
	)
	hbox.add_child(_pave_btn)

	# ── Separator ────────────────────────────────────────────────────────────
	var sep := VSeparator.new()
	sep.custom_minimum_size = Vector2(2, 0)
	hbox.add_child(sep)

	# ── Speed buttons ────────────────────────────────────────────────────────
	var labels := ["⏸", "1×", "2×", "4×", "8×"]
	for i in labels.size():
		var btn := Button.new()
		btn.text = labels[i]
		btn.custom_minimum_size = Vector2(38, 30)
		btn.toggle_mode = false
		if _font: btn.add_theme_font_override("font", _font)
		btn.add_theme_font_size_override("font_size", 16)
		var captured_i : int = i
		btn.pressed.connect(func() -> void: _on_speed_pressed(captured_i))
		hbox.add_child(btn)
		_speed_btns.append(btn)

	_highlight_speed_btn()

# ── Notification toasts ───────────────────────────────────────────────────────

func _build_notification_area() -> void:
	_notify_root = VBoxContainer.new()
	_notify_root.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT)
	_notify_root.offset_left  = -320
	_notify_root.offset_right = -10
	_notify_root.offset_top   = 70
	_notify_root.add_theme_constant_override("separation", 4)
	_root.add_child(_notify_root)

# ── Signal handlers ───────────────────────────────────────────────────────────

func _refresh_pop_label() -> void:
	var pop : int = int(ResourceManager.get_resource(ResourceManager.POPULATION))
	var cap : int = BuildingManager.get_housing_capacity()
	_lbl_pop.text = "Pop: %d/%d" % [pop, cap]

func _on_resource_changed(type: String, value: float) -> void:
	match type:
		ResourceManager.FOOD:
			_lbl_food.text  = "🌾 %d"      % int(value)
		ResourceManager.WOOD:
			_lbl_wood.text  = "🪵 %d"      % int(value)
		ResourceManager.POPULATION:
			_refresh_pop_label()
		ResourceManager.HAPPINESS:
			_lbl_happy.text = "😊 %d"      % int(value)
		ResourceManager.ELECTRICITY:
			if not is_instance_valid(_lbl_elec): return
			if value >= 0.0:
				_lbl_elec.text     = "⚡ +%d" % int(value)
				_lbl_elec.modulate = C_ELEC
			else:
				_lbl_elec.text     = "⚡ %d!" % int(value)
				_lbl_elec.modulate = C_CRIME   # red warning
		ResourceManager.WATER:
			if not is_instance_valid(_lbl_water): return
			if value >= 0.0:
				_lbl_water.text    = "💧 +%d" % int(value)
				_lbl_water.modulate = C_WATER
			else:
				_lbl_water.text    = "💧 %d!" % int(value)
				_lbl_water.modulate = C_CRIME
		ResourceManager.CRIME:
			if not is_instance_valid(_lbl_crime): return
			_lbl_crime.text    = "🚔 %d%%" % int(value)
			_lbl_crime.modulate = C_CRIME if value >= 40.0 else Color(0.8, 0.8, 0.8)
		ResourceManager.EDUCATION:
			if not is_instance_valid(_lbl_edu): return
			_lbl_edu.text = "📚 %d%%" % int(value)
		ResourceManager.GOODS:
			if not is_instance_valid(_lbl_goods): return
			_lbl_goods.text = "📦 %d" % int(value)

func _on_day_changed(day: int) -> void:
	_lbl_day.text = "Day %d  %s" % [day, GameManager.get_season_label()]

func _on_season_changed(_season_name: String, _season_index: int) -> void:
	# Day label already reads the season label; just refresh it.
	_lbl_day.text = "Day %d  %s" % [GameManager.day, GameManager.get_season_label()]

func _on_notification(message: String, color: Color) -> void:
	var lbl := _make_label(message, color, 15)
	lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_notify_root.add_child(lbl)

	# Fade out over 1 s after a 2 s hold, then remove.
	var tw := create_tween()
	tw.tween_interval(2.0)
	tw.tween_property(lbl, "modulate:a", 0.0, 1.0)
	tw.tween_callback(lbl.queue_free)

func _on_speed_pressed(index: int) -> void:
	GameManager.set_speed_index(index)
	_highlight_speed_btn()

func _highlight_speed_btn() -> void:
	for i in _speed_btns.size():
		var is_active: bool = (
			(i == 0 and GameManager.is_paused) or
			(i != 0 and not GameManager.is_paused and GameManager.speed_index == i)
		)
		_speed_btns[i].modulate = Color(1.0, 0.85, 0.2) if is_active else Color.WHITE


# ── Building info panel (info + demolish in one panel) ───────────────────────

func _build_info_panel() -> void:
	# Single panel containing info text + demolish button stacked vertically.
	# offset_top is recalculated after each text update via _fit_info_panel().
	_info_panel = _make_panel(Vector2(0, 0), Vector2(270, 0))
	_info_panel.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_RIGHT)
	_info_panel.offset_left   = -290
	_info_panel.offset_right  = -10
	_info_panel.offset_bottom = -80   # 10px gap above the palette strip top (palette top = -70)
	_info_panel.offset_top    = -350  # large initial value, shrunk after layout
	_info_panel.visible = false

	var vbox := VBoxContainer.new()
	vbox.add_theme_constant_override("separation", 6)
	vbox.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_info_panel.add_child(vbox)

	_info_lbl = _make_label("", C_WHITE, 15)
	_info_lbl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_info_lbl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vbox.add_child(_info_lbl)

	var sep := HSeparator.new()
	vbox.add_child(sep)

	_demolish_btn = Button.new()
	_demolish_btn.text = "🗑  Demolish"
	_demolish_btn.custom_minimum_size = Vector2(240, 32)
	_demolish_btn.toggle_mode = false
	if _font:
		_demolish_btn.add_theme_font_override("font", _font)
	_demolish_btn.add_theme_font_size_override("font_size", 15)
	_demolish_btn.modulate = Color(1.0, 0.35, 0.35)
	_demolish_btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vbox.add_child(_demolish_btn)

	_demolish_panel = _info_panel  # alias — show/hide code targets one panel

func _fit_info_panel() -> void:
	if not is_instance_valid(_info_panel):
		return
	var min_h : float = _info_panel.get_combined_minimum_size().y
	_info_panel.offset_top = _info_panel.offset_bottom - min_h - 4

# ── Signal handlers — mode & selection ───────────────────────────────────────

func _on_demolish_btn_pressed() -> void:
	EventBus.demolish_requested.emit(_selected_pos)

func _input(event: InputEvent) -> void:
	# ── Demolish button hit-test ──────────────────────────────────────────────
	if is_instance_valid(_info_panel) and _info_panel.visible:
		if event is InputEventMouseButton:
			var mb := event as InputEventMouseButton
			if mb.pressed and mb.button_index == MOUSE_BUTTON_LEFT:
				if is_instance_valid(_demolish_btn) and \
						_demolish_btn.get_global_rect().has_point(mb.position):
					get_viewport().set_input_as_handled()
					_on_demolish_btn_pressed()
					return
	# ── Escape / pause menu ───────────────────────────────────────────────────
	if event.is_action_pressed("ui_cancel"):
		if is_instance_valid(_pause_menu) and _pause_menu.visible:
			_close_pause_menu()
			get_viewport().set_input_as_handled()
			return
		if _esc_timer > 0.0:
			_esc_count += 1
		else:
			_esc_count = 1
		_esc_timer = ESC_WINDOW
		if _esc_count >= 2:
			_esc_count = 0
			_esc_timer = 0.0
			_open_pause_menu()
			get_viewport().set_input_as_handled()
			return
		var builder := get_tree().get_first_node_in_group("builder")
		if builder:
			builder.set_build_mode(not builder.build_mode)
		get_viewport().set_input_as_handled()

func _on_build_mode_changed(is_build: bool) -> void:
	if is_instance_valid(_mode_btn):
		_mode_btn.text = "🔨 Build" if is_build else "🔍 Select"
		_mode_btn.modulate = Color(1.0, 0.85, 0.2) if is_build else Color(0.4, 0.8, 1.0)
	if is_build:
		_on_selection_cleared()
		_on_citizen_deselected()
		_on_car_deselected()

func _on_building_selected(structure_index: int, grid_pos: Vector3i, display_name: String) -> void:
	if not is_instance_valid(_info_panel):
		return

	_selected_pos = grid_pos

	# Build info text from BuildingData if available.
	var builder := get_tree().get_first_node_in_group("builder")
	var lines: Array[String] = []
	lines.append("📍 %s" % (display_name if display_name != "" else "Unknown"))
	lines.append("Grid: %s" % str(grid_pos))
	var _t_name := TerrainMap.get_terrain_name(grid_pos.x, grid_pos.z)
	var _t_mult := TerrainMap.get_cost_multiplier(grid_pos.x, grid_pos.z)
	var _t_icon := "🌿" if _t_name == "Plains" else ("⛰️" if _t_name == "Hills" else "🏔️")
	if _t_mult > 1.0:
		lines.append("%s Terrain: %s (×%.2f cost)" % [_t_icon, _t_name, _t_mult])
	else:
		lines.append("%s Terrain: %s" % [_t_icon, _t_name])

	if builder and structure_index < builder.structures.size():
		var s: Resource = builder.structures[structure_index]
		lines.append("Cost: $%d" % s.price)
		if s is BuildingData:
			var bd := s as BuildingData
			if not bd.category.is_empty():
				lines.append("Type: %s" % bd.category.capitalize())
			if not bd.description.is_empty():
				lines.append(bd.description)
			lines.append("─────────────")
			if bd.max_population > 0:
				var residents : int = AgentManager.get_residents_at(grid_pos)
				lines.append("🏠 Housing: %d / %d residents" % [residents, bd.max_population])
			else:
				var workers : int = AgentManager.get_workers_at(grid_pos)
				if workers > 0:
					lines.append("👷 Workers assigned: %d" % workers)
			if bd.produces_money > 0:
				lines.append("💰 Income: $%d/day" % int(bd.produces_money))
			if bd.produces_food > 0:
				lines.append("🌾 Food: +%d/day" % int(bd.produces_food))
			if bd.produces_wood > 0:
				lines.append("🪵 Wood: +%d/day" % int(bd.produces_wood))
			if bd.produces_happiness > 0:
				lines.append("😊 Happiness: +%d/day" % int(bd.produces_happiness))
			if bd.happiness_radius > 0:
				lines.append("📡 Aura radius: %d tiles (bonus: +%.1f)" % [bd.happiness_radius, bd.happiness_area_bonus])
			if bd.requires_food > 0:
				lines.append("🍞 Needs food: %d/day" % int(bd.requires_food))
			if bd.requires_wood > 0:
				lines.append("🪵 Needs wood: %d/day" % int(bd.requires_wood))
			# ── New economy fields ────────────────────────────────────────
			if bd.electricity_provides > 0:
				lines.append("⚡ Provides: %d electricity" % bd.electricity_provides)
			if bd.electricity_cost > 0:
				lines.append("⚡ Uses: %d electricity/day" % bd.electricity_cost)
			if bd.water_provides > 0:
				lines.append("💧 Provides: %d water" % bd.water_provides)
			if bd.water_cost > 0:
				lines.append("💧 Uses: %d water/day" % bd.water_cost)
			if bd.crime_reduction > 0:
				lines.append("🚔 Crime reduction: -%.0f" % bd.crime_reduction)
			if bd.education_bonus > 0:
				lines.append("📚 Education: +%.1f/day" % bd.education_bonus)
			if bd.health_bonus > 0:
				lines.append("🏥 Health bonus: +%.1f/day" % bd.health_bonus)
			if bd.produces_goods > 0:
				lines.append("📦 Produces goods: +%.0f/day" % bd.produces_goods)
			if bd.requires_goods > 0:
				lines.append("📦 Needs goods: %.0f/day" % bd.requires_goods)
			if bd.refund_percent > 0:
				lines.append("↩ Refund: $%d" % bd.get_refund())
			# City-wide employment summary at bottom
			var emp : Array = AgentManager.get_employment_count()
			lines.append("──────────────────────")
			lines.append("🌆 City: %d employed  %d seeking" % [emp[0], emp[1]])

	_info_lbl.text = "\n".join(lines)
	_info_panel.visible = true
	call_deferred("_fit_info_panel")

func _on_selection_cleared() -> void:
	if is_instance_valid(_info_panel):
		_info_panel.visible = false

# ── Citizen info panel ────────────────────────────────────────────────────────

func _build_citizen_panel() -> void:
	_citizen_panel = _make_panel(Vector2(0, 0), Vector2(270, 0))
	_citizen_panel.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	_citizen_panel.offset_left   = 10
	_citizen_panel.offset_right  = 295
	_citizen_panel.offset_top    = -350   # shrunk by _fit_citizen_panel
	_citizen_panel.offset_bottom = -80   # 10px gap above the palette strip top (palette top = -70)
	_citizen_panel.visible = false

	var vbox := VBoxContainer.new()
	vbox.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_citizen_panel.add_child(vbox)

	_citizen_lbl = _make_label("", C_WHITE, 15)
	_citizen_lbl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_citizen_lbl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vbox.add_child(_citizen_lbl)

func _fit_citizen_panel() -> void:
	if not is_instance_valid(_citizen_panel):
		return
	var min_h : float = _citizen_panel.get_combined_minimum_size().y
	_citizen_panel.offset_top = _citizen_panel.offset_bottom - min_h - 4

func _on_citizen_selected(citizen: Object) -> void:
	if not is_instance_valid(_citizen_panel):
		return
	_on_selection_cleared()   # can't show both panels at once

	# Read properties (GDScript resolves these at runtime on Object-typed refs)
	var name_str  : String = citizen.full_name
	var age_val   : int    = int(float(citizen.age))   # age is float internally
	var gender    : String = citizen.gender
	var pers      : String = citizen.personality
	var job_str   : String = citizen.job
	var wealth    : String = citizen.wealth
	var state_idx : int    = citizen.state
	var e         : float  = citizen.need_energy
	var h         : float  = citizen.need_hunger
	var f         : float  = citizen.need_fun
	var s         : float  = citizen.need_social

	var life_str  : String = citizen.call("life_stage")
	var state_str : String = AgentManager.STATE_NAMES[clampi(state_idx, 0, AgentManager.STATE_NAMES.size() - 1)]
	var gender_icon : String = "♂" if gender == "Male" else "♀"

	# Home / work location
	var home_cell : Vector3i = citizen.home_cell
	var work_cell : Vector3i = citizen.work_cell
	var has_wp    : bool     = AgentManager._has_workplace(citizen)
	var home_str  : String   = "(%d, %d)" % [home_cell.x, home_cell.z]
	var work_str  : String
	if has_wp:
		var dx : int = work_cell.x - home_cell.x
		var dz : int = work_cell.z - home_cell.z
		var dist : int = abs(dx) + abs(dz)
		work_str = "(%d, %d)  ~%d tiles" % [work_cell.x, work_cell.z, dist]
	else:
		work_str = "None — seeking work"

	var emp_str : String = "✅ Employed" if has_wp else "❌ Unemployed"

	# Small needs bar: 8 blocks
	var bar := func(val: float) -> String:
		var n : int = clampi(int(val * 8.0 + 0.5), 0, 8)
		return "█".repeat(n) + "░".repeat(8 - n) + " %d%%" % int(val * 100)

	var health_val : float = float(citizen.get("health") if citizen.get("health") != null else 100.0)
	var health_col : String = "❤️" if health_val > 60.0 else ("🟡" if health_val > 30.0 else "💀")

	var lines : Array[String] = [
		"%s %s" % [gender_icon, name_str],
		"Age: %d  ·  %s" % [age_val, life_str],
		"──────────────────────",
		"💼 %s  ·  %s" % [job_str, emp_str],
		"🏠 Home: %s" % home_str,
		"🏢 Work: %s" % work_str,
		"──────────────────────",
		"Trait: %s" % pers,
		"Wealth: %s" % wealth,
		"Status: %s" % state_str,
		"──────────────────────",
		"%s Health  %s" % [health_col, bar.call(health_val / 100.0)],
		"⚡ Energy  %s" % bar.call(e),
		"🍞 Hunger  %s" % bar.call(h),
		"🎉 Fun     %s" % bar.call(f),
		"👥 Social  %s" % bar.call(s),
	]
	_citizen_lbl.text = "\n".join(lines)
	_citizen_panel.visible = true
	call_deferred("_fit_citizen_panel")

func _on_citizen_deselected() -> void:
	if is_instance_valid(_citizen_panel):
		_citizen_panel.visible = false

# ── Car info panel ────────────────────────────────────────────────────────────

func _build_car_panel() -> void:
	## Positioned at bottom-left, sitting above the palette strip (palette = 70px from bottom).
	## Both panels are never visible simultaneously.
	_car_panel = _make_panel(Vector2(0, 0), Vector2(270, 0))
	_car_panel.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	_car_panel.offset_left   = 10
	_car_panel.offset_right  = 295
	_car_panel.offset_top    = -310   # recalculated by _fit_car_panel after layout
	_car_panel.offset_bottom = -80   # 10px gap above the palette strip top (palette top = -70)
	_car_panel.visible = false

	var vbox := VBoxContainer.new()
	vbox.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_car_panel.add_child(vbox)

	_car_lbl = _make_label("", C_WHITE, 15)
	_car_lbl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_car_lbl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vbox.add_child(_car_lbl)

	# ── Follow-camera buttons ─────────────────────────────────────────────────
	var sep := HSeparator.new()
	vbox.add_child(sep)

	var follow_lbl := _make_label("📷 Camera follow", C_WHITE, 13)
	vbox.add_child(follow_lbl)

	var hbox := HBoxContainer.new()
	hbox.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vbox.add_child(hbox)

	_follow_btns.clear()
	var follow_labels : Array[String] = ["🎥 Chase", "⬆ Top-Down", "✕ Free"]
	for i in follow_labels.size():
		var btn := Button.new()
		btn.text = follow_labels[i]
		btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		btn.flat = false
		var captured_i := i
		btn.pressed.connect(func() -> void: _on_follow_btn(captured_i))
		hbox.add_child(btn)
		_follow_btns.append(btn)

func _fit_car_panel() -> void:
	if not is_instance_valid(_car_panel):
		return
	var min_h : float = _car_panel.get_combined_minimum_size().y
	_car_panel.offset_top = _car_panel.offset_bottom - min_h - 4

func _on_car_selected(car: Object) -> void:
	if not is_instance_valid(_car_panel):
		return
	_on_selection_cleared()       ## hide building panel
	_on_citizen_deselected()      ## hide citizen panel
	_selected_car = car
	_refresh_car_panel()
	_car_panel.visible = true
	call_deferred("_fit_car_panel")

func _refresh_car_panel() -> void:
	if _selected_car == null or not is_instance_valid(_car_panel):
		return
	var car : Object = _selected_car
	if not is_instance_valid(car.node):
		_on_car_deselected()
		return

	# Model name: prettify "suv-luxury" → "Suv Luxury"
	var raw_name   : String = str(car.model_name)
	var model_str  : String = raw_name.replace("-", " ").replace("_", " ").capitalize()
	if model_str == "Box":
		model_str = "🟫 Box (no model)"
	else:
		model_str = "🚗 " + model_str

	# Direction
	var dir_str  : String = TrafficManager.dir_name(car.dir)

	# Speed in km/h equivalent (tile = ~9 m, speed in tiles/sec → km/h)
	var game_spd  : float  = 0.0 if GameManager.is_paused else GameManager.get_speed()
	var tiles_sec : float  = TrafficManager.CAR_SPEED * game_spd
	var kmh       : float  = tiles_sec * 9.0 * 3.6   # tiles/s × 9 m/tile × 3.6 s/h→km/h

	# Tile position
	var tile_x : int = car.cur.x
	var tile_z : int = car.cur.z

	# Odometer
	var odo_tiles : int = car.tiles_driven
	var odo_m     : int = odo_tiles * 9   # 1 tile ≈ 9 m

	var status_str : String
	if car.junction_wait > 0.0:
		status_str = "⏸ Yielding at crossroads"
	elif car.speed_scale == 0.0:
		status_str = "🛑 Waiting (pedestrian)"
	elif car.speed_scale <= TrafficManager.MIN_FOLLOW_SCALE + 0.05:
		status_str = "🐢 Following (slow)"
	elif car.speed_scale < 0.80:
		status_str = "🟡 Braking"
	else:
		status_str = "✅ Moving"

	# Route info — use address names (e.g. "14 Oak Avenue")
	var start_str  : String = car.start_name if car.start_name != "" else "(%d, %d)" % [car.start_tile.x, car.start_tile.z]
	var dest_str   : String = car.dest_name  if car.dest_name  != "" else "(%d, %d)" % [car.dest_tile.x,  car.dest_tile.z]
	var route_len  : int    = max(car.waypoints.size() - 1, 1)
	var route_done : int    = clampi(car.wp_index, 0, route_len)
	var route_pct  : int    = int(float(route_done) / float(route_len) * 100.0)
	var route_bar  : String = "█".repeat(route_pct / 10) + "░".repeat(10 - route_pct / 10)

	var lines : Array[String] = [
		model_str,
		"──────────────────────",
		"🚩 From: %s" % start_str,
		"🏁 To:   %s" % dest_str,
		"%s %d%%" % [route_bar, route_pct],
		"──────────────────────",
		"📍 Tile: (%d, %d)" % [tile_x, tile_z],
		"🧭 Direction: %s" % dir_str,
		"🚀 Speed: %.0f km/h  (×%.2f)" % [kmh * car.speed_scale, car.speed_scale],
		status_str,
		"──────────────────────",
		"🛣 Odometer: %d tiles  (%d m)" % [odo_tiles, odo_m],
	]
	_car_lbl.text = "\n".join(lines)

func _on_car_deselected() -> void:
	_selected_car = null
	_stop_follow()
	if is_instance_valid(_car_panel):
		_car_panel.visible = false

func _get_view() -> Node3D:
	return get_tree().get_first_node_in_group("view") as Node3D

func _stop_follow() -> void:
	var view := _get_view()
	if view and view.has_method("stop_follow"):
		view.stop_follow()
	_highlight_follow_btn(-1)

func _on_follow_btn(index: int) -> void:
	if _selected_car == null:
		return
	var node = _selected_car.get("node")
	if node == null or not is_instance_valid(node):
		return

	var view := _get_view()
	if view == null or not view.has_method("start_follow"):
		return

	# Stop any active follow first so there is never two modes running at once.
	view.stop_follow()

	match index:
		0:   # Chase
			view.start_follow(node, 1)   # 1 = FOLLOW_CHASE
			_highlight_follow_btn(0)
		1:   # Top-Down
			view.start_follow(node, 2)   # 2 = FOLLOW_TOPDOWN
			_highlight_follow_btn(1)
		2:   # Free — already stopped above
			_highlight_follow_btn(-1)

func _highlight_follow_btn(active: int) -> void:
	for i in _follow_btns.size():
		if i < _follow_btns.size() and is_instance_valid(_follow_btns[i]):
			_follow_btns[i].modulate = Color(1.0, 0.85, 0.0) if i == active else Color.WHITE

# ── Structure indicator ───────────────────────────────────────────────────────

func _build_structure_indicator() -> void:
	var panel := _make_panel(Vector2(0, 0), Vector2(220, 0))
	panel.set_anchors_and_offsets_preset(Control.PRESET_CENTER_BOTTOM)
	panel.offset_left   = -140
	panel.offset_right  = 140
	panel.offset_bottom = -75
	panel.offset_top    = -120

	var vbox := VBoxContainer.new()
	panel.add_child(vbox)

	_goal_lbl = _make_label("", Color(1.0, 0.85, 0.2), 13)
	_goal_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	vbox.add_child(_goal_lbl)

	_struct_lbl = _make_label("", C_WHITE, 15)
	_struct_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	vbox.add_child(_struct_lbl)

func _build_palette_strip() -> void:
	var panel := _make_panel(Vector2(0, 0), Vector2(0, 0))
	panel.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	panel.offset_left   = 10
	panel.offset_right  = -10
	panel.offset_bottom = -10
	panel.offset_top    = -70

	var scroll := ScrollContainer.new()
	scroll.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.vertical_scroll_mode  = ScrollContainer.SCROLL_MODE_DISABLED
	panel.add_child(scroll)

	_palette_hbox = HBoxContainer.new()
	_palette_hbox.add_theme_constant_override("separation", 4)
	scroll.add_child(_palette_hbox)
func _fill_palette(builder: Node) -> void:
	# Build categorised palette.
	# Clear old buttons
	for ch in _palette_hbox.get_children():
		ch.queue_free()
	_palette_btns.clear()

	# Category definitions: label → filename prefix or type test
	var categories : Array[String] = ["Roads", "Pavement", "Buildings", "Services", "Nature"]
	var cat_colors : Array[Color]  = [
		Color(0.30, 0.55, 0.90),   # Roads — blue
		Color(0.55, 0.55, 0.65),   # Pavement — grey
		Color(0.90, 0.60, 0.20),   # Buildings — orange
		Color(0.70, 0.25, 0.90),   # Services — purple
		Color(0.25, 0.72, 0.35),   # Nature — green
	]

	# Build category → [index] map
	var cat_map : Dictionary = {}
	for cat in categories:
		cat_map[cat] = []

	for i in builder.structures.size():
		var s : Resource = builder.structures[i]
		var fname : String = s.resource_path.get_file()
		if s is BuildingData:
			var bd := s as BuildingData
			if bd.category == "service":
				cat_map["Services"].append(i)
			else:
				cat_map["Buildings"].append(i)
		elif fname.begins_with("road-") or fname.begins_with("zebra-"):
			cat_map["Roads"].append(i)
		elif fname.begins_with("pavement"):
			cat_map["Pavement"].append(i)
		else:
			cat_map["Nature"].append(i)

	# Outer VBox: category tabs on top, item row below
	var outer := VBoxContainer.new()
	outer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_palette_hbox.add_child(outer)

	# Tab bar
	var tab_bar := HBoxContainer.new()
	tab_bar.add_theme_constant_override("separation", 3)
	outer.add_child(tab_bar)

	# Item scroll row
	var item_scroll := ScrollContainer.new()
	item_scroll.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	item_scroll.vertical_scroll_mode  = ScrollContainer.SCROLL_MODE_DISABLED
	item_scroll.custom_minimum_size    = Vector2(0, 52)
	outer.add_child(item_scroll)

	var item_row := HBoxContainer.new()
	item_row.add_theme_constant_override("separation", 3)
	item_scroll.add_child(item_row)

	var active_cat : Array[String] = ["Roads"]   # mutable ref via array

	# Helper: rebuild item_row for a category
	var show_cat := func(cat: String) -> void:
		active_cat[0] = cat
		for ch in item_row.get_children():
			ch.queue_free()
		var current_pop : int = int(ResourceManager.get_resource(ResourceManager.POPULATION))
		for idx : int in cat_map[cat]:
			var s2 : Resource = builder.structures[idx]
			var lbl : String = ""
			var unlock_pop : int = 0
			if s2 is BuildingData:
				var bd2 := s2 as BuildingData
				lbl = bd2.display_name
				unlock_pop = bd2.unlock_population
			if lbl.is_empty():
				lbl = s2.resource_path.get_file().get_basename().replace("_", " ").capitalize() if s2.resource_path != "" else "?"
			var locked : bool = (unlock_pop > 0 and current_pop < unlock_pop)
			var ibtn := Button.new()
			if locked:
				ibtn.text = "🔒 %s\nPop: %d" % [lbl, unlock_pop]
				ibtn.disabled = true
				# Dim the button so it's visually distinct
				var style_lock := StyleBoxFlat.new()
				style_lock.bg_color = Color(0.15, 0.15, 0.15, 0.6)
				style_lock.corner_radius_top_left     = 4
				style_lock.corner_radius_top_right    = 4
				style_lock.corner_radius_bottom_left  = 4
				style_lock.corner_radius_bottom_right = 4
				style_lock.content_margin_left   = 4
				style_lock.content_margin_right  = 4
				style_lock.content_margin_top    = 4
				style_lock.content_margin_bottom = 4
				ibtn.add_theme_stylebox_override("disabled", style_lock)
				ibtn.add_theme_color_override("font_disabled_color", Color(0.5, 0.5, 0.5, 0.8))
			else:
				ibtn.text = "%s\n$%d" % [lbl, s2.price]
			ibtn.custom_minimum_size = Vector2(84, 48)
			ibtn.toggle_mode = false
			if _font: ibtn.add_theme_font_override("font", _font)
			ibtn.add_theme_font_size_override("font_size", 11)
			if not locked:
				var captured_idx : int = idx
				ibtn.pressed.connect(func() -> void:
					var b := get_tree().get_first_node_in_group("builder")
					if b:
						b.index = captured_idx
						b.update_structure()
				)
			item_row.add_child(ibtn)
			_palette_btns.append(ibtn)

	# Build tab buttons
	for ci in categories.size():
		var cat : String   = categories[ci]
		var col : Color    = cat_colors[ci]
		var tbtn := Button.new()
		tbtn.text = cat
		tbtn.custom_minimum_size = Vector2(74, 22)
		if _font: tbtn.add_theme_font_override("font", _font)
		tbtn.add_theme_font_size_override("font_size", 11)
		var style_norm := StyleBoxFlat.new()
		style_norm.bg_color = col.darkened(0.35)
		style_norm.corner_radius_top_left  = 4
		style_norm.corner_radius_top_right = 4
		style_norm.content_margin_left  = 6
		style_norm.content_margin_right = 6
		style_norm.content_margin_top    = 3
		style_norm.content_margin_bottom = 3
		var style_hover := style_norm.duplicate()
		style_hover.bg_color = col
		tbtn.add_theme_stylebox_override("normal", style_norm)
		tbtn.add_theme_stylebox_override("hover",  style_hover)
		tbtn.add_theme_stylebox_override("pressed", style_hover)
		var captured_cat : String = cat
		tbtn.pressed.connect(func() -> void: show_cat.call(captured_cat))
		tab_bar.add_child(tbtn)

	# Show first non-empty category
	for cat in categories:
		if not cat_map[cat].is_empty():
			show_cat.call(cat)
			break

## Refresh the Services tab unlock states when population changes.
func _refresh_palette_locks() -> void:
	if not _palette_built:
		return
	var builder := get_tree().get_first_node_in_group("builder")
	if builder:
		_fill_palette(builder)

func _on_structure_changed(idx: int, display_name: String, price: int) -> void:
	if is_instance_valid(_struct_lbl):
		_struct_lbl.text = "%s  —  $%d" % [display_name, price]

	# Build palette lazily on first signal, then keep in sync
	if not _palette_built:
		var builder := get_tree().get_first_node_in_group("builder")
		if builder:
			_palette_built = true
			_fill_palette(builder)

func _on_goal_updated(goal_name: String, current: int, target: int) -> void:
	if is_instance_valid(_goal_lbl):
		_goal_lbl.text = "🎯 %s: %d / %d" % [goal_name, current, target]

func _on_goal_completed(goal_name: String) -> void:
	if is_instance_valid(_goal_lbl):
		_goal_lbl.text = "🏆 %s reached!" % goal_name

# ── Pause / Escape menu ───────────────────────────────────────────────────────

func _process(delta: float) -> void:
	if _esc_timer > 0.0:
		_esc_timer -= delta
	_minimap_timer += delta
	if _minimap_timer >= 0.5:
		_minimap_timer = 0.0
		_update_minimap()
	_update_clock()
	# Refresh live car data (speed, tile) at ~10 Hz
	if _selected_car != null and is_instance_valid(_car_panel) and _car_panel.visible:
		if fmod(Time.get_ticks_msec() / 1000.0, 0.1) < delta:
			_refresh_car_panel()

func _update_clock() -> void:
	if not is_instance_valid(_lbl_clock):
		return
	if GameManager.is_paused:
		return
	var t     : float = GameManager._day_timer / GameManager.DAY_DURATION_SECONDS
	var hours : int   = int(t * 24.0) % 24
	var mins  : int   = int(fmod(t * 24.0 * 60.0, 60.0))
	# Pick a fitting clock emoji for the current hour.
	var icons : Array[String] = ["🌙","🌙","🌙","🌙","🌙","🌅","🌅","🌤","☀️","☀️","☀️","☀️",
		"☀️","☀️","☀️","☀️","🌤","🌇","🌇","🌆","🌃","🌙","🌙","🌙"]
	var icon  : String = icons[hours]
	_lbl_clock.text = "%s %02d:%02d" % [icon, hours, mins]

func _build_minimap() -> void:
	## Anchored to bottom-right corner, 96×96 px + 8 px padding.
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0.05, 0.05, 0.08, 0.80)
	style.corner_radius_top_left     = 6
	style.corner_radius_top_right    = 6
	style.corner_radius_bottom_left  = 6
	style.corner_radius_bottom_right = 6
	style.content_margin_left   = 4.0
	style.content_margin_right  = 4.0
	style.content_margin_top    = 4.0
	style.content_margin_bottom = 4.0

	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", style)
	panel.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_RIGHT)
	panel.offset_left   = -(MM_PX + 18)
	panel.offset_right  = -8
	panel.offset_top    = -(MM_PX + 18)
	panel.offset_bottom = -8
	_root.add_child(panel)

	_minimap_rect = TextureRect.new()
	_minimap_rect.custom_minimum_size = Vector2(MM_PX, MM_PX)
	_minimap_rect.stretch_mode        = TextureRect.STRETCH_SCALE
	_minimap_rect.expand_mode         = TextureRect.EXPAND_FIT_WIDTH_PROPORTIONAL
	panel.add_child(_minimap_rect)

	_minimap_img = Image.create(MM_PX, MM_PX, false, Image.FORMAT_RGB8)
	_minimap_img.fill(Color(0.15, 0.15, 0.20))
	_minimap_tex = ImageTexture.create_from_image(_minimap_img)
	_minimap_rect.texture = _minimap_tex

func _update_minimap() -> void:
	if not is_instance_valid(_minimap_rect) or _minimap_img == null:
		return

	# Camera world position.
	var cam_pos := Vector3.ZERO
	var builder := get_tree().get_first_node_in_group("builder")
	if builder and builder.get("view_camera") and is_instance_valid(builder.view_camera):
		cam_pos = builder.view_camera.global_position

	var cx : int = int(cam_pos.x)
	var cz : int = int(cam_pos.z)
	var half : int = MM_CELLS / 2

	# Collect placed cell positions for overlay.
	var road_cells     : Dictionary = {}
	var pavement_cells : Dictionary = {}
	var building_cells : Dictionary = {}
	if builder and builder.get("gridmap") and builder.get("structures"):
		var gm : GridMap          = builder.gridmap
		var structs : Array       = builder.structures
		for cell : Vector3i in gm.get_used_cells():
			var key := Vector2i(cell.x, cell.z)
			var item : int = gm.get_cell_item(cell)
			if item < 0 or item >= structs.size():
				continue
			var s : Resource = structs[item]
			var fname : String = s.resource_path.get_file()
			if fname.begins_with("road-") or fname.begins_with("zebra-"):
				road_cells[key] = true
			elif fname.begins_with("pavement"):
				pavement_cells[key] = true
			else:
				building_cells[key] = true

	# Terrain colour lookup.
	var C_PLAINS   := Color(0.32, 0.62, 0.28)   # grass
	var C_HILLS    := Color(0.62, 0.52, 0.32)   # dirt
	var C_HIGH     := Color(0.50, 0.50, 0.58)   # rock
	var C_ROAD     := Color(0.20, 0.20, 0.22)   # road
	var C_PAVE     := Color(0.58, 0.58, 0.62)   # pavement
	var C_BUILDING := Color(0.95, 0.82, 0.25)   # building
	var C_CROSS    := Color(0.95, 0.25, 0.25)   # camera crosshair

	for py in MM_PX:
		for px in MM_PX:
			var wx : int = cx - half + px
			var wz : int = cz - half + py
			var key := Vector2i(wx, wz)

			var col : Color
			if road_cells.has(key):
				col = C_ROAD
			elif pavement_cells.has(key):
				col = C_PAVE
			elif building_cells.has(key):
				col = C_BUILDING
			else:
				var h : int = TerrainMap.get_height(wx, wz)
				match h:
					0: col = C_PLAINS
					1: col = C_HILLS
					_: col = C_HIGH
			_minimap_img.set_pixel(px, py, col)

	# Camera crosshair at the centre pixel.
	var mid : int = MM_PX / 2
	for i in range(-4, 5):
		if i == 0: continue
		if mid + i >= 0 and mid + i < MM_PX:
			_minimap_img.set_pixel(mid + i, mid, C_CROSS)
			_minimap_img.set_pixel(mid, mid + i, C_CROSS)
	_minimap_img.set_pixel(mid, mid, Color.WHITE)

	_minimap_tex.update(_minimap_img)

func _open_pause_menu() -> void:
	GameManager.set_paused(true)
	if not is_instance_valid(_pause_menu):
		_build_pause_menu()
	_pause_menu.visible = true
	_switch_pm_tab("Save Game")

func _close_pause_menu() -> void:
	if is_instance_valid(_pause_menu):
		_pause_menu.visible = false
	GameManager.set_paused(false)

func _build_pause_menu() -> void:
	# ── Full-screen dimmer ────────────────────────────────────────────────────
	_pause_menu = Control.new()
	_pause_menu.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_pause_menu.mouse_filter = Control.MOUSE_FILTER_STOP
	_root.add_child(_pause_menu)

	var dim := ColorRect.new()
	dim.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	dim.color = Color(0.0, 0.0, 0.0, 0.65)
	_pause_menu.add_child(dim)

	# ── Centred panel ─────────────────────────────────────────────────────────
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0.10, 0.10, 0.13, 0.97)
	style.corner_radius_top_left     = 10
	style.corner_radius_top_right    = 10
	style.corner_radius_bottom_left  = 10
	style.corner_radius_bottom_right = 10
	style.content_margin_left   = 24.0
	style.content_margin_right  = 24.0
	style.content_margin_top    = 18.0
	style.content_margin_bottom = 18.0

	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", style)
	panel.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	panel.offset_left   = -250
	panel.offset_right  =  250
	panel.offset_top    = -230
	panel.offset_bottom =  230
	_pause_menu.add_child(panel)

	var outer := VBoxContainer.new()
	outer.add_theme_constant_override("separation", 10)
	panel.add_child(outer)

	# ── Title row ─────────────────────────────────────────────────────────────
	var title_row := HBoxContainer.new()
	outer.add_child(title_row)

	var title := Label.new()
	title.text = "⏸  MENU"
	title.add_theme_color_override("font_color", Color.WHITE)
	title.add_theme_font_size_override("font_size", 22)
	if _font: title.add_theme_font_override("font", _font)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title_row.add_child(title)

	var close_btn := Button.new()
	close_btn.text = "✕"
	close_btn.flat = true
	close_btn.add_theme_color_override("font_color", Color(0.8, 0.8, 0.8))
	close_btn.add_theme_font_size_override("font_size", 18)
	close_btn.pressed.connect(_close_pause_menu)
	title_row.add_child(close_btn)

	# ── Tab bar ───────────────────────────────────────────────────────────────
	var tab_defs : Array[Dictionary] = [
		{"label": "💾  Save",      "id": "Save Game"},
		{"label": "🆕  New Game",  "id": "New Game"},
		{"label": "🔄  Restart",   "id": "Restart"},
		{"label": "⚙️  Settings",  "id": "Settings"},
		{"label": "🚪  Exit",      "id": "Exit"},
	]

	var tab_bar := HBoxContainer.new()
	tab_bar.add_theme_constant_override("separation", 4)
	outer.add_child(tab_bar)

	for td in tab_defs:
		var tbtn := Button.new()
		tbtn.text = td["label"]
		tbtn.custom_minimum_size = Vector2(90, 32)
		if _font: tbtn.add_theme_font_override("font", _font)
		tbtn.add_theme_font_size_override("font_size", 13)
		var captured_id : String = td["id"]
		tbtn.pressed.connect(func() -> void: _switch_pm_tab(captured_id))
		tab_bar.add_child(tbtn)

	# ── Divider ───────────────────────────────────────────────────────────────
	var div := HSeparator.new()
	outer.add_child(div)

	# ── Content area placeholder ───────────────────────────────────────────────
	_pm_content = Control.new()
	_pm_content.custom_minimum_size = Vector2(0, 280)
	_pm_content.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_pm_content.size_flags_vertical   = Control.SIZE_EXPAND_FILL
	outer.add_child(_pm_content)

func _clear_pm_content() -> void:
	for ch in _pm_content.get_children():
		ch.queue_free()

func _pm_vbox() -> VBoxContainer:
	var vb := VBoxContainer.new()
	vb.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	vb.add_theme_constant_override("separation", 14)
	_pm_content.add_child(vb)
	return vb

func _pm_label(txt: String, size: int = 15, col: Color = Color.WHITE) -> Label:
	var l := Label.new()
	l.text = txt
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.add_theme_color_override("font_color", col)
	l.add_theme_font_size_override("font_size", size)
	if _font: l.add_theme_font_override("font", _font)
	return l

func _pm_button(txt: String, col: Color = Color(0.25, 0.55, 0.90)) -> Button:
	var btn := Button.new()
	btn.text = txt
	btn.custom_minimum_size = Vector2(200, 38)
	if _font: btn.add_theme_font_override("font", _font)
	btn.add_theme_font_size_override("font_size", 15)
	var st := StyleBoxFlat.new()
	st.bg_color = col
	st.corner_radius_top_left     = 6
	st.corner_radius_top_right    = 6
	st.corner_radius_bottom_left  = 6
	st.corner_radius_bottom_right = 6
	st.content_margin_left  = 12.0
	st.content_margin_right = 12.0
	st.content_margin_top    = 8.0
	st.content_margin_bottom = 8.0
	btn.add_theme_stylebox_override("normal", st)
	var st_h := st.duplicate()
	st_h.bg_color = col.lightened(0.15)
	btn.add_theme_stylebox_override("hover", st_h)
	return btn

func _switch_pm_tab(tab_id: String) -> void:
	_pm_active = tab_id
	_clear_pm_content()
	match tab_id:
		"Save Game":   _pm_tab_save()
		"New Game":    _pm_tab_new_game()
		"Restart":     _pm_tab_restart()
		"Settings":    _pm_tab_settings()
		"Exit":        _pm_tab_exit()

# ── Tab: Save Game ────────────────────────────────────────────────────────────
func _pm_tab_save() -> void:
	var vb := _pm_vbox()
	vb.add_child(_pm_label("Save your current city progress to disk.", 14, Color(0.8, 0.85, 1.0)))
	var btn := _pm_button("💾  Save Game")
	btn.pressed.connect(func() -> void:
		# Trigger builder save (same as pressing S key)
		var builder := get_tree().get_first_node_in_group("builder")
		if builder: builder.action_save_manual()
		_close_pause_menu()
	)
	vb.add_child(btn)

# ── Tab: New Game ─────────────────────────────────────────────────────────────
func _pm_tab_new_game() -> void:
	var vb := _pm_vbox()
	vb.add_child(_pm_label("Start a brand-new city. All progress will be lost.", 14, Color(1.0, 0.75, 0.3)))
	var btn := _pm_button("🆕  Start New Game", Color(0.75, 0.35, 0.15))
	btn.pressed.connect(func() -> void:
		_do_new_game()
		_close_pause_menu()
	)
	vb.add_child(btn)

# ── Tab: Restart ──────────────────────────────────────────────────────────────
func _pm_tab_restart() -> void:
	var vb := _pm_vbox()
	vb.add_child(_pm_label("Reload the last saved game from disk.", 14, Color(0.8, 0.85, 1.0)))
	var btn := _pm_button("🔄  Load Last Save", Color(0.20, 0.55, 0.35))
	btn.pressed.connect(func() -> void:
		var builder := get_tree().get_first_node_in_group("builder")
		if builder: builder.action_load_manual()
		_close_pause_menu()
	)
	vb.add_child(btn)

# ── Tab: Settings ─────────────────────────────────────────────────────────────
var _sfx_slider  : HSlider
var _spd_btns_pm : Array[Button] = []

func _pm_tab_settings() -> void:
	var vb := _pm_vbox()

	# ── Master volume ──────────────────────────────────────────────────────
	vb.add_child(_pm_label("🔊  Master Volume", 14, Color(0.85, 0.92, 1.0)))
	_sfx_slider = HSlider.new()
	_sfx_slider.min_value  = 0.0
	_sfx_slider.max_value  = 1.0
	_sfx_slider.step       = 0.05
	_sfx_slider.value      = db_to_linear(AudioServer.get_bus_volume_db(0))
	_sfx_slider.custom_minimum_size = Vector2(300, 28)
	_sfx_slider.value_changed.connect(func(v: float) -> void:
		AudioServer.set_bus_volume_db(0, linear_to_db(maxf(v, 0.001)))
	)
	vb.add_child(_sfx_slider)

	# ── Default game speed ────────────────────────────────────────────────
	vb.add_child(_pm_label("⏩  Default Speed", 14, Color(0.85, 0.92, 1.0)))
	var spd_row := HBoxContainer.new()
	spd_row.add_theme_constant_override("separation", 6)
	vb.add_child(spd_row)
	var speed_labels := ["⏸ Pause", "1×", "2×", "4×", "8×"]
	_spd_btns_pm.clear()
	for si in speed_labels.size():
		var sb := Button.new()
		sb.text = speed_labels[si]
		sb.custom_minimum_size = Vector2(60, 30)
		if _font: sb.add_theme_font_override("font", _font)
		sb.add_theme_font_size_override("font_size", 13)
		var captured_si : int = si
		sb.pressed.connect(func() -> void:
			GameManager.set_speed_index(captured_si)
			_highlight_speed_btn()
		)
		spd_row.add_child(sb)
		_spd_btns_pm.append(sb)

	# ── Fullscreen toggle ─────────────────────────────────────────────────
	vb.add_child(_pm_label("🖥️  Display", 14, Color(0.85, 0.92, 1.0)))
	var fs_btn := _pm_button("Toggle Fullscreen", Color(0.30, 0.30, 0.40))
	fs_btn.pressed.connect(func() -> void:
		var mode := DisplayServer.window_get_mode()
		if mode == DisplayServer.WINDOW_MODE_FULLSCREEN or mode == DisplayServer.WINDOW_MODE_EXCLUSIVE_FULLSCREEN:
			DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED)
		else:
			DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
	)
	vb.add_child(fs_btn)

# ── Tab: Exit ─────────────────────────────────────────────────────────────────
func _pm_tab_exit() -> void:
	var vb := _pm_vbox()
	vb.add_child(_pm_label("Exit to desktop?\nUnsaved progress will be lost.", 14, Color(1.0, 0.6, 0.6)))
	var btn := _pm_button("🚪  Quit to Desktop", Color(0.65, 0.15, 0.15))
	btn.pressed.connect(func() -> void: get_tree().quit())
	vb.add_child(btn)

# ── New game / manual save+load helpers ───────────────────────────────────────
func _do_new_game() -> void:
	var builder := get_tree().get_first_node_in_group("builder")
	if not builder:
		return
	builder.gridmap.clear()
	builder.map = DataMap.new() if builder.has_method("_get_fresh_map") else builder.map
	# Reset DataMap manually
	builder.map.structures.clear()
	builder.map.cash = 10000
	builder.update_cash()
	# Clear citizens
	AgentManager._citizens.clear()
	AgentManager._rebuild_roads()
	ResourceManager.set_value(ResourceManager.POPULATION, 0.0)
	ResourceManager.set_value(ResourceManager.FOOD,       500.0)
	ResourceManager.set_value(ResourceManager.WOOD,       200.0)
	ResourceManager.set_value(ResourceManager.HAPPINESS,  100.0)
	GameManager.day = 1
	GameManager._day_timer = 0.0
	GameManager._goals_done.clear()
	TerrainMap.generate()   # fresh procedural terrain for the new city
	EventBus.notify("🆕 New city started!", Color.CYAN)
