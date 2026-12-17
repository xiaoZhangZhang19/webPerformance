// Lighthouse loads gatherers and audits with a directory scan, so Vercel does not
// follow their package imports. These literal imports make the tracer include them.
export function traceLighthouseDeps() {
  return Promise.all([
    import("http-link-header"),
    import("robots-parser"),
    import("csp_evaluator"),
    import("lighthouse-stack-packs"),
    import("speedline-core"),
    import("third-party-web/nostats-subset.js"),
    import("@paulirish/trace_engine"),
    import("tldts-icann"),
    import("intl-messageformat"),
    import("axe-core/axe.min.js"),
    import("js-library-detector/library/libraries.js"),
  ]);
}
