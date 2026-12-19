extends Node2D

var frames := 0

func _ready() -> void:
	print("FOUNDRY_SMOKE_READY")

func _process(_delta: float) -> void:
	frames += 1
	if frames == 12:
		print("FOUNDRY_SMOKE_PASS")
		get_tree().quit(0)
