/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular dependencies make slice behavior harder to reason about.",
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: "not-to-unresolvable",
      severity: "error",
      from: {},
      to: {
        couldNotResolve: true,
        path: "^(packages/|\\.|/|[A-Za-z]:)",
      },
    },
    {
      name: "domain-stays-inward",
      severity: "error",
      comment: "Domain layers must not depend on outer Clean Architecture layers.",
      from: {
        path: "^packages/runner/src/modules/[^/]+/Domain/",
        pathNot: "\\.test\\.ts$",
      },
      to: {
        path: "^packages/runner/src/modules/[^/]+/(Application|Infrastructure|UI)/",
      },
    },
    {
      name: "application-avoids-infrastructure",
      severity: "error",
      comment: "Application layers depend on Domain ports and PublicAPI contracts, not concrete adapters.",
      from: {
        path: "^packages/runner/src/modules/[^/]+/Application/",
        pathNot: "\\.test\\.ts$",
      },
      to: {
        path: "^packages/runner/src/modules/[^/]+/Infrastructure/",
      },
    },
  ],
  options: {
    doNotFollow: {
      path: "node_modules",
    },
    exclude: {
      path: "^(node_modules|reports|dist|coverage)/",
    },
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".js", ".mjs", ".json"],
    },
  },
}
