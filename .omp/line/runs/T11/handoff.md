WFIELD production boundary solve requires canopyHeightM, lai, lifeformClass, and waterState arrays; roughness/friction are attached to WindFieldMesh.surface.
prepareWindFieldInWorker rejects any budget above 128 MiB and checks estimated plus retained typed-array allocations.
solveWindFrame uses sigma terrain Jacobian metrics and brackets nonuniform levels for 10 m E/N vectors.
CompleteProfile wind requires manifest input/artifact, serialized windFieldArtifact, 25 finite frames/diagnostics, and provider solved-series bytes with matching hash.
RunManifest wind declarations are exact-parity across inputs/providers/manifest/raw solved artifact and require frameCount=25, frame hashes, horizon, solvedSeriesHash.
ZIP decodeWindSeries is exported, async, and checks canonical hash, horizon, 25 times, finite vectors, diagnostics, provenance, and frame-hash binding.
Store callback replaces engine EnvironmentField only after worker success; failed replacement leaves prior generation untouched.
Official MODIS/LF metadata and NBM halo/alignment/hash checks are mandatory; missing fields fail closed.
Focused matrix: 10 files, 37 tests passed; npm run build passed.