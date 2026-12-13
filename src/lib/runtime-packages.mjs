// pdf.js loads its workers and fonts relative to its installation. Canvas
// loads a native binary. Leave both in node_modules in the web and worker builds.
export const pdfRuntimePackages = ["@napi-rs/canvas", "pdfjs-dist"];
