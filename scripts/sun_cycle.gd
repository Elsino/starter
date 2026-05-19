## sun_cycle.gd
## Attached to the [Sun] DirectionalLight3D in main.tscn.
##
## Features:
##   • 24-hour sun arc  — rises east, peaks noon, sets west
##   • Real Moon light  — spawned as a sibling; rises when sun sets, cool blue-white
##   • City night glow  — warm OmniLight3D that fades in at dusk (glow FX already on in env)
##   • Sky colour shift — ProceduralSkyMaterial transitions day→golden hour→night→dawn
##   • Ambient          — raised minimum so night is dark-but-visible, never black
extends DirectionalLight3D

# ── Day fractions ─────────────────────────────────────────────────────────────
const SUNRISE : float = 0.22   ## ≈ 05:17
const SUNSET  : float = 0.78   ## ≈ 18:43

# ── Sun colours ───────────────────────────────────────────────────────────────
const COL_MOON_SUN := Color(0.65, 0.75, 1.00)   # moonlight stand-in for the "sun" light at night
const COL_HORIZON  := Color(1.00, 0.38, 0.08)   # deep orange at the horizon (dawn/dusk)
const COL_MORNING  := Color(1.00, 0.78, 0.45)   # warm golden morning
const COL_MIDDAY   := Color(1.00, 0.97, 0.88)   # bright near-white noon
const COL_EVENING  := Color(1.00, 0.60, 0.18)   # amber late afternoon
const COL_DUSK     := Color(0.85, 0.22, 0.04)   # crimson dusk

const ENERGY_NIGHT : float = 0.18   ## residual moonlight from sun node (low-angle fill)
const ENERGY_PEAK  : float = 1.60   ## solar noon

# ── Moon ──────────────────────────────────────────────────────────────────────
const MOON_COL    := Color(0.72, 0.82, 1.00)   # cool blue-white moonlight
const MOON_PEAK   : float = 0.35               # max moon energy (midnight)

# ── City night glow ───────────────────────────────────────────────────────────
# A warm OmniLight3D above the city centre — lit by street lamps & window light.
# Glow post-processing is already on in main-environment.tres so it blooms nicely.
const CITY_COL      := Color(1.00, 0.68, 0.22)   # sodium-lamp warm orange
const CITY_ENERGY   : float = 0.70               # peak energy at midnight
const CITY_RANGE    : float = 55.0               # radius in game units

# ── Ambient ───────────────────────────────────────────────────────────────────
const AMB_DAY   := Color(0.50, 0.62, 0.80)   # bright sky-blue ambient at noon
const AMB_NIGHT := Color(0.18, 0.20, 0.35)   # dark but VISIBLE blue-grey at midnight
const AMB_E_DAY   : float = 1.00
const AMB_E_NIGHT : float = 0.55             # never goes fully black

# ── Sky (ProceduralSkyMaterial) ───────────────────────────────────────────────
const SKY_TOP_DAY     := Color(0.09, 0.25, 0.62)   # deep blue zenith
const SKY_TOP_NIGHT   := Color(0.01, 0.02, 0.07)   # near-black star sky
const SKY_HOR_DAY     := Color(0.52, 0.68, 0.85)   # hazy horizon blue
const SKY_HOR_GOLDEN  := Color(0.90, 0.35, 0.05)   # orange golden-hour horizon
const SKY_HOR_NIGHT   := Color(0.04, 0.06, 0.14)   # deep dark-blue night horizon

# ── Runtime nodes ─────────────────────────────────────────────────────────────
var _moon       : DirectionalLight3D = null
var _city_glow  : OmniLight3D        = null
var _cam_env    : Environment        = null
var _sky_mat    : ProceduralSkyMaterial = null

func _ready() -> void:
	# Wait one frame so the full scene tree is available before we touch it.
	await get_tree().process_frame

	var parent : Node = get_parent()

	# ── Moon DirectionalLight3D ───────────────────────────────────────────────
	_moon = DirectionalLight3D.new()
	_moon.name           = "Moon"
	_moon.shadow_enabled = false
	_moon.light_color    = MOON_COL
	_moon.light_energy   = 0.0
	parent.add_child(_moon)

	# ── City night-glow OmniLight3D ──────────────────────────────────────────
	_city_glow = OmniLight3D.new()
	_city_glow.name              = "CityNightGlow"
	_city_glow.position          = Vector3(0.0, 5.0, 0.0)
	_city_glow.light_color       = CITY_COL
	_city_glow.light_energy      = 0.0
	_city_glow.omni_range        = CITY_RANGE
	_city_glow.omni_attenuation  = 0.6
	parent.add_child(_city_glow)

	# ── Camera environment (ambient + sky) ────────────────────────────────────
	var root := get_tree().get_root()
	for child in root.get_children():
		if child.has_node("View/Camera"):
			var cam := child.get_node("View/Camera") as Camera3D
			if cam != null and cam.environment != null:
				_cam_env = cam.environment
				if _cam_env.sky != null and _cam_env.sky.sky_material is ProceduralSkyMaterial:
					_sky_mat = _cam_env.sky.sky_material as ProceduralSkyMaterial
			break

# ── Per-frame update ──────────────────────────────────────────────────────────
func _process(_delta: float) -> void:
	if GameManager.is_paused:
		return
	var t : float = GameManager._day_timer / GameManager.DAY_DURATION_SECONDS
	_update_sun(t)

func _update_sun(t: float) -> void:

	# ── Sun elevation & azimuth ──────────────────────────────────────────────
	# cos(t·2π): +1 at midnight → rotation +90° (light UP = sun below horizon)
	#            −1 at noon    → rotation −90° (light DOWN = sun overhead)
	var elev_x : float = cos(t * TAU) * 90.0
	# Linear east (−80°) → south (0°) → west (+80°) sweep across the daytime
	var az_y   : float = clampf((t - 0.5) * 240.0, -80.0, 80.0)
	rotation_degrees = Vector3(elev_x, az_y, 0.0)

	# ── Sine arc: 0 at sunrise/sunset, 1 at noon ────────────────────────────
	var above : bool  = t > SUNRISE and t < SUNSET
	var arc   : float = sin((t - SUNRISE) / (SUNSET - SUNRISE) * PI) if above else 0.0

	# ── Sun energy ──────────────────────────────────────────────────────────
	light_energy = lerp(ENERGY_NIGHT, ENERGY_PEAK, arc)

	# ── Sun colour ───────────────────────────────────────────────────────────
	var col : Color
	if not above:
		col = COL_MOON_SUN                                        # night fill
	elif arc < 0.18:
		col = COL_HORIZON.lerp(COL_MORNING,  arc / 0.18)         # dawn
	elif arc < 0.35:
		col = COL_MORNING.lerp(COL_MIDDAY,  (arc - 0.18) / 0.17) # morning
	elif arc < 0.65:
		col = COL_MIDDAY                                          # midday plateau
	elif arc < 0.82:
		col = COL_MIDDAY.lerp(COL_EVENING,  (arc - 0.65) / 0.17) # afternoon
	else:
		col = COL_EVENING.lerp(COL_DUSK,    (arc - 0.82) / 0.18) # dusk
	light_color = col

	# ── Shadow ───────────────────────────────────────────────────────────────
	shadow_opacity = clampf(arc * 0.75, 0.0, 0.75)

	# ── Moon (opposite phase to sun) ─────────────────────────────────────────
	if is_instance_valid(_moon):
		var mt    : float = fmod(t + 0.5, 1.0)
		var m_abv : bool  = mt > SUNRISE and mt < SUNSET
		var m_arc : float = sin((mt - SUNRISE) / (SUNSET - SUNRISE) * PI) if m_abv else 0.0
		_moon.rotation_degrees = Vector3(
			cos(mt * TAU) * 90.0,
			clampf((mt - 0.5) * 240.0, -80.0, 80.0),
			0.0)
		# Moon fades in as sun fades out — they never overlap (opposite phases).
		_moon.light_energy = m_arc * MOON_PEAK * (1.0 - arc)

	# ── City night glow ───────────────────────────────────────────────────────
	# Fades in smoothly after sunset, peaks around midnight, fades before dawn.
	if is_instance_valid(_city_glow):
		_city_glow.light_energy = (1.0 - arc) * CITY_ENERGY

	# ── Ambient light ─────────────────────────────────────────────────────────
	if _cam_env != null:
		_cam_env.ambient_light_color  = AMB_NIGHT.lerp(AMB_DAY, arc)
		_cam_env.ambient_light_energy = lerp(AMB_E_NIGHT, AMB_E_DAY, arc)

	# ── Procedural sky colours ────────────────────────────────────────────────
	if _sky_mat != null:
		# Zenith: deep blue day ↔ near-black night
		_sky_mat.sky_top_color = SKY_TOP_NIGHT.lerp(SKY_TOP_DAY, arc)

		# Horizon: dark night → orange golden hour → hazy blue day → orange golden hour → dark night
		var hor : Color
		if not above:
			hor = SKY_HOR_NIGHT
		elif arc < 0.20:                                             # dawn: orange → blue
			hor = SKY_HOR_GOLDEN.lerp(SKY_HOR_DAY,  arc / 0.20)
		elif arc < 0.78:                                             # midday blue
			hor = SKY_HOR_DAY
		else:                                                        # dusk: blue → orange
			hor = SKY_HOR_DAY.lerp(SKY_HOR_GOLDEN, (arc - 0.78) / 0.22)
		_sky_mat.sky_horizon_color = hor
