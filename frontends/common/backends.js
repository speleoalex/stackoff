// The backend ids, in display order. Kept free of browser globals so tools can import it too.
// Plain JavaScript with JSDoc types, like every file in common/: the HTML + JS frontend loads
// these files as they are, the TypeScript frontends type-check them.

export const backends = /** @type {const} */ (["ts", "php", "java", "dotnet", "cpp", "python"]);

/** @typedef {(typeof backends)[number]} Backend */

/**
 * @param {unknown} name
 * @returns {name is Backend}
 */
export function isBackend(name) {
  return /** @type {readonly unknown[]} */ (backends).includes(name);
}
