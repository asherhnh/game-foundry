extends Node2D

const CAPTURE_FRAME := 60

var frames := 0
var capture_dir := ""
var input_seen := false
var player_x := 120.0
var last_tick_usec := 0
var frame_durations_usec: Array[int] = []
var screenshot_scheduled := false
var screenshot_saved := false
var finished := false


func _ready() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--m0-capture-dir="):
			capture_dir = arg.trim_prefix("--m0-capture-dir=")
	if capture_dir != "":
		print(
			"FOUNDRY_WINDOW_READY display=%s renderer=%s size=%s" % [
				DisplayServer.get_name(),
				str(ProjectSettings.get_setting("rendering/renderer/rendering_method")),
				str(DisplayServer.window_get_size())
			]
		)
	else:
		print("FOUNDRY_SMOKE_READY")
	last_tick_usec = Time.get_ticks_usec()
	queue_redraw()


func _draw() -> void:
	draw_rect(Rect2(0, 0, 640, 360), Color("#10243b"))
	draw_circle(Vector2(320, 138), 72, Color("#f4b942"))
	draw_circle(Vector2(320, 138), 44, Color("#f06c5b"))
	draw_rect(Rect2(48, 286, 544, 12), Color("#3d617d"))
	draw_rect(Rect2(44, 276, 12, 32), Color("#d7ecf5"))
	draw_rect(Rect2(584, 276, 12, 32), Color("#d7ecf5"))
	draw_circle(Vector2(player_x, 212), 18, Color("#e8f3f8"))
	draw_rect(Rect2(player_x - 18, 224, 36, 54), Color("#56d6a5"))
	draw_rect(Rect2(player_x - 26, 278, 52, 8), Color("#1a6b78"))


func _process(_delta: float) -> void:
	frames += 1
	var tick_usec := Time.get_ticks_usec()
	if last_tick_usec > 0:
		frame_durations_usec.append(tick_usec - last_tick_usec)
	last_tick_usec = tick_usec
	if capture_dir == "":
		if frames == 12:
			print("FOUNDRY_SMOKE_PASS")
			get_tree().quit(0)
		return
	if frames == 8:
		_send_space(true)
	elif frames == 9:
		_send_space(false)
	elif frames == 20 and not screenshot_scheduled:
		screenshot_scheduled = true
		call_deferred("_capture_screenshot", capture_dir.path_join("window.png"))
	elif frames >= CAPTURE_FRAME and not finished:
		finished = true
		_finish_capture()
		get_tree().quit(0)


func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and event.keycode == KEY_SPACE:
		input_seen = true
		player_x = minf(500.0, player_x + 120.0)
		queue_redraw()


func _send_space(pressed: bool) -> void:
	var event := InputEventKey.new()
	event.keycode = KEY_SPACE
	event.physical_keycode = KEY_SPACE
	event.pressed = pressed
	Input.parse_input_event(event)


func _capture_screenshot(path_out: String) -> void:
	await RenderingServer.frame_post_draw
	var image := get_viewport().get_texture().get_image()
	if image != null:
		var error := image.save_png(path_out)
		screenshot_saved = error == OK and FileAccess.file_exists(path_out)
	if not screenshot_saved:
		print("FOUNDRY_WINDOW_SCREENSHOT_FAILED")


func _finish_capture() -> void:
	var durations := frame_durations_usec.duplicate()
	durations.sort()
	var total := 0
	for value in durations:
		total += value
	var count := maxi(1, durations.size())
	var p95_index := clampi(int(floor(float(durations.size()) * 0.95)), 0, maxi(0, durations.size() - 1))
	var performance := {
		"frames": frames,
		"sampleCount": durations.size(),
		"avgFrameUsec": int(round(float(total) / float(count))),
		"p95FrameUsec": durations[p95_index] if not durations.is_empty() else 0,
		"maxFrameUsec": durations[-1] if not durations.is_empty() else 0,
		"engineFps": Engine.get_frames_per_second(),
		"movieMakerEnabled": OS.has_feature("movie"),
		"displayServer": DisplayServer.get_name()
	}
	var save_path := capture_dir.path_join("save.json")
	var save_data := {
		"frames": frames,
		"playerX": player_x,
		"inputSeen": input_seen,
		"scriptedKey": OS.get_keycode_string(KEY_SPACE)
	}
	var save_written := _write_text(save_path, JSON.stringify(save_data))
	_write_text(capture_dir.path_join("performance.json"), JSON.stringify(performance))
	var save_ok := false
	if save_written:
		var file := FileAccess.open(save_path, FileAccess.READ)
		if file != null:
			var parsed: Variant = JSON.parse_string(file.get_as_text())
			file.close()
			save_ok = parsed is Dictionary and bool(parsed.get("inputSeen", false)) and is_equal_approx(float(parsed.get("playerX", 0.0)), 240.0)
	if save_ok and screenshot_saved and input_seen:
		print("FOUNDRY_WINDOW_INPUT_OK")
		print("FOUNDRY_WINDOW_SAVE_OK")
		print("FOUNDRY_WINDOW_PASS")
	else:
		print("FOUNDRY_WINDOW_FAIL input=%s screenshot=%s save=%s" % [str(input_seen), str(screenshot_saved), str(save_ok)])


func _write_text(path_out: String, text: String) -> bool:
	var file := FileAccess.open(path_out, FileAccess.WRITE)
	if file == null:
		return false
	file.store_string(text)
	file.close()
	return true
