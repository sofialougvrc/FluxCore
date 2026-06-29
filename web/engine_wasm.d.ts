export {};

declare module "./engine_wasm.js" {
  type CwrapFunction = (...args: Array<number | string>) => unknown;

  interface EmscriptenModuleLike {
    cwrap(name: string, returnType: string | null, argTypes: string[]): CwrapFunction;
  }

  export default function createModule(): Promise<EmscriptenModuleLike>;
  export function createModule(): Promise<EmscriptenModuleLike>;
  export function createEngineModule(): Promise<EmscriptenModuleLike>;
}
