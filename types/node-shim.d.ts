// Minimal Node declarations for the JSDoc type check.
//
// Pulling in @types/node also makes TypeScript parse the runtime
// `string_decoder` JavaScript, which fails on duplicate identifiers. The tools
// in the checked set only need these globals and modules.
declare const process: any;
declare const Buffer: any;

declare module 'node:fs' {
  const value: any;
  export default value;
}
declare module 'node:path' {
  const value: any;
  export default value;
}
declare module 'node:os' {
  const value: any;
  export default value;
}
declare module 'node:zlib' {
  const value: any;
  export default value;
}
declare module 'node:crypto' {
  const value: any;
  export default value;
}
declare module 'node:readline' {
  const value: any;
  export default value;
}
declare module 'node:url' {
  export function fileURLToPath(value: string): string;
  const value: any;
  export default value;
}
declare module 'node:child_process' {
  export function execFileSync(...args: any[]): any;
  export function spawn(...args: any[]): any;
  const value: any;
  export default value;
}
