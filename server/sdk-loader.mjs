// Подменяет импорты платформенного SDK ('sdk', 'sdk/db') локальной реализацией.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'sdk' || specifier === 'sdk/db') {
    return {
      url: new URL('./sdk.js', import.meta.url).href,
      shortCircuit: true,
    };
  }
  return nextResolve(specifier, context);
}
