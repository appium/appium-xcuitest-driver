// Page scripts are sent to the web page as source text, so each function in this folder
// must be self-contained: no imports, module constants or helpers from outside its body.

/** Wraps a page script as a function body, for the `execute_script` atom. */
export function toFunctionBody(script: (...args: any[]) => unknown): string {
  return `return (${script.toString()}).apply(null, arguments)`;
}

/** Wraps a page script without arguments as a bare program, for `remote.execute`. */
export function toProgram(script: () => unknown): string {
  return `(${script.toString()})();`;
}
