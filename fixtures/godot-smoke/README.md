# M0 Godot fixture

This fixture is intentionally tiny. It is not evidence that Godot, rendering, tests or export work.

The M0 spike must:

1. run this fixture headlessly with the pinned Godot binary;
2. run a pinned GdUnit4 suite in the same project;
3. run the fixture in a real window and capture scripted input, real rendered screenshot/video, performance and save evidence;
4. export Windows from the command line and verify the exported build in a clean directory;
5. hash the binary, export templates, project inputs and output build.

Until those runs exist, the associated evidence remains `not_run` and gates remain blocked.
