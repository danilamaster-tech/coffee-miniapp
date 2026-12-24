// Локальная подмена платформенного SDK для тестов.
// Модули из tgcloud/ импортируют 'sdk' и 'sdk/db', а тесты получают
// их реализацию поверх встроенного node:sqlite.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'sdk' || specifier === 'sdk/db') {
    return {
      url: new URL('./mock-sdk.mjs', import.meta.url).href,
      shortCircuit: true,
    };
  }
  return nextResolve(specifier, context);
}
