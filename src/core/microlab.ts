import { DirectorProposal } from "../agent/director.js";
import {
  MicroLabTrace,
  TraceRecommendation,
  TraceSignal,
  MicroTraceSummary
} from "./microtrace.js";
import type { LabScreenshots } from "./lab-kernel.js";

export type MicroLabRunResult = {
  scenarioId: string;
  revision: number;
  prototypeDir: string;
  engineVersion: string;
  policy: string;
  status: "passed" | "failed";
  result: Record<string, unknown> | null;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  evidenceId: string | null;
  limitations: string[];
};

export type MicroLabSessionRecord = {
  id: string;
  projectId: string;
  scenarioId: string;
  experimentId: string | null;
  previewRevision: number;
  variant: string;
  prototypeDir: string;
  buildDigest: string;
  engineVersion: string;
  driverMode: "human" | "scripted";
  pid: number | null;
  status: "launched" | "captured" | "rejected";
  traceSha256: string | null;
  trace: MicroLabTrace | null;
  summary: MicroTraceSummary | null;
  review: TraceReview | null;
  screenshots: LabScreenshots;
  observationId: string | null;
  stale: boolean;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TraceReview = {
  version: 1;
  recommendation: TraceRecommendation;
  nextPatch: DirectorProposal | null;
  status: "proposed" | "generating" | "confirmed" | "overridden";
  finalSignal: TraceSignal | null;
  observationId: string | null;
  generatedAt: string;
  decidedAt: string | null;
};

export function gdScript(parameters: Record<string, unknown>): string {
  const params = JSON.stringify(parameters, null, 2);
  return `extends Control

const PARAMS := ${params}

var heat := 0.0
var target_hp := 200.0
var damage_done := 0.0
var turns := 0
var attacks := 0
var releases := 0
var waits := 0
var overheats := 0
var opening_releases := 0
var max_heat_seen := 0.0
var finished := false
var finish_reason := "running"
var autoplay := ""
var max_turns := 18
var attempt_index := 1
var attempt_started_ms := 0
var action_log: Array = []
var attempt_log: Array = []
var dropped_events := 0
var trace_enabled := false
var trace_file := ""
var trace_session_id := ""
var trace_experiment_id := ""
var trace_scenario_id := ""
var trace_preview_revision := 0
var trace_engine_version := ""
var trace_build_digest := ""
var trace_driver_mode := "human"
var trace_started_ms := 0
var trace_written := false
var screenshot_start_path := ""
var screenshot_result_path := ""

var title_label: Label
var status_label: Label
var window_label: Label
var heat_label: Label
var hp_label: Label
var heat_bar: ProgressBar
var hp_bar: ProgressBar
var result_label: Label

func _ready() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--autoplay="):
			autoplay = arg.trim_prefix("--autoplay=")
		elif arg.begins_with("--turns="):
			max_turns = int(arg.trim_prefix("--turns="))
		elif arg.begins_with("--trace-file="):
			trace_file = arg.trim_prefix("--trace-file=")
		elif arg.begins_with("--session-id="):
			trace_session_id = arg.trim_prefix("--session-id=")
		elif arg.begins_with("--experiment-id="):
			trace_experiment_id = arg.trim_prefix("--experiment-id=")
		elif arg.begins_with("--scenario-id="):
			trace_scenario_id = arg.trim_prefix("--scenario-id=")
		elif arg.begins_with("--preview-revision="):
			trace_preview_revision = int(arg.trim_prefix("--preview-revision="))
		elif arg.begins_with("--engine-version="):
			trace_engine_version = arg.trim_prefix("--engine-version=")
		elif arg.begins_with("--build-digest="):
			trace_build_digest = arg.trim_prefix("--build-digest=")
		elif arg.begins_with("--screenshot-start="):
			screenshot_start_path = arg.trim_prefix("--screenshot-start=")
		elif arg.begins_with("--screenshot-result="):
			screenshot_result_path = arg.trim_prefix("--screenshot-result=")
	trace_enabled = trace_file != "" and trace_session_id != ""
	trace_driver_mode = "scripted" if autoplay != "" else "human"
	trace_started_ms = Time.get_ticks_msec()
	attempt_started_ms = trace_started_ms
	_build_ui()
	target_hp = float(PARAMS.get("dummyHp", 1000.0))
	_update_ui()
	print("FOUNDRY_MICRO_READY ", JSON.stringify({"variant": PARAMS.get("variant", "unknown"), "model": "heat-loop-v2", "openingEvery": PARAMS.get("openingEvery", 0)}))
	if screenshot_start_path != "":
		call_deferred("_capture_screenshot", screenshot_start_path)
	if autoplay != "":
		call_deferred("_run_autoplay")

func _capture_screenshot(path_out: String) -> void:
	await get_tree().process_frame
	await RenderingServer.frame_post_draw
	var image := get_viewport().get_texture().get_image()
	if image != null:
		image.save_png(path_out)

func _build_ui() -> void:
	var bg := ColorRect.new()
	bg.color = Color("#151812")
	bg.position = Vector2.ZERO
	bg.size = Vector2(960, 540)
	add_child(bg)

	title_label = Label.new()
	title_label.position = Vector2(64, 48)
	title_label.size = Vector2(832, 54)
	title_label.add_theme_font_size_override("font_size", 30)
	title_label.add_theme_color_override("font_color", Color("#f1efe6"))
	add_child(title_label)

	status_label = Label.new()
	status_label.position = Vector2(64, 112)
	status_label.size = Vector2(832, 48)
	status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	status_label.add_theme_font_size_override("font_size", 18)
	status_label.add_theme_color_override("font_color", Color("#ff9b6e"))
	add_child(status_label)

	window_label = Label.new()
	window_label.position = Vector2(64, 156)
	window_label.size = Vector2(832, 26)
	window_label.add_theme_font_size_override("font_size", 16)
	window_label.add_theme_color_override("font_color", Color("#f0c56a"))
	add_child(window_label)

	heat_label = Label.new()
	heat_label.position = Vector2(64, 196)
	heat_label.size = Vector2(832, 30)
	heat_label.add_theme_font_size_override("font_size", 18)
	heat_label.add_theme_color_override("font_color", Color("#d7dbd2"))
	add_child(heat_label)

	heat_bar = ProgressBar.new()
	heat_bar.position = Vector2(64, 232)
	heat_bar.size = Vector2(832, 26)
	heat_bar.max_value = float(PARAMS["heatMax"])
	heat_bar.show_percentage = false
	add_child(heat_bar)

	hp_label = Label.new()
	hp_label.position = Vector2(64, 286)
	hp_label.size = Vector2(832, 30)
	hp_label.add_theme_font_size_override("font_size", 18)
	hp_label.add_theme_color_override("font_color", Color("#d7dbd2"))
	add_child(hp_label)

	hp_bar = ProgressBar.new()
	hp_bar.position = Vector2(64, 322)
	hp_bar.size = Vector2(832, 26)
	hp_bar.max_value = float(PARAMS.get("dummyHp", 1000.0))
	hp_bar.show_percentage = false
	add_child(hp_bar)

	result_label = Label.new()
	result_label.position = Vector2(64, 384)
	result_label.size = Vector2(832, 90)
	result_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	result_label.add_theme_font_size_override("font_size", 19)
	result_label.add_theme_color_override("font_color", Color("#b8c7b7"))
	add_child(result_label)

func _update_ui() -> void:
	var variant_names := {
		"active_release": "余烬微实验 · 主动释放",
		"passive_decay": "余烬微实验 · 停手降温",
		"staged_burst": "余烬微实验 · 积攒爆发",
		"opening_window": "余烬微实验 · 破绽窗口"
	}
	title_label.text = variant_names.get(PARAMS.get("variant", "active_release"), "余烬微实验")
	heat_label.text = "热量  %.0f / %.0f" % [heat, float(PARAMS["heatMax"])]
	hp_label.text = "训练假人耐久  %.0f / %.0f" % [target_hp, float(PARAMS.get("dummyHp", 1000.0))]
	heat_bar.value = heat
	hp_bar.value = target_hp
	var opening_every := int(PARAMS.get("openingEvery", 0))
	if opening_every > 0 and not finished:
		var current_turn := turns + 1
		if _is_opening_turn(current_turn):
			window_label.text = "破绽窗口开放：本回合释放 ×%d；普通释放只兑现保底。" % int(PARAMS.get("openingBonusMultiplier", 1))
		else:
			window_label.text = "破绽窗口未开；下一次在第 %d 回合。提前释放只兑现保底。" % _next_opening_turn(current_turn)
	else:
		window_label.text = ""
	if not finished:
		status_label.text = "空格 攻击  ·  S 停手降温  ·  R 释放（如允许）  ·  Enter 重开  ·  Esc 退出"

func _is_opening_turn(turn_number: int) -> bool:
	var first := int(PARAMS.get("openingFirst", 0))
	var every := int(PARAMS.get("openingEvery", 0))
	return every > 0 and first > 0 and turn_number >= first and (turn_number - first) % every == 0

func _next_opening_turn(from_turn: int) -> int:
	var first := int(PARAMS.get("openingFirst", 0))
	var every := int(PARAMS.get("openingEvery", 0))
	if first <= 0 or every <= 0:
		return -1
	if from_turn <= first:
		return first
	var result := first
	while result < from_turn:
		result += every
	return result

func _unhandled_input(event: InputEvent) -> void:
	if autoplay != "" or not event is InputEventKey or not event.pressed or event.echo:
		return
	if event.keycode == KEY_SPACE:
		_attack()
	elif event.keycode == KEY_S:
		_wait()
	elif event.keycode == KEY_R:
		_release()
	elif event.keycode == KEY_ENTER:
		_restart()
	elif event.keycode == KEY_ESCAPE:
		get_tree().quit(0)

func _attack() -> void:
	if finished:
		return
	var heat_before := heat
	var dealt := 0.0
	var overheat_event := false
	attacks += 1
	heat += float(PARAMS["heatPerAttack"])
	max_heat_seen = max(max_heat_seen, heat)
	if heat >= float(PARAMS["heatMax"]):
		overheats += 1
		overheat_event = true
		heat = float(PARAMS["overheatReset"])
		status_label.text = "过热！攻击被打断，热量回落到安全线。"
	else:
		dealt = float(PARAMS["attackDamage"])
		damage_done += dealt
		target_hp = max(0.0, target_hp - dealt)
		status_label.text = "攻击命中：+%.0f 伤害，热量继续上升。" % dealt
	_record_action("attack", true, heat_before, dealt, false, overheat_event)
	_finish_turn()

func _wait() -> void:
	if finished:
		return
	var heat_before := heat
	waits += 1
	heat = max(0.0, heat - float(PARAMS["coolPerWait"]))
	status_label.text = "主动停手：热量回落 %.0f。" % float(PARAMS["coolPerWait"])
	_record_action("wait", true, heat_before, 0.0, false, false)
	_finish_turn()

func _release() -> void:
	if finished:
		return
	var heat_before := heat
	var opening := _is_opening_turn(turns + 1)
	if not bool(PARAMS["releaseEnabled"]) or heat < float(PARAMS["releaseThreshold"]):
		status_label.text = "现在不能释放：热量未达到 %.0f，或该方案没有主动释放。" % float(PARAMS["releaseThreshold"])
		_record_action("release", false, heat_before, 0.0, opening, false)
		return
	var ratio: float = clamp(heat / float(PARAMS["heatMax"]), 0.0, 1.0)
	var vulnerability_bonus: float = float(PARAMS["releaseBonus"]) * pow(ratio, 3.0) * 3.0
	var dealt: float = float(PARAMS["attackDamage"]) + vulnerability_bonus
	if opening:
		dealt = float(PARAMS["attackDamage"]) + vulnerability_bonus * float(PARAMS["openingBonusMultiplier"])
		opening_releases += 1
	releases += 1
	damage_done += dealt
	target_hp = max(0.0, target_hp - dealt)
	heat = 0.0
	if opening:
		status_label.text = "破绽爆发 ×%d：+%.1f 伤害，热量清空。" % [int(PARAMS["openingBonusMultiplier"]), dealt]
	else:
		status_label.text = "保底释放：+%.1f 伤害，热量清空。" % dealt
	_record_action("release", true, heat_before, dealt, opening, false)
	_finish_turn()

func _finish_turn() -> void:
	turns += 1
	_update_ui()
	if target_hp <= 0.0 or turns >= max_turns:
		finished = true
		finish_reason = "target_defeated" if target_hp <= 0.0 else "horizon_reached"
		result_label.text = "实验结束：伤害 %.1f · 攻击 %d · 释放 %d（破绽 %d） · 停手 %d · 过热 %d" % [damage_done, attacks, releases, opening_releases, waits, overheats]
		if screenshot_result_path != "":
			call_deferred("_capture_screenshot", screenshot_result_path)

func _restart() -> void:
	if trace_enabled:
		_record_action("restart", true, heat, 0.0, false, false)
		attempt_log.append(_snapshot_attempt("restarted"))
		attempt_index += 1
		attempt_started_ms = Time.get_ticks_msec()
	heat = 0.0
	target_hp = float(PARAMS.get("dummyHp", 1000.0))
	damage_done = 0.0
	turns = 0
	attacks = 0
	releases = 0
	waits = 0
	overheats = 0
	opening_releases = 0
	max_heat_seen = 0.0
	finished = false
	finish_reason = "running"
	result_label.text = ""
	_update_ui()

func _record_action(action_name: String, accepted: bool, heat_before: float, dealt: float, opening: bool, overheat_event: bool) -> void:
	if not trace_enabled:
		return
	if action_log.size() >= 2000:
		dropped_events += 1
		return
	action_log.append({
		"seq": action_log.size() + 1,
		"attempt": attempt_index,
		"logicalTurn": turns + 1,
		"elapsedMs": max(0, Time.get_ticks_msec() - trace_started_ms),
		"action": action_name,
		"accepted": accepted,
		"heatBefore": snapped(heat_before, 0.01),
		"heatAfter": snapped(heat, 0.01),
		"damage": snapped(dealt, 0.1),
		"opening": opening,
		"overheated": overheat_event
	})

func _snapshot_attempt(override_reason: String = "") -> Dictionary:
	var reason := override_reason
	if reason == "":
		reason = finish_reason if finished else "quit_before_completion"
	return {
		"attempt": attempt_index,
		"elapsedMs": max(0, Time.get_ticks_msec() - attempt_started_ms),
		"logicalTurns": turns,
		"damage": snapped(damage_done, 0.1),
		"attacks": attacks,
		"releases": releases,
		"openingReleases": opening_releases,
		"waits": waits,
		"overheats": overheats,
		"maxHeat": snapped(max_heat_seen, 0.01),
		"finished": finished,
		"finishReason": reason
	}

func _write_trace() -> void:
	if not trace_enabled or trace_written:
		return
	trace_written = true
	var report := {
		"schemaVersion": 1,
		"sessionId": trace_session_id,
		"scenarioId": trace_scenario_id,
		"experimentId": trace_experiment_id,
		"previewRevision": trace_preview_revision,
		"variant": PARAMS.get("variant", "active_release"),
		"engineVersion": trace_engine_version,
		"buildDigest": trace_build_digest,
		"driverMode": trace_driver_mode,
		"clock": "monotonic_ms_since_window_ready",
		"elapsedMs": max(0, Time.get_ticks_msec() - trace_started_ms),
		"terminalReason": "completed" if finished else "quit_before_completion",
		"droppedEvents": dropped_events,
		"actions": action_log,
		"attempts": attempt_log
	}
	var temp_file := trace_file + ".tmp"
	var file := FileAccess.open(temp_file, FileAccess.WRITE)
	if file == null:
		push_warning("Game Foundry could not write the microlab trace file.")
		return
	file.store_string(JSON.stringify(report))
	file.close()
	var rename_error := DirAccess.rename_absolute(temp_file, trace_file)
	if rename_error != OK:
		push_warning("Game Foundry could not finalize the microlab trace file: %s" % rename_error)

func _exit_tree() -> void:
	if trace_enabled and not trace_written:
		attempt_log.append(_snapshot_attempt())
		_write_trace()

func _run_autoplay() -> void:
	var threshold := -1
	if autoplay.begins_with("threshold_"):
		threshold = int(autoplay.trim_prefix("threshold_"))
	for _step in range(max_turns):
		if finished:
			break
		var release_enabled := bool(PARAMS["releaseEnabled"])
		var can_release := release_enabled and heat >= float(PARAMS["releaseThreshold"])
		var next_attack_overheats := heat + float(PARAMS["heatPerAttack"]) >= float(PARAMS["heatMax"])
		var should_release := false
		var should_wait := false
		if can_release:
			if autoplay == "opening_safe":
				should_release = _is_opening_turn(turns + 1) or next_attack_overheats
			else:
				should_release = heat >= float(threshold)
		elif not release_enabled and heat >= float(threshold):
			should_wait = true
		elif autoplay == "opening_safe" and next_attack_overheats and float(PARAMS["coolPerWait"]) > 0.0:
			should_wait = true
		if should_release:
			_release()
		elif should_wait:
			_wait()
		else:
			_attack()
	var result := {
		"variant": PARAMS.get("variant", "active_release"),
		"policy": autoplay,
		"damage": snapped(damage_done, 0.1),
		"turns": turns,
		"attacks": attacks,
		"releases": releases,
		"waits": waits,
		"overheats": overheats,
		"openingReleases": opening_releases,
		"targetHp": snapped(target_hp, 0.1)
	}
	print("FOUNDRY_MICRO_RESULT ", JSON.stringify(result))
	get_tree().quit(0)
`;
}

export function projectGodot(): string {
  return `; Generated by Game Foundry micro lab.
config_version=5

[application]

config/name="Foundry Heat Micro Lab"
run/main_scene="res://main.tscn"
config/features=PackedStringArray("4.7", "GL Compatibility")

[display]

window/size/viewport_width=960
window/size/viewport_height=540
window/size/window_width_override=960
window/size/window_height_override=540

[rendering]

renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
`;
}

export function mainScene(): string {
  return `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://main.gd" id="1_main"]

[node name="FoundryHeatMicroLab" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
grow_horizontal = 2
grow_vertical = 2
script = ExtResource("1_main")
`;
}
