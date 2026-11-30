import assert from 'node:assert/strict';
import test from 'node:test';
import { getBdrBudgetItemCodes, getBdrPaymentDetails, primaryBdrProgress, primaryBdrSearchText } from '../src/utils/primaryBdr.js';

test('primary budget item display keeps only the numeric article prefixes', () => {
  assert.equal(getBdrBudgetItemCodes('123. Интернет; 045. Каналы связи'), '123; 045')
  assert.equal(getBdrBudgetItemCodes('Статья без кода; 9-02. Другая'), '902')
  assert.equal(getBdrBudgetItemCodes(''), '')
});

test('primary BDR search text includes BDR totals and other row values', () => {
  const searchText = primaryBdrSearchText(
    { amount: 100, count: 4 },
    [10, 20],
    ['Подразделение А', 'Примечание к строке'],
    170,
  );
  for (const value of ['100,00', '4 стр.', '30,00', 'в бюджете по лс', 'расход за год без ндс', 'остаток лимита договора с ндс', '170,00', 'выполнение бюджета по лс', '30%', 'подразделение а', 'примечание к строке']) {
    assert.ok(searchText.includes(value));
  }
});

test('annual expense and budget progress use the selected contract VAT', () => {
  assert.deepEqual(primaryBdrProgress(200, [61, '183,00'], '22%'), { total: 200, percent: 100 });
  for (const vat of ['без НДС', 'смешанный', null, undefined]) {
    assert.deepEqual(primaryBdrProgress(200, [61, 183], vat), { total: 244, percent: 122 });
  }
  assert.deepEqual(primaryBdrProgress(null, [122], '22%'), { total: 100, percent: null });
  assert.deepEqual(primaryBdrProgress(100, ['invalid'], '22%'), { total: null, percent: null });

  const search = primaryBdrSearchText({ amount: 200, count: 1 }, [244], [], 170, '22%');
  assert.ok(search.includes('200,00'));
  assert.ok(search.includes('100%'));
  assert.ok(search.includes('остаток лимита договора с ндс 170'));
});

test('payment plan details are matched by contract and personal account', () => {
  const rows = [
    { contractId: 1, personalAccount: '007', contractSubject: 'Интернет', calculation: 'Фиксированная сумма' },
    { contractId: 1, personalAccount: '007', contractSubject: 'Интернет', calculation: 'Фиксированная сумма' },
    { contractId: 1, personalAccount: '007', contractSubject: 'Канал связи', calculation: 'По факту' },
    { contractId: 2, personalAccount: '007', contractSubject: 'Не тот договор', calculation: 'Не учитывать' },
    { contractId: 1, personalAccount: '008', contractSubject: 'Не тот счет', calculation: 'Не учитывать' },
  ];
  assert.deepEqual(getBdrPaymentDetails(rows, 1, '007'), {
    contractSubject: 'Интернет; Канал связи',
    calculation: 'По факту; Фиксированная сумма',
  });
  assert.deepEqual(getBdrPaymentDetails(rows, 1, 'НЕТ'), { contractSubject: '', calculation: '' });
});
