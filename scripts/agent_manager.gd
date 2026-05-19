## AgentManager.gd — Autoload singleton
##
## 1:1 population parity: _citizens.size() == ResourceManager.POPULATION at all times.
## First arrivals are always adults (migrants). Children only come from a male+female
## adult pair sharing the same home cell. Children stay hidden until age 13.
## Clicking a citizen shows a green ring (current position) and orange ring (goal).
extends Node

# ── Schedule states ───────────────────────────────────────────────────────────
enum CitizenState { SLEEPING, COMMUTING_WORK, WORKING, COMMUTING_HOME, LEISURE, WANDERING }

const STATE_NAMES : Array = [
	"Sleeping", "Commuting to work", "Working",
	"Going home", "Leisure", "Wandering",
]

# ── Constants ─────────────────────────────────────────────────────────────────
const NO_WORKPLACE   : Vector3i = Vector3i(-9999, 0, -9999)  # sentinel — no real job assigned
const SPEED          : float = 0.16  ## cells/sec; real walking pace (1.4 m/s ÷ 9 m/unit)
const CITIZEN_Y      : float = 0.0   ## feet exactly on terrain (human mesh origin = feet)
const SPAWN_INTERVAL : float = 3.0
const DAYS_PER_YEAR  : int   = 30    # 30 in-game days = 1 year
const BIRTH_CHANCE   : float = 0.08  # 8% per eligible couple per day

# ── Thought bubbles ───────────────────────────────────────────────────────────
const THOUGHT_INTERVAL : float = 3.5   ## game-seconds between emoji changes

## Short-phrase pools — shown in the thought bubble when a citizen is selected.
## Chosen based on critical needs first, then state/personality.
const _PHR_HUNGRY  := ["Getting hungry...", "Could really eat something", "Stomach's growling", "Need food soon"]
const _PHR_TIRED   := ["Feeling tired...", "Running low on energy", "So sleepy...", "Need some rest"]
const _PHR_BORED   := ["Nothing to do...", "Feeling a bit bored", "Could use some fun", "Restless today"]
const _PHR_LONELY  := ["Feeling lonely...", "Could use some company", "Where is everyone?", "Missing people"]
const _PHR_LEISURE := ["Enjoying the day", "Out for a stroll", "Window shopping", "Just relaxing", "A bit of fresh air", "Exploring the city", "Taking it easy", "Free time at last!"]
const _PHR_WANDER  := ["Just wandering...", "No plans today", "Going nowhere fast", "Lost in thought", "Exploring around", "Taking things slow"]

# ── Social detection ──────────────────────────────────────────────────────────
const SEPARATION_RADIUS   : float = 0.18  ## push apart when closer than this (scaled to citizen size 0.11)
const SEPARATION_STRENGTH : float = 0.008 ## gentle push — visual only, fades via push_offset decay
const GREET_RADIUS        : float = 1.5   ## range at which acquaintances are counted as meeting
const GREET_COOLDOWN_TIME : float = 45.0  ## game-secs before the same pair counts as meeting again
const FRIEND_THRESHOLD    : int   = 4     ## encounters needed to become friends

# Time-of-day thresholds (0.0–1.0 within one day)
const T_WAKE       : float = 0.25
const T_WORK_START : float = 0.35
const T_WORK_END   : float = 0.70
const T_HOME       : float = 0.85
const T_SLEEP      : float = 0.93

# ── Data tables ───────────────────────────────────────────────────────────────
const PALETTE : Array[Color] = [
	Color(0.90, 0.20, 0.20), Color(0.20, 0.45, 0.90), Color(0.20, 0.80, 0.30),
	Color(0.95, 0.80, 0.10), Color(0.95, 0.50, 0.10), Color(0.65, 0.20, 0.90),
	Color(0.10, 0.80, 0.80), Color(0.95, 0.40, 0.65), Color(0.55, 0.35, 0.15),
	Color(0.90, 0.90, 0.90),
]
const FIRST_NAMES : Array[String] = [
	"Alice","Bob","Carlos","Diana","Ethan","Fatima","George","Hannah",
	"Ivan","Julia","Kevin","Laura","Marco","Nina","Oscar","Paula",
	"Quinn","Rosa","Samuel","Tina","Umar","Vera","Wade","Xena","Yara","Zack",
]
const LAST_NAMES : Array[String] = [
	"Smith","Johnson","Williams","Brown","Jones","Garcia","Miller",
	"Davis","Wilson","Moore","Taylor","Anderson","Thomas","Jackson","White",
]
const PERSONALITY_TRAITS : Array[String] = [
	"Hardworking","Lazy","Social","Introverted","Night Owl",
	"Early Riser","Eco Friendly","Car Enthusiast","Shopaholic","Budget Focused",
]
const JOB_TYPES : Array[String] = [
	"Office Worker","Retail Worker","Factory Worker","Teacher",
	"Doctor","Driver","Engineer","Cleaner","Restaurant Staff","Unemployed",
]
const WEALTH_CLASSES : Array[String] = [
	"Poor","Working Class","Middle Class","Wealthy",
]
const DIRS : Array[Vector3i] = [
	Vector3i(1,0,0), Vector3i(-1,0,0), Vector3i(0,0,1), Vector3i(0,0,-1),
]

# ── Citizen class ─────────────────────────────────────────────────────────────
class Citizen:
	var node        : Node3D    # always valid; .visible drives whether they show
	var full_name   : String
	var age         : float     # float; display as int(age)
	var gender      : String    # "Male" / "Female"
	var personality : String
	var job         : String
	var wealth      : String

	var home_cell   : Vector3i
	var work_cell   : Vector3i
	var dest_cell   : Vector3i
	var from_pos    : Vector3
	var to_pos      : Vector3
	var progress    : float = 1.0
	var state       : int   = CitizenState.WANDERING
	var lane_offset     : float = 0.0   ## fixed lateral shift within the pavement tile (±0.28)
	var heading_to_sleep : bool = false  ## walking home before disappearing for the night

	## Cached goals — computed once per journey so citizens approach from the correct
	## side of a building and don't re-randomise their destination every step.
	var work_road    : Vector3i = Vector3i(-9999, 0, -9999)  ## best road tile to approach workplace
	var home_road    : Vector3i = Vector3i(-9999, 0, -9999)  ## best road tile to approach home
	var leisure_dest : Vector3i = Vector3i(-9999, 0, -9999)  ## current leisure destination

	## Social / relationship data
	var citizen_id      : int        = -1   ## unique ID assigned at spawn; stable across save/load
	var relationships   : Dictionary = {}   ## other_id (int) → "partner"/"friend"/"coworker"/"neighbor"
	var proximity_ticks : Dictionary = {}   ## other_id → how many times they've been near each other
	var greet_cooldowns : Dictionary = {}   ## other_id → game-secs remaining before can meet again
	var push_offset     : Vector3    = Vector3.ZERO  ## visual-only separation push; decays to zero

	## Thought bubble — emoji popup shown above LEISURE / WANDERING citizens.
	var thought_bubble : Node3D = null   ## parented to the citizen's wrapper node
	var thought_timer  : float  = 0.0   ## running clock: drives bob + interval emoji swap

	## Walk animation — driven by AnimationPlayer (Mixamo baked GLB) when available,
	## or by the legacy procedural Skeleton3D pose code as a fallback.
	var anim_player : AnimationPlayer = null   # set in _attach_walk_rig; nil = use fallback
	var skel        : Skeleton3D = null
	var walk_phase  : float = 0.0
	var bi_lul : int = -1   # L.UpperLeg
	var bi_lll : int = -1   # L.LowerLeg
	var bi_lf  : int = -1   # L.Foot
	var bi_rul : int = -1   # R.UpperLeg
	var bi_rll : int = -1   # R.LowerLeg
	var bi_rf  : int = -1   # R.Foot
	var bi_lua : int = -1   # L.UpperArm
	var bi_rua : int = -1   # R.UpperArm

	var need_energy : float = 1.0
	var need_hunger : float = 0.8
	var need_fun    : float = 0.7
	var need_social : float = 0.8
	var health      : float = 90.0   ## 0–100; reaches 0 → citizen dies

	func life_stage() -> String:
		var a := int(age)
		if a < 3:    return "Baby"
		elif a < 13: return "Child"
		elif a < 18: return "Teen"
		elif a < 30: return "Young Adult"
		elif a < 65: return "Adult"
		else:        return "Senior"

# ── Runtime ───────────────────────────────────────────────────────────────────
var _citizens    : Array      = []   # Array[Citizen] — size == population
var _road_set    : Dictionary = {}
var _road_list   : Array      = []
var _work_cells  : Array      = []
var _birth_queue : Array      = []   # Array of [Citizen, Citizen] (father, mother)
var _builder     : Node       = null
var _citizen_scene : PackedScene = null  ## low-poly human GLB with walk animation

var _spawn_timer     : float = 0.0
var _next_citizen_id : int   = 0    ## auto-increment; never reused

# Journey marker state
var _selected_citizen : Citizen = null
var _marker_start     : Node3D  = null
var _marker_goal      : Node3D  = null

# ── Lifecycle ─────────────────────────────────────────────────────────────────
func _ready() -> void:
	# Load the Y Bot GLB (converted from Mixamo DAE for correct Godot 4 skinning).
	# Fallback chain: human.glb -> human.dae -> citizen.glb -> capsule.
	if ResourceLoader.exists("res://models/human.glb"):
		_citizen_scene = load("res://models/human.glb")
	elif ResourceLoader.exists("res://models/human.dae"):
		_citizen_scene = load("res://models/human.dae")
	elif ResourceLoader.exists("res://models/citizen.glb"):
		_citizen_scene = load("res://models/citizen.glb")

	EventBus.building_placed.connect(_on_map_changed)
	EventBus.building_demolished.connect(_on_map_changed)
	EventBus.day_passed.connect(_on_day_passed)
	EventBus.citizen_selected.connect(_on_citizen_selected_markers)
	EventBus.citizen_deselected.connect(_on_citizen_deselected_markers)
	EventBus.build_mode_changed.connect(func(_b: bool) -> void: _on_citizen_deselected_markers())

func _process(delta: float) -> void:
	if _builder == null:
		_builder = get_tree().get_first_node_in_group("builder")
		if _builder != null:
			_rebuild_roads()
		return

	if _road_list.is_empty():
		return

	# Scale all time-sensitive logic by game speed (0 when paused, 2× or 4× when fast)
	var gspeed : float = 0.0 if GameManager.is_paused else GameManager.get_speed()
	var gd     : float = delta * gspeed   # game-time delta

	_spawn_timer += gd
	if _spawn_timer >= SPAWN_INTERVAL:
		_spawn_timer = 0.0
		_sync_count()

	# Update schedule states every frame (just float comparisons — negligible cost)
	_update_all_states()

	# Move citizens at game speed
	for c : Citizen in _citizens:
		if not c.node.visible:
			continue  # sleeping or child — skip movement entirely

		if c.progress >= 1.0:
			_next_cell(c)
		c.progress = minf(c.progress + gd * SPEED, 1.0)
		# Decay the visual separation push back to zero so citizens drift smoothly
		# back onto their path without snapping.
		c.push_offset = c.push_offset.lerp(Vector3.ZERO, minf(1.0, delta * 6.0))
		c.node.position = c.from_pos.lerp(c.to_pos, c.progress) + c.push_offset
		# Rotate to face movement direction (character +Z = forward in Godot after GLB import).
		var move_dir := c.to_pos - c.from_pos
		move_dir.y = 0.0
		if move_dir.length_squared() > 0.0001:
			c.node.rotation.y = atan2(move_dir.x, move_dir.z)
		# Drive walk animation: prefer baked AnimationPlayer, fall back to procedural.
		if c.anim_player != null:
			# 1.0 = real walk animation rate, matched to SPEED 0.16 (1.4 m/s real pace).
			c.anim_player.speed_scale = 1.0 * gspeed
		else:
			_update_walk_pose(c, delta, gspeed)

	# Thought bubbles — separate pass so greet-paused citizens still animate their bubble.
	for c : Citizen in _citizens:
		_update_thought_bubble(c, gd)

	# Social layer: separation forces + greeting between acquaintances.
	_process_social(gd)

	# Update journey markers to follow selected citizen
	if _selected_citizen != null:
		_update_markers()

# ── Population sync ───────────────────────────────────────────────────────────
func _sync_count() -> void:
	var target : int = int(ResourceManager.get_resource(ResourceManager.POPULATION))
	while _citizens.size() < target:
		_spawn()
	while _citizens.size() > target:
		_remove_last()

func _remove_last() -> void:
	if _citizens.is_empty():
		return
	var c : Citizen = _citizens.pop_back()
	if c == _selected_citizen:
		_selected_citizen = null
		_remove_markers()
		EventBus.citizen_deselected.emit()
	if is_instance_valid(c.node):
		c.node.queue_free()

# ── Spawn: adult migrant or queued baby ───────────────────────────────────────
func _spawn() -> void:
	if not _birth_queue.is_empty():
		_spawn_baby(_birth_queue.pop_front())
	else:
		_spawn_adult()

func _spawn_adult() -> void:
	if _road_list.is_empty():
		return

	var c := Citizen.new()
	c.full_name   = FIRST_NAMES[randi() % FIRST_NAMES.size()] + " " + LAST_NAMES[randi() % LAST_NAMES.size()]
	c.age         = randf_range(18.0, 35.0)   # migrants are always adults
	c.gender      = "Male" if randf() < 0.5 else "Female"
	c.personality = PERSONALITY_TRAITS[randi() % PERSONALITY_TRAITS.size()]
	c.job         = "Unemployed"   # resolved below after work cell assignment
	c.wealth      = WEALTH_CLASSES[randi() % WEALTH_CLASSES.size()]
	c.need_energy = randf_range(0.6, 1.0)
	c.need_hunger = randf_range(0.5, 1.0)
	c.need_fun    = randf_range(0.4, 0.9)
	c.need_social = randf_range(0.5, 1.0)
	c.health      = randf_range(70.0, 100.0)

	# Assign home first, then spawn at the road tile in front of that home —
	# so citizens never appear on the wrong side of the street or far from buildings.
	c.home_cell = _pick_home_cell(_road_list[randi() % _road_list.size()])
	var cell  : Vector3i = _nearest_road_to(c.home_cell)
	var start : Vector3  = Vector3(cell.x, _cy(cell.x, cell.z), cell.z)

	c.work_cell   = _pick_work_cell()
	if c.work_cell == NO_WORKPLACE:
		c.job = "Unemployed"
	else:
		c.job = _education_weighted_job()
	c.dest_cell   = cell
	c.from_pos    = start
	c.to_pos      = start
	c.progress    = 1.0

	c.lane_offset  = randf_range(-0.28, 0.28)
	c.citizen_id   = _next_citizen_id
	_next_citizen_id += 1
	var col_a : Color = PALETTE[randi() % PALETTE.size()]
	c.node = _make_citizen_node(col_a)
	c.node.position = start
	c.node.visible  = true
	add_child(c.node)
	# Thought bubble — parented to the citizen so it moves with them automatically.
	c.thought_bubble = _make_thought_bubble(col_a)
	c.thought_timer  = randf() * THOUGHT_INTERVAL   # stagger so citizens don't all swap at once
	c.node.add_child(c.thought_bubble)
	_attach_walk_rig(c)
	_auto_relationships(c)

	_update_state(c, _time_of_day())
	_citizens.append(c)

func _spawn_baby(parents: Array) -> void:
	var father : Citizen = parents[0]
	var mother : Citizen = parents[1]

	# Baby inherits father's surname
	var last  : String   = father.full_name.get_slice(" ", 1)
	var home  : Vector3i = mother.home_cell
	var cell  : Vector3i = _nearest_road_to(home)
	var pos   : Vector3  = Vector3(cell.x, _cy(cell.x, cell.z), cell.z)

	var c := Citizen.new()
	c.full_name   = FIRST_NAMES[randi() % FIRST_NAMES.size()] + " " + last
	c.age         = 0.0
	c.gender      = "Male" if randf() < 0.5 else "Female"
	c.personality = PERSONALITY_TRAITS[randi() % PERSONALITY_TRAITS.size()]
	c.job         = "Baby"
	c.wealth      = mother.wealth
	c.need_energy = 1.0
	c.need_hunger = 1.0
	c.need_fun    = 0.8
	c.need_social = 0.9
	c.home_cell   = home
	c.work_cell   = home
	c.dest_cell   = cell
	c.from_pos    = pos
	c.to_pos      = pos
	c.progress    = 1.0
	c.state       = CitizenState.SLEEPING

	c.lane_offset  = randf_range(-0.28, 0.28)
	c.citizen_id   = _next_citizen_id
	_next_citizen_id += 1
	var col_b : Color = PALETTE[randi() % PALETTE.size()]
	c.node = _make_citizen_node(col_b)
	c.node.position = pos
	c.node.visible  = false   # children stay home, invisible
	add_child(c.node)
	c.thought_bubble = _make_thought_bubble(col_b)
	c.thought_timer  = randf() * THOUGHT_INTERVAL
	c.node.add_child(c.thought_bubble)
	_attach_walk_rig(c)
	_auto_relationships(c)

	_citizens.append(c)

## Arm animation constants derived from citizen.glb bone data.
## The GLB rest pose has both arms perfectly horizontal (T-pose: head/tail share Z=0.369).
## The walk animation only swings arms ±24° forward/back but never lowers them.
## ARM_LOWER_Z rotates each arm down ~80° from horizontal toward a natural hang.
## L arm (points +X world) needs -Z rotation to lower; R arm (-X) needs +Z.
## ARM_SWING is the forward/back oscillation around the world-Y axis (GLTF space).
const ARM_LOWER_Z : float = PI * 0.45   ## ~81° below horizontal — near-vertical hang
const ARM_SWING   : float = 0.41888     ## ±24° forward/back swing from GLB walk anim

## Cache AnimationPlayer (preferred) and Skeleton3D (fallback) on a freshly spawned citizen.
func _attach_walk_rig(c: Citizen) -> void:
	# ── AnimationPlayer path (Mixamo baked GLB / DAE) ────────────────────────
	# Search the full subtree for an AnimationPlayer (handles both GLB and DAE layouts).
	var ap : AnimationPlayer = null
	var anims := c.node.find_children("*", "AnimationPlayer", true, false)
	if anims.size() > 0:
		ap = anims[0] as AnimationPlayer

	if ap != null:
		c.anim_player = ap
		var anim_list := ap.get_animation_list()
		print("[AgentMgr] AnimationPlayer found — animations: ", anim_list)

		# 1) Prefer any clip whose name contains "walk".
		var anim_name : String = ""
		for a : String in anim_list:
			if "walk" in a.to_lower():
				anim_name = a
				break

		# 2) Fallback: pick the first clip that isn't Godot's auto "RESET" pose.
		#    Godot 4 may prefix names with a library: "LibName/ClipName" — that's fine,
		#    AnimationPlayer.play() and .get_animation() both accept the full path.
		if anim_name.is_empty():
			for a : String in anim_list:
				var short := a.get_slice("/", a.get_slice_count("/") - 1)
				if short != "RESET":
					anim_name = a
					break

		if not anim_name.is_empty():
			# Force loop (imports are non-looping by default).
			var anim_res : Animation = ap.get_animation(anim_name)
			if anim_res != null:
				anim_res.loop_mode = Animation.LOOP_LINEAR
				# Stagger playback so citizens don't all step in sync.
			ap.play(anim_name)
			ap.seek(randf() * ap.current_animation_length, true)
			ap.speed_scale = 1.0   # real walking pace matched to SPEED constant
			print("[AgentMgr] Playing animation: '", anim_name, "'")
			return   # AnimationPlayer wired up — skip legacy rig
		else:
			print("[AgentMgr] WARNING: AnimationPlayer has no usable clips!")
		c.anim_player = null   # no usable animation — fall through to legacy

	# ── Legacy procedural rig (fallback when GLB has no AnimationPlayer) ─────
	if not c.node.has_meta("_skel"):
		return
	c.skel = c.node.get_meta("_skel") as Skeleton3D
	if c.skel == null:
		return
	c.walk_phase = randf() * TAU          # random start so citizens are out of sync
	c.bi_lul = c.skel.find_bone("L.UpperLeg")
	c.bi_lll = c.skel.find_bone("L.LowerLeg")
	c.bi_lf  = c.skel.find_bone("L.Foot")
	c.bi_rul = c.skel.find_bone("R.UpperLeg")
	c.bi_rll = c.skel.find_bone("R.LowerLeg")
	c.bi_rf  = c.skel.find_bone("R.Foot")
	c.bi_lua = c.skel.find_bone("L.UpperArm")
	c.bi_rua = c.skel.find_bone("R.UpperArm")

## Drive the walk animation by directly setting bone pose rotations on Skeleton3D.
##
## For leg bones the IBM stored in the GLB skin embeds the bone rest orientation
## (R_x(PI) for downward-pointing bones).  The pose quaternion must therefore be
## Q = Quaternion(Vector3(1,0,0), PI + alpha) so that
##   bone_global_posed × IBM = rotation(alpha) around the joint pivot.
##
## For arm bones the GLTF animation quaternions (frame 1 ↔ frame 13) are used
## directly via slerp — they already account for their more complex rest orientation.
func _update_walk_pose(c: Citizen, delta: float, gspeed: float) -> void:
	if c.skel == null or not c.node.visible:
		return
	c.walk_phase = fmod(c.walk_phase + delta * gspeed * TAU, TAU)
	var s := sin(c.walk_phase)

	# ── Legs ──────────────────────────────────────────────────────────────────
	# PI offsets compensate for the bone rest orientation embedded in the IBM.
	var upper_swing := 0.38   # radians (~22°) upper-leg forward/back
	var lower_bend  := 0.22   # base knee bend
	var lower_extra := 0.18   # extra knee bend on the back-swing leg

	# L.UpperLeg forward when sin < 0 (first half of cycle)
	if c.bi_lul >= 0:
		c.skel.set_bone_pose_rotation(c.bi_lul,
			Quaternion(Vector3(1.0, 0.0, 0.0), PI - upper_swing * s))
	if c.bi_rul >= 0:
		c.skel.set_bone_pose_rotation(c.bi_rul,
			Quaternion(Vector3(1.0, 0.0, 0.0), PI + upper_swing * s))

	# Lower legs: always bent, more on the trailing leg.
	var knee_l := lower_bend + lower_extra * maxf(0.0,  s)
	var knee_r := lower_bend + lower_extra * maxf(0.0, -s)
	if c.bi_lll >= 0:
		c.skel.set_bone_pose_rotation(c.bi_lll,
			Quaternion(Vector3(1.0, 0.0, 0.0), PI + knee_l))
	if c.bi_rll >= 0:
		c.skel.set_bone_pose_rotation(c.bi_rll,
			Quaternion(Vector3(1.0, 0.0, 0.0), PI + knee_r))

	# ── Arms — lower from T-pose + forward/back swing ────────────────────────
	# The rest pose arms are horizontal (T-pose). Two rotations are combined:
	#   swing_q : Quaternion(world-Y, angle) — forward/back, counter-phase to legs
	#   lower_L / lower_R : Quaternion(world-Z, ±ARM_LOWER_Z) — brings arm down ~81°
	# In Godot, (a * b) applies b first then a, so  lower * swing = swing first
	# (arm moves in horizontal plane) then lowered into the hanging position.
	# L arm points +X world → needs negative Z rotation to drop downward.
	# R arm points −X world → needs positive Z rotation to drop downward.
	var arm_angle := -ARM_SWING * s    # counter-phase: arm back when same-side leg forward
	var swing_q   := Quaternion(Vector3(0.0, 1.0, 0.0),  arm_angle)
	var lower_L   := Quaternion(Vector3(0.0, 0.0, 1.0),  ARM_LOWER_Z)
	var lower_R   := Quaternion(Vector3(0.0, 0.0, 1.0), -ARM_LOWER_Z)
	if c.bi_lua >= 0:
		c.skel.set_bone_pose_rotation(c.bi_lua, lower_L * swing_q)
	if c.bi_rua >= 0:
		c.skel.set_bone_pose_rotation(c.bi_rua, lower_R * swing_q)

func _make_citizen_node(color: Color) -> Node3D:
	# ── Human mesh (DAE / GLB) ────────────────────────────────────────────────
	if _citizen_scene != null:
		# Wrap the instantiated scene so we can apply a Y lift without interfering
		# with the game code that sets wrapper.position = road tile position.
		# The Y Bot's local origin is at the hips; lifting the inner node by ~0.04
		# brings the feet flush with the pavement instead of inside it.
		var wrapper := Node3D.new()
		var node : Node3D = _citizen_scene.instantiate()
		node.scale    = Vector3(0.11, 0.11, 0.11)   # 1.7m person / ~9m-per-unit ≈ 0.19 units tall
		node.position = Vector3(0.0, 0.04, 0.0)   # lift feet above pavement surface
		wrapper.add_child(node)
		# Tint all mesh surfaces with the citizen's unique colour.
		_apply_color_recursive(wrapper, color)
		# Find Skeleton3D by type (robust: works regardless of node name).
		var skels := wrapper.find_children("*", "Skeleton3D", true, false)
		if skels.size() > 0:
			var sk := skels[0] as Skeleton3D
			wrapper.set_meta("_skel", sk)
			# Hide Alpha_Joints (Mixamo bone-visualisation rig) and patch skeleton link for DAE.
			var meshes := wrapper.find_children("*", "MeshInstance3D", true, false)
			for m in meshes:
				var mi := m as MeshInstance3D
				if "joint" in mi.name.to_lower():
					mi.visible = false
					continue
				if mi.skeleton == NodePath(""):
					mi.skeleton = mi.get_path_to(sk)
		return wrapper

	# ── Fallback: coloured capsule (used if citizen.glb is missing) ───────────
	var node := Node3D.new()
	var mi   := MeshInstance3D.new()
	var mesh := CapsuleMesh.new()
	mesh.height = 0.55
	mesh.radius = 0.12
	mi.mesh = mesh
	var mat  := StandardMaterial3D.new()
	mat.albedo_color = color
	mi.material_override = mat
	node.add_child(mi)
	return node

## Recursively sets material_override on every MeshInstance3D in the subtree.
func _apply_color_recursive(node: Node, color: Color) -> void:
	if node is MeshInstance3D:
		var mat := StandardMaterial3D.new()
		mat.albedo_color = color
		mat.roughness    = 0.8
		(node as MeshInstance3D).material_override = mat
	for child in node.get_children():
		_apply_color_recursive(child, color)

# ── Daily events ──────────────────────────────────────────────────────────────
func _on_day_passed(_day: int) -> void:
	_age_citizens()
	_decay_needs()
	_try_births()
	_check_deaths()
	_progress_wealth()

func _age_citizens() -> void:
	var step : float = 1.0 / float(DAYS_PER_YEAR)
	for c : Citizen in _citizens:
		var prev_age : float = c.age
		c.age += step

		# Child transitions
		if prev_age < 13.0 and c.age >= 13.0:
			# Became a teen — now goes outside
			c.job = "Student"
			c.node.visible = true

		if prev_age < 18.0 and c.age >= 18.0:
			# Became an adult — assign a real job if a workplace exists
			c.work_cell = _pick_work_cell()
			if c.work_cell == NO_WORKPLACE:
				c.job = "Unemployed"
			else:
				c.job = JOB_TYPES[randi() % (JOB_TYPES.size() - 1)]

		if prev_age < 65.0 and c.age >= 65.0:
			c.job = "Retired"

		# Update job label for babies and children still growing
		if c.age < 3.0:
			c.job = "Baby"
		elif c.age < 13.0:
			c.job = "Child"

func _decay_needs() -> void:
	for c : Citizen in _citizens:
		var energy_decay : float = 0.10 if c.personality == "Hardworking" else 0.05
		var social_decay : float = 0.03 if c.personality == "Introverted"  else 0.08

		c.need_energy = clampf(c.need_energy - energy_decay, 0.0, 1.0)
		c.need_hunger = clampf(c.need_hunger - 0.06,         0.0, 1.0)
		c.need_fun    = clampf(c.need_fun    - 0.07,         0.0, 1.0)
		c.need_social = clampf(c.need_social - social_decay, 0.0, 1.0)

		if c.state == CitizenState.SLEEPING:
			c.need_energy = clampf(c.need_energy + 0.25, 0.0, 1.0)
		if c.state == CitizenState.LEISURE:
			c.need_fun    = clampf(c.need_fun    + 0.20, 0.0, 1.0)
			c.need_social = clampf(c.need_social + 0.15, 0.0, 1.0)

		# ── Health ───────────────────────────────────────────────────────────
		var h_decay : float = 0.0
		# Seniors decline naturally.
		if c.age >= 65.0: h_decay += 0.3
		if c.age >= 80.0: h_decay += 0.4   # accelerates at old age
		# Starvation is brutal.
		if c.need_hunger < 0.15: h_decay += 2.0
		elif c.need_hunger < 0.3: h_decay += 0.8
		# Exhaustion wears the body.
		if c.need_energy < 0.1: h_decay += 0.5
		# Crime stress (city-wide).
		var crime : float = ResourceManager.get_resource(ResourceManager.CRIME)
		if crime >= 70.0: h_decay += 0.3
		# Hospital coverage mitigates decay and can slowly restore health.
		var hosp : float = BuildingManager.get_hospital_coverage()
		if hosp > 0.0:
			h_decay = maxf(0.0, h_decay - hosp * 0.15)
			c.health = minf(100.0, c.health + hosp * 0.1)
		# Healthy living recovery (good needs, young adult).
		if c.need_hunger > 0.6 and c.need_energy > 0.5 and c.age < 50.0:
			c.health = minf(100.0, c.health + 0.1)
		c.health = clampf(c.health - h_decay, 0.0, 100.0)

func _try_births() -> void:
	var target : int = int(ResourceManager.get_resource(ResourceManager.POPULATION))
	# Only birth if there is room and queue is small
	if _citizens.size() >= target or _birth_queue.size() >= 3:
		return

	# Group adults aged 18-45 by home cell
	var by_home : Dictionary = {}   # Vector3i → {"M": Array, "F": Array}
	for c : Citizen in _citizens:
		if c.age < 18.0 or c.age > 45.0:
			continue
		if not by_home.has(c.home_cell):
			by_home[c.home_cell] = {"M": [], "F": []}
		if c.gender == "Male":
			by_home[c.home_cell]["M"].append(c)
		else:
			by_home[c.home_cell]["F"].append(c)

	for home_key in by_home:
		var males   : Array = by_home[home_key]["M"]
		var females : Array = by_home[home_key]["F"]
		if males.is_empty() or females.is_empty():
			continue
		if randf() < BIRTH_CHANCE:
			var father : Citizen = males[0]
			var mother : Citizen = females[0]
			_birth_queue.append([father, mother])
			# Mark as partners the first time they have a child together.
			if father.relationships.get(mother.citizen_id, "") != "partner":
				father.relationships[mother.citizen_id] = "partner"
				mother.relationships[father.citizen_id] = "partner"
			EventBus.notify("👶 A baby was born!", Color(1.0, 0.8, 0.9))

# ── Death ─────────────────────────────────────────────────────────────────────

func _check_deaths() -> void:
	var dying : Array = []
	for c : Citizen in _citizens:
		if c.health <= 0.0:
			dying.append(c)
	for c : Citizen in dying:
		EventBus.citizen_died.emit(c.full_name)
		EventBus.notify("💀 %s has passed away." % c.full_name, Color(0.65, 0.65, 0.65))
		_citizens.erase(c)
		if c == _selected_citizen:
			_selected_citizen = null
			_remove_markers()
			EventBus.citizen_deselected.emit()
		if is_instance_valid(c.node):
			c.node.queue_free()
	if not dying.is_empty():
		# Keep ResourceManager population in sync after deaths.
		ResourceManager.set_value(ResourceManager.POPULATION, float(_citizens.size()))

# ── Wealth progression ────────────────────────────────────────────────────────
## Each day, education and employment give citizens a small chance to move
## up a wealth class.  Downward mobility can also occur when unemployed.

func _progress_wealth() -> void:
	var edu : float = ResourceManager.get_resource(ResourceManager.EDUCATION)
	# Base upgrade probability scales with city education level.
	var up_chance   : float = edu * 0.0006         ## max ~6 % per day at edu=100
	var down_chance : float = 0.004                ## 0.4 % daily risk of sliding

	for c : Citizen in _citizens:
		if c.age < 18.0: continue   # children don't change wealth class

		# Employment boosts upgrade chance.
		var has_wp : bool = _has_workplace(c)
		var roll_up : float = up_chance * (1.5 if has_wp else 0.5)

		# Upgrade path.
		if c.wealth == "Poor" and randf() < roll_up:
			c.wealth = "Working Class"
		elif c.wealth == "Working Class" and randf() < roll_up * 0.6:
			c.wealth = "Middle Class"
		elif c.wealth == "Middle Class" and randf() < roll_up * 0.3:
			c.wealth = "Wealthy"

		# Downgrade: unemployed and hungry citizens may slide down.
		if not has_wp and c.need_hunger < 0.3:
			if c.wealth == "Wealthy"       and randf() < down_chance: c.wealth = "Middle Class"
			elif c.wealth == "Middle Class" and randf() < down_chance: c.wealth = "Working Class"
			elif c.wealth == "Working Class" and randf() < down_chance: c.wealth = "Poor"

# ── Schedule ──────────────────────────────────────────────────────────────────
func _time_of_day() -> float:
	if GameManager.is_paused:
		return 0.5
	return clampf(GameManager._day_timer / GameManager.DAY_DURATION_SECONDS, 0.0, 1.0)

func _update_all_states() -> void:
	var t : float = _time_of_day()
	for c : Citizen in _citizens:
		_update_state(c, t)

func _update_state(c: Citizen, t: float) -> void:
	# Under 13: always sleeping/home, never visible outside
	if c.age < 13.0:
		if c.state != CitizenState.SLEEPING:
			c.state = CitizenState.SLEEPING
			c.node.visible = false
		return
	# If already walking home to sleep, don't interrupt with another state change.
	if c.heading_to_sleep:
		return

	# Personality shifts schedule
	var offset : float = 0.0
	if c.personality == "Night Owl":
		offset = 0.15
	elif c.personality == "Early Riser":
		offset = -0.10

	var ta := clampf(T_WAKE       + offset, 0.0, 1.0)
	var tb := clampf(T_WORK_START + offset, 0.0, 1.0)
	var tc := clampf(T_WORK_END   + offset, 0.0, 1.0)
	var td := clampf(T_HOME       + offset, 0.0, 1.0)
	var te := clampf(T_SLEEP      + offset, 0.0, 1.0)

	var new_state : int
	if t < ta or t >= te:
		new_state = CitizenState.SLEEPING
	elif t < tb:
		new_state = CitizenState.COMMUTING_WORK
	elif t < tc:
		new_state = CitizenState.WORKING
	elif t < td:
		new_state = CitizenState.COMMUTING_HOME
	else:
		new_state = CitizenState.LEISURE

	# Retired, unemployed, or no workplace → wander during work hours
	if c.job in ["Retired", "Unemployed", "Student"] or not _has_workplace(c):
		if new_state == CitizenState.COMMUTING_WORK or new_state == CitizenState.WORKING:
			new_state = CitizenState.WANDERING

	if c.state != new_state:
		var prev_state : int = c.state

		if new_state == CitizenState.SLEEPING:
			# Don't set state to SLEEPING yet — _next_cell short-circuits on SLEEPING
			# and would freeze the citizen in place. Keep the old state so movement
			# continues normally; heading_to_sleep overrides the goal until they arrive.
			# Cache which side of the home to approach from the citizen's current position.
			c.heading_to_sleep = true
			c.home_road        = _nearest_road_to_from(c.home_cell, c.dest_cell)
			c.node.visible     = true
			return   # skip the state assignment below

		c.state = new_state

		if prev_state == CitizenState.SLEEPING:
			# Appear at home door when waking up.
			_snap_citizen(c, c.home_cell)
			c.node.visible = true
			# Cache approach road for commute to work once the citizen is awake.
			if _has_workplace(c):
				c.work_road = _nearest_road_to_from(c.work_cell, c.dest_cell)

		elif new_state == CitizenState.COMMUTING_WORK:
			# Pick the road tile on the same side of the workplace as the citizen.
			if _has_workplace(c):
				c.work_road = _nearest_road_to_from(c.work_cell, c.dest_cell)

		elif new_state == CitizenState.WORKING:
			# Citizen enters the building — position them at the workplace road tile
			# then hide them.  They stay hidden for the entire working period.
			if _has_workplace(c):
				_snap_citizen(c, c.work_cell)
			c.node.visible = false

		elif new_state == CitizenState.COMMUTING_HOME:
			# Citizen exits the building — make them visible and place them at the
			# workplace door so they walk home from there.
			if prev_state == CitizenState.WORKING and _has_workplace(c):
				_snap_citizen(c, c.work_cell)
			c.home_road    = _nearest_road_to_from(c.home_cell, c.dest_cell)
			c.node.visible = true

		elif new_state == CitizenState.LEISURE:
			# Pick a leisure destination once; held until the citizen arrives.
			c.leisure_dest = _leisure_destination(c)
			c.node.visible = true

		else:
			c.node.visible = true

# ── Road / workplace graph ─────────────────────────────────────────────────────
## World Y for a citizen standing at flat grid position (x, z).
func _cy(x: int, z: int) -> float:
	return float(TerrainMap.get_height(x, z)) + CITIZEN_Y

## World position for a citizen stepping onto 'nb' coming from 'cur',
## offset sideways by their personal lane_offset so they don't all walk the same line.
func _lane_pos(c: Citizen, cur: Vector3i, nb: Vector3i) -> Vector3:
	var cx : float = float(nb.x)
	var cz : float = float(nb.z)
	var dy : float = _cy(nb.x, nb.z)
	# Direction of travel in XZ; perpendicular is (-dz, dx).
	var dx : float = float(nb.x - cur.x)
	var dz : float = float(nb.z - cur.z)
	var len : float = sqrt(dx * dx + dz * dz)
	if len > 0.0001:
		cx += (-dz / len) * c.lane_offset
		cz += ( dx / len) * c.lane_offset
	return Vector3(cx, dy, cz)

## Auto-assign neighbor / coworker relationships when a citizen is first spawned.
## A full GREET_COOLDOWN is set on every auto-assigned pair so citizens cannot
## immediately freeze each other with a greeting the moment they spawn nearby.
func _auto_relationships(new_c: Citizen) -> void:
	for c : Citizen in _citizens:
		if c.citizen_id == new_c.citizen_id:
			continue
		# Neighbors: homes within 2 tiles of each other (dist² ≤ 4).
		if _dist2(new_c.home_cell, c.home_cell) <= 4:
			if new_c.relationships.get(c.citizen_id, "") == "":
				new_c.relationships[c.citizen_id] = "neighbor"
				# Prevent an immediate greeting freeze on first encounter.
				new_c.greet_cooldowns[c.citizen_id] = GREET_COOLDOWN_TIME
			if c.relationships.get(new_c.citizen_id, "") == "":
				c.relationships[new_c.citizen_id] = "neighbor"
				c.greet_cooldowns[new_c.citizen_id] = GREET_COOLDOWN_TIME
		# Coworkers: same workplace building.
		if _has_workplace(new_c) and _has_workplace(c) and new_c.work_cell == c.work_cell:
			new_c.relationships[c.citizen_id] = "coworker"
			new_c.greet_cooldowns[c.citizen_id] = GREET_COOLDOWN_TIME
			c.relationships[new_c.citizen_id] = "coworker"
			c.greet_cooldowns[new_c.citizen_id] = GREET_COOLDOWN_TIME

## Per-frame social pass: separation forces + greeting between acquaintances.
## O(n²) over visible citizens — perfectly fine for city-builder populations.
func _process_social(gd: float) -> void:
	var active : Array = []
	for c : Citizen in _citizens:
		if c.node.visible:
			active.append(c)

	for i in range(active.size()):
		var ca : Citizen = active[i]
		# Tick down per-pair cooldowns.
		for key in ca.greet_cooldowns.keys():
			ca.greet_cooldowns[key] = maxf(0.0, ca.greet_cooldowns[key] - gd)

		for j in range(i + 1, active.size()):
			var cb : Citizen = active[j]
			var dx : float = ca.node.position.x - cb.node.position.x
			var dz : float = ca.node.position.z - cb.node.position.z
			var dist2 : float = dx * dx + dz * dz

			# ── Separation: push apart when overlapping ───────────────────
			var sep2 : float = SEPARATION_RADIUS * SEPARATION_RADIUS
			if dist2 < sep2 and dist2 > 0.0001:
				var dist  : float = sqrt(dist2)
				var push  : float = SEPARATION_STRENGTH * (1.0 - dist / SEPARATION_RADIUS)
				var nx : float = dx / dist
				var nz : float = dz / dist
				ca.push_offset.x += nx * push
				ca.push_offset.z += nz * push
				cb.push_offset.x -= nx * push
				cb.push_offset.z -= nz * push

			# ── Greeting: acquaintances stop and greet ────────────────────
			var greet2 : float = GREET_RADIUS * GREET_RADIUS
			if dist2 >= greet2:
				continue
			var id_a : int = ca.citizen_id
			var id_b : int = cb.citizen_id
			# Cooldown prevents repeated greetings every frame.
			if ca.greet_cooldowns.get(id_b, 0.0) > 0.0:
				continue

			# Count this encounter toward friendship.
			ca.proximity_ticks[id_b] = ca.proximity_ticks.get(id_b, 0) + 1
			cb.proximity_ticks[id_a] = cb.proximity_ticks.get(id_a, 0) + 1

			# Promote to friend once the threshold is reached.
			if ca.proximity_ticks.get(id_b, 0) >= FRIEND_THRESHOLD:
				var cur_rel : String = ca.relationships.get(id_b, "")
				if cur_rel not in ["partner", "friend"]:
					ca.relationships[id_b] = "friend"
					cb.relationships[id_a] = "friend"
					EventBus.notify(
						"🤝 %s and %s became friends!" % [ca.full_name, cb.full_name],
						Color(0.4, 0.9, 0.6))

			# Give a small social boost when passing someone they know — no freeze.
			var rel : String = ca.relationships.get(id_b, "")
			if rel != "":
				ca.need_social = minf(1.0, ca.need_social + 0.08)
				cb.need_social = minf(1.0, cb.need_social + 0.08)

			# Arm cooldown regardless of whether they greeted.
			ca.greet_cooldowns[id_b] = GREET_COOLDOWN_TIME
			cb.greet_cooldowns[id_a] = GREET_COOLDOWN_TIME

## Instantly place a citizen on the nearest road tile to the given building cell.
## Used to make citizens "appear" or "disappear" at a building's door.
func _snap_citizen(c: Citizen, building_cell: Vector3i) -> void:
	var road : Vector3i = _nearest_road_to(building_cell)
	var pos  : Vector3  = Vector3(road.x, _cy(road.x, road.z), road.z)
	c.from_pos      = pos
	c.to_pos        = pos
	c.dest_cell     = road
	c.progress      = 1.0
	c.node.position = pos

func _rebuild_roads() -> void:
	_road_set.clear()
	_road_list.clear()
	_work_cells.clear()
	if _builder == null:
		return
	var gm : GridMap = _builder.gridmap
	for cell : Vector3i in gm.get_used_cells():
		var idx  : int     = gm.get_cell_item(cell)
		var flat : Vector3i = Vector3i(cell.x, 0, cell.z)   # normalise Y for lookups
		if _is_walkable(idx):
			_road_set[flat] = true
			_road_list.append(flat)
		elif _is_workplace(idx):
			_work_cells.append(flat)
	_reassign_unemployed()

func _is_walkable(idx: int) -> bool:
	if _builder == null:
		return false
	var structs : Array = _builder.structures
	if idx < 0 or idx >= structs.size():
		return false
	var s : Resource = structs[idx]
	# Only pavement tiles are pedestrian walkable — not roads, grass, or buildings
	if s is BuildingData:
		return false
	var fname : String = s.resource_path.get_file()
	return fname.begins_with("pavement") or fname.begins_with("zebra-")

func _is_workplace(idx: int) -> bool:
	if _builder == null:
		return false
	var structs : Array = _builder.structures
	if idx < 0 or idx >= structs.size():
		return false
	if not (structs[idx] is BuildingData):
		return false
	var bd := structs[idx] as BuildingData
	return bd.max_population == 0 and bd.category in ["commercial", "industrial", "service", "infrastructure"]

func _on_map_changed(_a = null, _b = null) -> void:
	call_deferred("_rebuild_roads")

func _reassign_unemployed() -> void:
	## When a new workplace is built, give jobs to unemployed adults.
	if _work_cells.is_empty():
		return
	for c : Citizen in _citizens:
		if c.age >= 18.0 and (c.job == "Unemployed" or c.work_cell == NO_WORKPLACE):
			if c.job not in ["Retired", "Baby", "Child", "Student"]:
				c.work_cell = _pick_work_cell()
				if c.work_cell != NO_WORKPLACE and c.job == "Unemployed":
					c.job = JOB_TYPES[randi() % (JOB_TYPES.size() - 1)]

# ── Home / work assignment ─────────────────────────────────────────────────────
func _pick_home_cell(near: Vector3i) -> Vector3i:
	if _builder == null or _road_list.is_empty():
		return near
	var structs : Array = _builder.structures
	var gm      : GridMap = _builder.gridmap
	for cell : Vector3i in gm.get_used_cells():
		var idx : int = gm.get_cell_item(cell)
		if idx >= 0 and idx < structs.size() and structs[idx] is BuildingData:
			var bd := structs[idx] as BuildingData
			if bd.max_population > 0:
				return Vector3i(cell.x, 0, cell.z)
	return _road_list[randi() % _road_list.size()]

## Education-weighted job picker: higher city education → better job chances.
func _education_weighted_job() -> String:
	var edu : float = ResourceManager.get_resource(ResourceManager.EDUCATION)
	# JOB_TYPES ordered roughly worst→best for slicing.
	# [Cleaner, Driver, Retail, Restaurant, Factory, Office, Teacher, Engineer, Doctor]
	if edu >= 75.0:
		return JOB_TYPES[randi() % maxi(1, JOB_TYPES.size() - 1)]   # full range
	elif edu >= 40.0:
		return JOB_TYPES[randi() % maxi(1, JOB_TYPES.size() - 3)]   # skip top 2
	else:
		return JOB_TYPES[randi() % maxi(1, JOB_TYPES.size() - 5)]   # lower tiers

func _pick_work_cell() -> Vector3i:
	if not _work_cells.is_empty():
		return _work_cells[randi() % _work_cells.size()]
	return NO_WORKPLACE  # no commercial/industrial building placed yet

## Returns true if this citizen has a real assigned workplace building.
func _has_workplace(c: Citizen) -> bool:
	return c.work_cell != NO_WORKPLACE

## Returns the Citizen nearest to world-space pos within radius, or null.
func get_citizen_near(pos: Vector3, radius: float) -> Object:
	var best : Object = null
	var best_d : float = radius * radius
	for c : Citizen in _citizens:
		if not c.node.visible:
			continue
		var dx : float = c.node.position.x - pos.x
		var dz : float = c.node.position.z - pos.z
		var d2 : float = dx * dx + dz * dz
		if d2 < best_d:
			best_d = d2
			best   = c
	return best

## Count residents at a given grid cell (Y ignored — cells normalised to Y=0).
func get_residents_at(cell: Vector3i) -> int:
	var flat : Vector3i = Vector3i(cell.x, 0, cell.z)
	var count : int = 0
	for c : Citizen in _citizens:
		if c.home_cell == flat:
			count += 1
	return count

## Count workers assigned to a given grid cell (Y ignored).
func get_workers_at(cell: Vector3i) -> int:
	var flat : Vector3i = Vector3i(cell.x, 0, cell.z)
	var count : int = 0
	for c : Citizen in _citizens:
		if c.work_cell == flat:
			count += 1
	return count

## Returns [employed_count, unemployed_count] for adults (age >= 18).
func get_employment_count() -> Array:
	var emp : int = 0
	var unemp : int = 0
	for c : Citizen in _citizens:
		if c.age < 18.0:
			continue
		if c.job in ["Retired", "Baby", "Child", "Student"]:
			continue
		if _has_workplace(c):
			emp += 1
		else:
			unemp += 1
	return [emp, unemp]

# ── Movement ──────────────────────────────────────────────────────────────────
func _next_cell(c: Citizen) -> void:
	var cur : Vector3i = Vector3i(int(roundf(c.to_pos.x)), 0, int(roundf(c.to_pos.z)))

	if c.state == CitizenState.SLEEPING:
		c.from_pos = c.to_pos
		c.progress = 0.0
		return

	var goal : Vector3i = _get_goal_cell(c)

	if cur == goal:
		if c.heading_to_sleep:
			# Arrived home — now actually go to sleep.
			c.heading_to_sleep  = false
			c.home_road         = Vector3i(-9999, 0, -9999)   # reset for next commute home
			c.state             = CitizenState.SLEEPING
			c.node.visible      = false
			c.from_pos          = c.to_pos
			c.progress          = 0.0
			return
		# Leisure: arrived at the destination — citizen enters the building briefly,
		# then exits heading to the next leisure spot.
		if c.state == CitizenState.LEISURE:
			c.leisure_dest  = _leisure_destination(c)
			c.node.visible  = false   # step inside
		_wander(c, cur)
		# Re-show the citizen as soon as they step back out onto the road.
		if c.state == CitizenState.LEISURE:
			c.node.visible = true
		return

	# Greedy: pick neighbour that minimises distance to goal
	var best_nb   : Vector3i = Vector3i(-9999, 0, -9999)
	var best_dist : int      = _dist2(cur, goal)
	var dirs := DIRS.duplicate()
	dirs.shuffle()
	for d : Vector3i in dirs:
		var nb : Vector3i = cur + d
		if _road_set.has(nb):
			var d2 : int = _dist2(nb, goal)
			if d2 < best_dist:
				best_dist = d2
				best_nb   = nb

	if best_nb.x == -9999:
		_wander(c, cur)
		return

	c.from_pos  = c.to_pos
	c.to_pos    = _lane_pos(c, cur, best_nb)
	c.dest_cell = best_nb
	c.progress  = 0.0

func _get_goal_cell(c: Citizen) -> Vector3i:
	# Walking home to sleep takes priority over any scheduled state.
	if c.heading_to_sleep:
		# Use the pre-cached approach road so the citizen doesn't cross to the wrong side.
		if c.home_road.x != -9999:
			return c.home_road
		return _nearest_road_to(c.home_cell)

	match c.state:
		CitizenState.COMMUTING_WORK:
			# Use cached road — chosen from the citizen's own side of the building.
			# Lazy-init in case the citizen spawned directly into this state.
			if c.work_road.x == -9999 and _has_workplace(c):
				c.work_road = _nearest_road_to_from(c.work_cell, c.dest_cell)
			if c.work_road.x != -9999:
				return c.work_road
			return _nearest_road_to(c.work_cell)

		CitizenState.WORKING:
			# WORKING citizens wander freely using dest_cell (set by _wander).
			# They were snapped to the workplace road tile on state entry, so
			# dest_cell starts there and updates naturally — no fixed-tile pull-back.
			return c.dest_cell

		CitizenState.COMMUTING_HOME:
			if c.home_road.x == -9999:
				c.home_road = _nearest_road_to_from(c.home_cell, c.dest_cell)
			if c.home_road.x != -9999:
				return c.home_road
			return _nearest_road_to(c.home_cell)

		CitizenState.LEISURE:
			# Lazy-init if leisure_dest was never set (e.g. after deserialisation).
			if c.leisure_dest.x == -9999:
				c.leisure_dest = _leisure_destination(c)
			return c.leisure_dest

		_:
			return c.dest_cell

func _leisure_destination(c: Citizen) -> Vector3i:
	var cat : String = "commercial"
	if c.need_fun < c.need_hunger and c.need_fun < c.need_social:
		cat = "nature"
	var candidates : Array[Vector3i] = _cells_of_category(cat)
	if not candidates.is_empty():
		return _nearest_road_to(candidates[randi() % candidates.size()])
	return _nearest_road_to(c.home_cell)

func _cells_of_category(cat: String) -> Array[Vector3i]:
	var result : Array[Vector3i] = []
	if _builder == null:
		return result
	var gm      : GridMap = _builder.gridmap
	var structs : Array   = _builder.structures
	for cell : Vector3i in gm.get_used_cells():
		var idx : int = gm.get_cell_item(cell)
		if idx >= 0 and idx < structs.size() and structs[idx] is BuildingData:
			if (structs[idx] as BuildingData).category == cat:
				result.append(Vector3i(cell.x, 0, cell.z))
	return result

func _nearest_road_to(target: Vector3i) -> Vector3i:
	if _road_list.is_empty():
		return target
	var best   : Vector3i = _road_list[0]
	var best_d : int      = _dist2(best, target)
	for cell : Vector3i in _road_list:
		var d : int = _dist2(cell, target)
		if d < best_d:
			best_d = d
			best   = cell
	return best

## Picks the road tile that is close to 'target' AND close to 'from'.
## This prevents citizens from being routed to the wrong side of a building:
## e.g. a garage with roads on both sides — the citizen approaches from their own side
## instead of walking past the front door to reach the tile behind the building.
## Score = dist²(tile→building)×4  +  dist²(tile→citizen).
## Multiplying building proximity by 4 strongly biases toward adjacent road tiles while
## still breaking ties in favour of the tile the citizen is already heading toward.
func _nearest_road_to_from(target: Vector3i, from: Vector3i) -> Vector3i:
	if _road_list.is_empty():
		return target
	var best       : Vector3i = _road_list[0]
	var best_score : int      = _dist2(best, target) * 4 + _dist2(best, from)
	for cell : Vector3i in _road_list:
		var score : int = _dist2(cell, target) * 4 + _dist2(cell, from)
		if score < best_score:
			best_score = score
			best       = cell
	return best

func _wander(c: Citizen, cur: Vector3i) -> void:
	var dirs := DIRS.duplicate()
	dirs.shuffle()
	for d : Vector3i in dirs:
		var nb : Vector3i = cur + d
		if _road_set.has(nb):
			c.from_pos  = c.to_pos
			c.to_pos    = _lane_pos(c, cur, nb)
			c.dest_cell = nb
			c.progress  = 0.0
			return
	# Stranded — walk smoothly to the nearest reachable road tile instead of teleporting.
	if not _road_list.is_empty():
		var cell : Vector3i = _nearest_road_to(cur)
		c.from_pos  = c.to_pos
		c.to_pos    = Vector3(cell.x, _cy(cell.x, cell.z), cell.z)
		c.dest_cell = cell
		c.progress  = 0.0

## Create a thought-bubble node — a small text Label3D with a dark outline, no backdrop.
## Parented to the citizen wrapper; position.y drives the bob animation.
func _make_thought_bubble(_bubble_color: Color) -> Node3D:
	var root := Node3D.new()
	root.position = Vector3(0.0, 0.32, 0.0)   # just above the citizen's head

	# ── Small text label (billboard so it always faces camera) ────────────────
	var lbl := Label3D.new()
	lbl.name              = "Emoji"          # kept as "Emoji" so existing get_node calls still work
	lbl.text              = "..."
	lbl.font_size         = 14               # small — readable but not intrusive
	lbl.pixel_size        = 0.005            # 14 × 0.005 = 0.07 Godot units tall
	lbl.modulate          = Color(0.10, 0.10, 0.15, 1.0)   # near-black text
	lbl.outline_size      = 4                # thin dark outline for contrast
	lbl.outline_modulate  = Color(1.0, 1.0, 1.0, 0.85)     # white outline reads on any background
	lbl.billboard         = BaseMaterial3D.BILLBOARD_ENABLED
	lbl.no_depth_test     = true
	root.add_child(lbl)

	root.visible = false
	return root

## Choose a short phrase for the thought bubble.
## Priority: critical need → current state → personality flavour.
func _pick_thought(c: Citizen) -> String:
	# Critical need wins if below 0.3
	var worst : float = minf(minf(c.need_hunger, c.need_energy), minf(c.need_social, c.need_fun))
	if worst < 0.3:
		if worst == c.need_hunger: return _PHR_HUNGRY[randi() % _PHR_HUNGRY.size()]
		if worst == c.need_energy: return _PHR_TIRED [randi() % _PHR_TIRED.size()]
		if worst == c.need_social: return _PHR_LONELY[randi() % _PHR_LONELY.size()]
		return _PHR_BORED[randi() % _PHR_BORED.size()]
	# State-based phrase
	match c.state:
		CitizenState.SLEEPING:
			return "Sleeping..."
		CitizenState.COMMUTING_WORK:
			return "Heading to work"
		CitizenState.WORKING:
			var work_phrases := ["Working...", "On the job", "Busy at work", "Hard at work"]
			return work_phrases[randi() % work_phrases.size()]
		CitizenState.COMMUTING_HOME:
			return "Going home"
		CitizenState.LEISURE:
			return _PHR_LEISURE[randi() % _PHR_LEISURE.size()]
		_:
			return _PHR_WANDER[randi() % _PHR_WANDER.size()]

## Per-citizen thought-bubble update: show/hide, bob animation, timed phrase swap.
## The bubble is only visible while this citizen is the one currently selected by the player.
func _update_thought_bubble(c: Citizen, gd: float) -> void:
	if c.thought_bubble == null or not is_instance_valid(c.thought_bubble):
		return
	# Show only for the selected citizen (and only while they are visible in the world).
	var show : bool = c.node.visible and (c == _selected_citizen)
	c.thought_bubble.visible = show
	if not show:
		return

	var prev_phase : int = int(c.thought_timer / THOUGHT_INTERVAL)
	c.thought_timer += gd
	# Gentle sine bob above the head
	c.thought_bubble.position.y = 0.32 + sin(c.thought_timer * 2.5) * 0.035
	# Swap phrase every THOUGHT_INTERVAL seconds; also fires immediately on first show
	var new_phase : int = int(c.thought_timer / THOUGHT_INTERVAL)
	if new_phase != prev_phase or c.thought_timer <= gd + 0.001:
		var lbl := c.thought_bubble.get_node_or_null("Emoji") as Label3D
		if lbl != null:
			lbl.text = _pick_thought(c)

func _dist2(a: Vector3i, b: Vector3i) -> int:
	var dx : int = a.x - b.x
	var dz : int = a.z - b.z
	return dx * dx + dz * dz

# ── Journey markers ────────────────────────────────────────────────────────────
func _on_citizen_selected_markers(citizen: Object) -> void:
	_selected_citizen = null
	for c : Citizen in _citizens:
		if c == citizen:
			_selected_citizen = c
			break
	_remove_markers()
	if _selected_citizen == null:
		return
	_marker_start = _make_marker(Color(0.10, 1.00, 0.45))   # green — current position
	_marker_goal  = _make_marker(Color(1.00, 0.45, 0.10))   # orange — destination
	add_child(_marker_start)
	add_child(_marker_goal)
	_update_markers()

func _on_citizen_deselected_markers() -> void:
	_selected_citizen = null
	_remove_markers()

func _make_marker(color: Color) -> Node3D:
	var node := Node3D.new()
	var mi   := MeshInstance3D.new()
	var mesh := CylinderMesh.new()
	mesh.height          = 0.07
	mesh.top_radius      = 0.44
	mesh.bottom_radius   = 0.44
	mesh.radial_segments = 12
	mi.mesh = mesh
	var mat := StandardMaterial3D.new()
	mat.albedo_color              = color
	mat.emission_enabled          = true
	mat.emission                  = color
	mat.emission_energy_multiplier = 3.0
	mi.material_override = mat
	node.add_child(mi)
	return node

func _remove_markers() -> void:
	if is_instance_valid(_marker_start):
		_marker_start.queue_free()
		_marker_start = null
	if is_instance_valid(_marker_goal):
		_marker_goal.queue_free()
		_marker_goal = null

func _update_markers() -> void:
	if _selected_citizen == null:
		return
	if not is_instance_valid(_marker_start) or not is_instance_valid(_marker_goal):
		return
	if not is_instance_valid(_selected_citizen.node):
		return

	# Green ring follows the citizen at feet level
	var sp : Vector3 = _selected_citizen.node.position
	_marker_start.position = Vector3(sp.x, sp.y + 0.04, sp.z)

	# Orange ring sits on the goal cell at terrain height
	var goal : Vector3i = _get_goal_cell(_selected_citizen)
	_marker_goal.position = Vector3(float(goal.x), float(TerrainMap.get_height(goal.x, goal.z)) + 0.04, float(goal.z))

# ── Save / Load citizens ──────────────────────────────────────────────────────

func serialize_citizens() -> Array:
	var data : Array = []
	for c : Citizen in _citizens:
		data.append({
			"name":          c.full_name,
			"age":           c.age,
			"gender":        c.gender,
			"personality":   c.personality,
			"job":           c.job,
			"wealth":        c.wealth,
			"home":          [c.home_cell.x, c.home_cell.y, c.home_cell.z],
			"work":          [c.work_cell.x, c.work_cell.y, c.work_cell.z],
			"state":         c.state,
			"energy":        c.need_energy,
			"hunger":        c.need_hunger,
			"fun":           c.need_fun,
			"social":        c.need_social,
			"id":            c.citizen_id,
			"relationships": c.relationships,
			"prox_ticks":    c.proximity_ticks,
		})
	return data

func deserialize_citizens(data: Array) -> void:
	for c : Citizen in _citizens:
		if is_instance_valid(c.node): c.node.queue_free()
	_citizens.clear()
	_selected_citizen = null
	_remove_markers()
	for d in data:
		var c := Citizen.new()
		c.full_name   = str(d.get("name", "Unknown"))
		c.age         = float(d.get("age", 20.0))
		c.gender      = str(d.get("gender", "Male"))
		c.personality = str(d.get("personality", "Hardworking"))
		c.job         = str(d.get("job", "Unemployed"))
		c.wealth      = str(d.get("wealth", "Working Class"))
		var hm : Array = d.get("home", [0, 0, 0])
		var wk : Array = d.get("work", [-9999, 0, -9999])
		c.home_cell   = Vector3i(int(hm[0]), 0, int(hm[2]))   # Y normalised — terrain sampled live
		c.work_cell   = Vector3i(int(wk[0]), 0, int(wk[2]))
		c.state       = int(d.get("state", CitizenState.WANDERING))
		c.need_energy = float(d.get("energy", 1.0))
		c.need_hunger = float(d.get("hunger", 0.8))
		c.need_fun    = float(d.get("fun",    0.7))
		c.need_social = float(d.get("social", 0.8))
		# Restore citizen identity and relationships (JSON keys are strings — convert to int).
		c.citizen_id = int(d.get("id", _next_citizen_id))
		_next_citizen_id = maxi(_next_citizen_id, c.citizen_id + 1)
		var rels : Dictionary = d.get("relationships", {})
		for k in rels.keys():
			c.relationships[int(k)] = str(rels[k])
		var ticks : Dictionary = d.get("prox_ticks", {})
		for k in ticks.keys():
			c.proximity_ticks[int(k)] = int(ticks[k])
		c.lane_offset = randf_range(-0.28, 0.28)
		var cell : Vector3i = _nearest_road_to(c.home_cell)
		c.dest_cell = cell
		c.from_pos  = Vector3(cell.x, _cy(cell.x, cell.z), cell.z)
		c.to_pos    = c.from_pos
		c.progress  = 1.0
		var col_d : Color = PALETTE[randi() % PALETTE.size()]
		c.node = _make_citizen_node(col_d)
		c.node.visible = int(c.age) >= 13
		add_child(c.node)
		c.thought_bubble = _make_thought_bubble(col_d)
		c.thought_timer  = randf() * THOUGHT_INTERVAL
		c.node.add_child(c.thought_bubble)
		_attach_walk_rig(c)
		_citizens.append(c)
