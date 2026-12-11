const MAX_VALUE = 100_000_000

const ONES_MASCULINE = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять']
const ONES_FEMININE = ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять']
const TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать']
const TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто']
const HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот']

function pluralForm(n: number, forms: [string, string, string]): string {
  const lastTwo = n % 100
  const last = n % 10
  if (lastTwo >= 11 && lastTwo <= 19) return forms[2]
  if (last === 1) return forms[0]
  if (last >= 2 && last <= 4) return forms[1]
  return forms[2]
}

function triadToWords(n: number, feminine: boolean): string[] {
  const words: string[] = []
  words.push(HUNDREDS[Math.floor(n / 100)])
  const rest = n % 100
  if (rest >= 10 && rest <= 19) {
    words.push(TEENS[rest - 10])
  } else {
    words.push(TENS[Math.floor(rest / 10)])
    words.push((feminine ? ONES_FEMININE : ONES_MASCULINE)[rest % 10])
  }
  return words.filter(Boolean)
}

function integerToWords(value: number, feminineUnits: boolean): string {
  if (value === 0) return 'ноль'
  const millions = Math.floor(value / 1_000_000)
  const thousands = Math.floor((value % 1_000_000) / 1000)
  const units = value % 1000

  const words: string[] = []
  if (millions > 0) {
    words.push(...triadToWords(millions, false), pluralForm(millions, ['миллион', 'миллиона', 'миллионов']))
  }
  if (thousands > 0) {
    words.push(...triadToWords(thousands, true), pluralForm(thousands, ['тысяча', 'тысячи', 'тысяч']))
  }
  if (units > 0) words.push(...triadToWords(units, feminineUnits))
  return words.join(' ')
}

// Переводит сумму от 0 до 100 000 000 рублей (до двух цифр копеек после запятой) в текст,
// например «Двадцать один рубль 50 копеек»; для неподходящего ввода возвращает null.
export function numberToRussianWords(input: string): string | null {
  const normalized = input.replace(/[\s\u00a0]/g, '')
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(normalized)
  if (!match) return null
  const rubles = Number(match[1])
  const kopecks = Number((match[2] ?? '').padEnd(2, '0'))
  if (!Number.isSafeInteger(rubles) || rubles > MAX_VALUE || (rubles === MAX_VALUE && kopecks > 0)) return null

  const rubleLabel = pluralForm(rubles, ['рубль', 'рубля', 'рублей'])
  const kopeckLabel = pluralForm(kopecks, ['копейка', 'копейки', 'копеек'])
  const text = `${integerToWords(rubles, false)} ${rubleLabel} ${String(kopecks).padStart(2, '0')} ${kopeckLabel}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

