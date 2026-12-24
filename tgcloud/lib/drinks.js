// Единственный список напитков. Mini App получает его из ответа getStats,
// поэтому меню и серверная проверка всегда совпадают.
export const DRINKS = [
  { id: 'espresso', title: 'Эспрессо' },
  { id: 'americano', title: 'Американо' },
  { id: 'latte', title: 'Латте' },
  { id: 'cappuccino', title: 'Капучино' },
];

export function isDrink(id) {
  return DRINKS.some((drink) => drink.id === id);
}
