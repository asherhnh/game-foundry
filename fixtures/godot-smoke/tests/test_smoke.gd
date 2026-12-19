extends GdUnitTestSuite


func test_smoke_arithmetic() -> void:
	assert_that(2 + 2).is_equal(4)


func test_smoke_scene_contract() -> void:
	var scene: Node = load("res://main.tscn").instantiate()
	assert_that(scene).is_instanceof(Node2D)
	assert_that(scene.get_script().resource_path).is_equal("res://main.gd")
	scene.free()
