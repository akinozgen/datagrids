// Every module sheet. In a file of its own: Vite hoists a glob's imports above the static ones, which would put
// these sheets before datagrids.css, whose reset has the same specificity and would win.
import.meta.glob(["../../../src/styles/*.css", "!**/tokens.css", "!**/datagrids.css"], { eager: true });
