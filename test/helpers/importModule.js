// Import a compiled module and return its default export:
export async function importModule(code) {
  const base64 = Buffer.from(code).toString('base64')
  const url = `data:text/javascript;base64,${base64}`
  return (await import(url)).default
}
