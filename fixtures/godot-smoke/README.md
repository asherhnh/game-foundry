# M0 Godot fixture

This fixture is intentionally tiny. It is a tool-chain probe, not a game or experience-evidence substitute.

The M0 spike must:

1. run this fixture headlessly with the pinned Godot binary;
2. run a pinned GdUnit4 suite in the same project;
3. run the fixture in a real window and capture scripted input, real rendered screenshot/video, performance and save evidence;
4. export Windows from the command line and verify the exported build in a clean directory;
5. hash the binary, export templates, project inputs and output build.

Each claim is accepted only when the matching `m0-evidence` record exists and still matches the pinned engine and template hashes.

GdUnit4 is vendored from the official `godot-gdunit-labs/gdUnit4` tag `v6.2.3` under its MIT license in `addons/gdUnit4/LICENSE`.
