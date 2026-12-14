// The test preload (bunfig.toml): pack tests serve their fixtures on localhost (pages, a fake npm registry), which the
// engine's private-address guard refuses everywhere else, so a test process lets every host through unless a test sets
// STANDARDS_PRIVATE_HOSTS itself. Only bunfig.toml loads it; no check imports it, so no check switches the guard off.
process.env.STANDARDS_PRIVATE_HOSTS ??= '*'
