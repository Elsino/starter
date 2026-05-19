## DebugOverlay.gd — Autoload CanvasLayer
##
## Press F9 anywhere in the game to toggle the traffic debug panel.
## Press F12 to capture a screenshot (saved to the OS Pictures folder).
##
## Panel shows:
##   • Live car count and road tile count
##   • Number of loaded car models
##   • Buttons: spawn 1, spawn 5, clear all cars
##
## Sits on CanvasLayer layer=15 (above everything else).
extends CanvasLayer

var _panel    : PanelContainer = null
var _lbl_info : Label          = null
var _visible  : bool           = false

## Screenshot counter — incremented each capture so names are always unique.
var _screenshot_index : int = 1
## Brief notification label shown after a capture (fades out automatically).
var _shot_lbl : Label = null

func _ready() -> void:
	layer = 15
	_build_panel()
	_panel.visible = false
	_build_screenshot_label()
	# Find the next free index so new screenshots never overwrite old ones.
	var pics := OS.get_system_dir(OS.SYSTEM_DIR_PICTURES)
	while FileAccess.file_exists("%s/screenshot_%03d.png" % [pics, _screenshot_index]):
		_screenshot_index += 1

func _input(event: InputEvent) -> void:
	if not event is InputEventKey:
		return
	var ke := event as InputEventKey
	if not ke.pressed or ke.echo:
		return

	## F9 — toggle debug panel.
	if ke.physical_keycode == KEY_F9:
		_visible = not _visible
		_panel.visible = _visible
		get_viewport().set_input_as_handled()

	## F12 — capture screenshot.
	if ke.physical_keycode == KEY_F12:
		_capture_screenshot()
		get_viewport().set_input_as_handled()

func _process(_delta: float) -> void:
	if not _visible or not is_instance_valid(_lbl_info):
		return
	var models : int = TrafficManager.get_model_count()
	var model_txt : String = "%d GLB" % models if models > 0 else "box fallback"
	var stopped : int = TrafficManager.get_stopped_count()
	_lbl_info.text = (
		"Cars:  %d / %d\n" % [TrafficManager.get_car_count(), TrafficManager.MAX_CARS] +
		"Stopped: %d\n" % stopped +
		"Roads: %d tiles\n" % TrafficManager.get_road_count() +
		"Models: %s" % model_txt
	)

# ── Panel builder ─────────────────────────────────────────────────────────────
func _build_panel() -> void:
	var style := StyleBoxFlat.new()
	style.bg_color               = Color(0.05, 0.05, 0.10, 0.90)
	style.corner_radius_top_left     = 8
	style.corner_radius_top_right    = 8
	style.corner_radius_bottom_left  = 8
	style.corner_radius_bottom_right = 8
	style.content_margin_left   = 14.0
	style.content_margin_right  = 14.0
	style.content_margin_top    = 10.0
	style.content_margin_bottom = 10.0

	_panel = PanelContainer.new()
	_panel.add_theme_stylebox_override("panel", style)

	## Anchor to centre-left, sized to fit all buttons.
	_panel.set_anchors_and_offsets_preset(Control.PRESET_CENTER_LEFT)
	_panel.offset_left   = 10
	_panel.offset_right  = 290
	_panel.offset_top    = -200
	_panel.offset_bottom =  200
	add_child(_panel)

	var vbox := VBoxContainer.new()
	vbox.add_theme_constant_override("separation", 8)
	_panel.add_child(vbox)

	# ── Title ─────────────────────────────────────────────────────────────────
	var title := Label.new()
	title.text = "🚗  Traffic Debug  [F9]"
	title.add_theme_color_override("font_color", Color(1.0, 0.85, 0.2))
	title.add_theme_font_size_override("font_size", 15)
	vbox.add_child(title)

	var sep := HSeparator.new()
	vbox.add_child(sep)

	# ── Stats label ───────────────────────────────────────────────────────────
	_lbl_info = Label.new()
	_lbl_info.text = "Cars: 0\nRoads: 0 tiles\nModels: —"
	_lbl_info.add_theme_color_override("font_color", Color(0.85, 0.90, 1.0))
	_lbl_info.add_theme_font_size_override("font_size", 13)
	vbox.add_child(_lbl_info)

	var sep2 := HSeparator.new()
	vbox.add_child(sep2)

	# ── Action buttons ────────────────────────────────────────────────────────
	_add_btn(vbox, "+ Spawn 1 car",
		Color(0.18, 0.60, 0.28),
		func() -> void: TrafficManager.spawn_car_debug())

	_add_btn(vbox, "+ Spawn 5 cars",
		Color(0.15, 0.48, 0.22),
		func() -> void:
			for _i in 5:
				TrafficManager.spawn_car_debug())

	_add_btn(vbox, "🗑  Clear all cars",
		Color(0.62, 0.18, 0.18),
		func() -> void: TrafficManager.clear_all_cars())

	# ── Visual FX ────────────────────────────────────────────────────────────
	var sep3 := HSeparator.new()
	vbox.add_child(sep3)

	var vfx_title := Label.new()
	vfx_title.text = "❄  Visual FX"
	vfx_title.add_theme_color_override("font_color", Color(0.6, 0.85, 1.0))
	vfx_title.add_theme_font_size_override("font_size", 14)
	vbox.add_child(vfx_title)

	var _snow_btn := Button.new()
	_snow_btn.text = "❄ Roof Snow: Flat caps"
	_snow_btn.custom_minimum_size = Vector2(250, 32)
	_snow_btn.add_theme_font_size_override("font_size", 13)
	var _snow_st := StyleBoxFlat.new()
	_snow_st.bg_color = Color(0.20, 0.38, 0.60)
	_snow_st.corner_radius_top_left = 5; _snow_st.corner_radius_top_right = 5
	_snow_st.corner_radius_bottom_left = 5; _snow_st.corner_radius_bottom_right = 5
	_snow_st.content_margin_left = 10; _snow_st.content_margin_right = 10
	_snow_st.content_margin_top = 6; _snow_st.content_margin_bottom = 6
	_snow_btn.add_theme_stylebox_override("normal", _snow_st)
	var _snow_st_h := _snow_st.duplicate() as StyleBoxFlat
	_snow_st_h.bg_color = Color(0.28, 0.50, 0.80)
	_snow_btn.add_theme_stylebox_override("hover", _snow_st_h)
	_snow_btn.pressed.connect(func() -> void:
		var lbl : String = WeatherManager.cycle_roof_snow_mode()
		_snow_btn.text = "❄ Roof Snow: " + lbl)
	vbox.add_child(_snow_btn)

	var _season_btn := Button.new()
	_season_btn.text = "🌸 Force Next Season"
	_season_btn.custom_minimum_size = Vector2(250, 32)
	_season_btn.add_theme_font_size_override("font_size", 13)
	var _ssn_st := StyleBoxFlat.new()
	_ssn_st.bg_color = Color(0.28, 0.22, 0.52)
	_ssn_st.corner_radius_top_left = 5; _ssn_st.corner_radius_top_right = 5
	_ssn_st.corner_radius_bottom_left = 5; _ssn_st.corner_radius_bottom_right = 5
	_ssn_st.content_margin_left = 10; _ssn_st.content_margin_right = 10
	_ssn_st.content_margin_top = 6; _ssn_st.content_margin_bottom = 6
	_season_btn.add_theme_stylebox_override("normal", _ssn_st)
	var _ssn_st_h := _ssn_st.duplicate() as StyleBoxFlat
	_ssn_st_h.bg_color = Color(0.40, 0.32, 0.70)
	_season_btn.add_theme_stylebox_override("hover", _ssn_st_h)
	_season_btn.pressed.connect(func() -> void:
		var next : int = (GameManager.season + 1) % 4
		var names := ["Spring", "Summer", "Autumn", "Winter"]
		var icons := ["🌸", "☀️", "🍂", "❄️"]
		GameManager.season = next
		EventBus.season_changed.emit(names[next], next)
		_season_btn.text = icons[next] + " Now: " + names[next])
	vbox.add_child(_season_btn)

func _add_btn(parent: VBoxContainer, txt: String, col: Color, cb: Callable) -> void:
	var btn := Button.new()
	btn.text = txt
	btn.custom_minimum_size = Vector2(250, 32)
	btn.add_theme_font_size_override("font_size", 13)

	var st := StyleBoxFlat.new()
	st.bg_color = col
	st.corner_radius_top_left     = 5
	st.corner_radius_top_right    = 5
	st.corner_radius_bottom_left  = 5
	st.corner_radius_bottom_right = 5
	st.content_margin_left   = 10.0
	st.content_margin_right  = 10.0
	st.content_margin_top    = 6.0
	st.content_margin_bottom = 6.0
	btn.add_theme_stylebox_override("normal", st)

	var st_h := st.duplicate() as StyleBoxFlat
	st_h.bg_color = col.lightened(0.18)
	btn.add_theme_stylebox_override("hover", st_h)

	btn.pressed.connect(cb)
	parent.add_child(btn)

# ── Screenshot system ─────────────────────────────────────────────────────────

## Tiny floating label that shows the saved path after F12, then fades out.
func _build_screenshot_label() -> void:
	_shot_lbl = Label.new()
	_shot_lbl.visible = false
	_shot_lbl.add_theme_font_size_override("font_size", 14)
	_shot_lbl.add_theme_color_override("font_color", Color(0.9, 1.0, 0.6))
	# Anchor to top-centre of screen
	_shot_lbl.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	_shot_lbl.offset_top    = 12
	_shot_lbl.offset_bottom = 40
	_shot_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	add_child(_shot_lbl)

## Capture the current viewport and save it to the OS Pictures folder.
## File names are screenshot_001.png, screenshot_002.png … never overwritten.
func _capture_screenshot() -> void:
	# Defer by one frame so the F12 key-flash is not baked into the image.
	await get_tree().process_frame
	var img  : Image  = get_viewport().get_texture().get_image()
	var pics : String = OS.get_system_dir(OS.SYSTEM_DIR_PICTURES)
	var path : String = "%s/screenshot_%03d.png" % [pics, _screenshot_index]
	var err  : int    = img.save_png(path)
	if err == OK:
		_screenshot_index += 1
		_show_shot_notification("📷 Saved: " + path.get_file())
		print("[Screenshot] ", path)
	else:
		_show_shot_notification("⚠ Screenshot failed (err %d)" % err)

## Flash a brief notification at the top of the screen then hide it after 2.5 s.
func _show_shot_notification(msg: String) -> void:
	if not is_instance_valid(_shot_lbl):
		return
	_shot_lbl.text    = msg
	_shot_lbl.visible = true
	_shot_lbl.modulate = Color.WHITE
	# Fade out after 2 seconds
	var tween := create_tween()
	tween.tween_interval(2.0)
	tween.tween_property(_shot_lbl, "modulate", Color(1, 1, 1, 0), 0.5)
	tween.tween_callback(func() -> void: _shot_lbl.visible = false)
