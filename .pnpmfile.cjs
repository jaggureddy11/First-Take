// Selectively exclude `sharp` (bundles LGPL-3.0 libvips binaries) without
// disabling optional dependencies globally (keeps @next/swc-*, esbuild, oxide).
function readPackage(pkg) {
  if (pkg.optionalDependencies && pkg.optionalDependencies.sharp) {
    delete pkg.optionalDependencies.sharp;
  }
  if (pkg.dependencies && pkg.dependencies.sharp) {
    delete pkg.dependencies.sharp;
  }
  return pkg;
}

module.exports = {
  hooks: {
    readPackage,
  },
};
